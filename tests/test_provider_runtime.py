"""Offline selection, isolated adapter startup and restart admission."""
import asyncio
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import shutil
import subprocess
import sys
from types import SimpleNamespace

import pytest

from twicc import provider_restart as restart
from twicc import provider_runtime as runtime
from twicc.agent import registry, send_lanes, session_move_gate
from twicc.agent.exceptions import SendDeliveryError
from twicc.agent.states import AgentState
from twicc.providers.codex import runtime as codex


@pytest.fixture
def data(tmp_path, monkeypatch):
    home = tmp_path / "linked-home"
    home.symlink_to(tmp_path, target_is_directory=True)
    monkeypatch.setattr(runtime, "get_data_dir", lambda: home / ".twicc")
    monkeypatch.setattr(runtime, "_selected", {})
    monkeypatch.setattr(restart, "_closed", False)
    monkeypatch.setattr(restart, "_detached_terminals_safe", lambda: True)
    monkeypatch.delenv("TWICC_ACTIVATING", raising=False)
    return home


def candidate(version="0.999.0"):
    path = runtime._directory("codex", version)
    sdk = path / "openai_codex"
    sdk.mkdir(parents=True)
    (sdk / "__init__.py").write_text("fixture = True")
    for name in codex._EXECUTABLES:
        binary = path / name
        binary.parent.mkdir(parents=True, exist_ok=True)
        binary.touch(mode=0o700)
    (path / "codex_cli_bin/bin/codex").write_text(f"#!/bin/sh\necho codex-cli {version}\n")
    return path


def test_exact_package_only_and_missing_child_fails_closed(data):
    path = candidate()
    runtime._selected["codex"] = path
    finder = runtime._SDKFinder()
    assert finder.find_spec("openai_codex").origin == str(path / "openai_codex/__init__.py")
    for name in ("openai_codex_fake", "twicc", "django", "claude_agent_sdk", "os"):
        assert finder.find_spec(name) is None
    with pytest.raises(ModuleNotFoundError):
        finder.find_spec("openai_codex.generated")
    with pytest.raises(RuntimeError, match="before runtime"):
        runtime._select({"codex": path})


def test_reject_wrong_target_and_incomplete_install(data):
    with pytest.raises(ValueError):
        runtime.stage_candidate("codex", "../bad", data)
    path = candidate()
    (path / "codex_cli_bin/bin/codex").unlink()
    with pytest.raises(ValueError):
        runtime.stage_candidate("codex", path.name, path)
    assert runtime.get_status()["state"] == "idle"


def test_selected_runtime_never_downloads_or_prunes(data, monkeypatch):
    path = candidate()
    monkeypatch.setattr(codex, "_SELECTED", path)
    monkeypatch.setattr(codex, "_cleanup_previous_runtimes", lambda: pytest.fail("pruning"))
    monkeypatch.setattr(codex, "_download_and_extract", lambda: pytest.fail("fallback"))
    assert codex.ensure_codex_runtime_sync() == path
    (path / codex._EXECUTABLES[-1]).unlink()
    assert codex.is_runtime_ready()
    (path / "codex_cli_bin/codex-path/rg").unlink()
    with pytest.raises(codex.CodexRuntimeIntegrityError):
        codex.ensure_codex_runtime_sync()


def test_concurrent_stage_and_cancel(data):
    paths = [candidate("0.999.1"), candidate("0.999.2")]

    def stage(path):
        try:
            runtime.stage_candidate("codex", path.name, path)
            return True
        except RuntimeError:
            return False

    with ThreadPoolExecutor(2) as pool:
        assert sum(pool.map(stage, paths)) == 1
    assert not runtime.get_status()["active"]
    runtime.cancel_candidate()
    assert not runtime.get_status()["staged"]


def test_atomic_selection_rollback_and_interrupted_boot(data, monkeypatch):
    monkeypatch.setattr(runtime, "_probe", lambda directories: None)
    monkeypatch.setattr(runtime, "_select", lambda directories: setattr(runtime, "_selected", directories))
    path = candidate()
    runtime.stage_candidate("codex", path.name, path)
    runtime.prepare_boot()
    assert runtime.get_status()["active"] == {}
    assert runtime.transition("activating", "success")
    first = {"codex": path.name}
    assert runtime.get_status()["active"] == first
    other = candidate("0.999.1")
    runtime.stage_candidate("codex", other.name, other)
    runtime.prepare_boot()
    runtime.prepare_boot()  # Previous attempt never reached server startup.
    assert runtime.get_status()["state"] == "failed"
    assert runtime.get_status()["active"] == first
    assert runtime.selected_directory("codex") == path
    runtime.stage_rollback()
    runtime.prepare_boot()
    assert runtime.transition("activating", "success")
    assert runtime.get_status()["active"] == {}
    assert runtime.get_status()["previous"] == first


def test_failed_probe_keeps_previous(data, monkeypatch):
    path = candidate()
    runtime.stage_candidate("codex", path.name, path)

    def fail(_):
        raise RuntimeError("private error")

    monkeypatch.setattr(runtime, "_probe", fail)
    runtime.prepare_boot()
    status = runtime.get_status()
    assert status["active"] == status["staged"] == {}
    assert status["error"] == "activation_failed"


def test_real_adapter_import_and_fresh_child(data):
    import openai_codex

    path = candidate()
    shutil.copytree(Path(openai_codex.__file__).parent, path / "openai_codex", dirs_exist_ok=True,
                    ignore=shutil.ignore_patterns("__pycache__"))
    runtime.stage_candidate("codex", path.name, path)
    env = {"PATH": os.defpath, "HOME": str(data)}
    for script in ("""
from twicc import main, provider_runtime
provider_runtime.prepare_boot()
assert provider_runtime.get_status()["state"] == "activating"
assert provider_runtime.transition("activating", "success")
""", """
from twicc import provider_runtime
import openai_codex
from pathlib import Path
from twicc.providers.codex.runtime import ensure_codex_runtime_sync
assert Path(openai_codex.__file__).is_relative_to(provider_runtime.selected_directory("codex"))
assert ensure_codex_runtime_sync() == provider_runtime.selected_directory("codex")
"""):
        subprocess.run([sys.executable, "-I", "-B", "-c", script], cwd=data, env=env, timeout=20, check=True)


@pytest.mark.asyncio
async def test_live_approvals_tools_and_admissions(data, monkeypatch):
    agent = SimpleNamespace(state=AgentState.USER_TURN, pending_requests=(), current_background_work=lambda: None,
                            completion_delivery_settled=lambda: True,
                            _stop_requested=False, _active_tools={}, current_status_label=lambda: None)
    manager = SimpleNamespace(_lock=asyncio.Lock(), active_session_ids=lambda: ["a"], get_live_agent=lambda _: agent)
    monkeypatch.setattr(registry, "get_agent_manager_registry", lambda: {"codex": manager})
    assert not restart.busy()
    agent.pending_requests = (object(),)
    assert restart.busy()
    agent.pending_requests = ()
    agent.state = AgentState.ASSISTANT_TURN
    assert restart.busy()
    agent.state = AgentState.USER_TURN
    agent.current_background_work = lambda: {"shells": 1}
    assert restart.busy()
    agent.current_background_work = lambda: None
    async with send_lanes.send_lane("draft"):
        assert restart.busy()
    async with session_move_gate.send_admission("x", origin="browser"):
        assert restart.busy()

    @restart.admit
    async def send():
        assert restart.busy()

    await send()
    assert not restart.busy()
    monkeypatch.setattr(restart, "_closed", True)
    with pytest.raises(SendDeliveryError) as error:
        await send()
    assert error.value.code == "stopped_before_delivery"


@pytest.mark.asyncio
@pytest.mark.parametrize("managed,failed", [(False, False), (True, True), (True, False)])
async def test_supervisor_recheck_and_fallback(data, monkeypatch, managed, failed):
    from twicc import provider_updates
    path = candidate()
    runtime.stage_candidate("codex", path.name, path)
    calls = []

    def systemctl(*args):
        assert restart.restarting()
        if "show" in args:
            return str(os.getpid()) if managed else "0"
        calls.append(args)
        if failed:
            raise OSError()

    async def broadcast():
        pass

    monkeypatch.setattr(provider_updates, "_broadcast", broadcast)
    monkeypatch.setattr(restart, "busy", lambda: False)
    monkeypatch.setattr(restart, "_systemctl", systemctl)
    await restart._restart()
    assert calls == ([("--no-block", "restart")] if managed else [])
    assert restart.restarting() == (managed and not failed)
    assert runtime.get_status()["state"] == ("restarting" if managed and not failed else "manual_restart")


def test_binary_changed_after_staging_is_not_activated(data, monkeypatch):
    path = candidate()
    runtime.stage_candidate("codex", path.name, path)
    (path / "codex_cli_bin/bin/codex").write_text("#!/bin/sh\necho codex-cli 0.1.0\n")
    monkeypatch.setattr(runtime, "_probe", lambda *_: pytest.fail("invalid candidate reached import"))
    runtime.prepare_boot()
    assert runtime.get_status()["state"] == "failed"
    assert not runtime.get_status()["active"]


@pytest.mark.asyncio
async def test_cutover_race_reopens_admission(data, monkeypatch):
    from twicc import provider_updates

    path = candidate()
    runtime.stage_candidate("codex", path.name, path)

    async def broadcast():
        if restart.restarting():
            with pytest.raises(session_move_gate.GateError, match="move_send_shutdown"):
                session_move_gate.dispatch("draft", None, origin="browser")

    checks = iter((False, True))
    monkeypatch.setattr(provider_updates, "_broadcast", broadcast)
    monkeypatch.setattr(restart, "busy", lambda: next(checks))
    monkeypatch.setattr(restart, "_managed", lambda: True)
    monkeypatch.setattr(restart, "_systemctl", lambda *_: pytest.fail("work arrived during recheck"))
    await restart._restart()
    assert not restart.restarting()
    assert runtime.get_status()["state"] == "waiting"


@pytest.mark.asyncio
async def test_worker_staging_wakes_manual_restart_for_unmanaged_server(data, monkeypatch):
    from twicc import provider_updates

    ready = asyncio.Event()

    async def broadcast():
        ready.set()

    monkeypatch.setattr(provider_updates, "_broadcast", broadcast)
    monkeypatch.setattr(restart, "_managed", lambda: False)
    monkeypatch.setattr(restart, "busy", lambda: False)
    monkeypatch.setattr(restart, "_systemctl", lambda *_: pytest.fail("unmanaged restart"))
    path = candidate()
    worker = asyncio.create_task(restart.wait_for_update())
    try:
        await asyncio.to_thread(runtime.stage_candidate, "codex", path.name, path)
        await asyncio.wait_for(ready.wait(), timeout=2)
        assert runtime.get_status()["state"] == "manual_restart"
        assert not restart.restarting()
    finally:
        worker.cancel()
        await asyncio.gather(worker, return_exceptions=True)


@pytest.mark.parametrize("job,active,ours,abandoned", [
    ("", "active", True, True),
    ("43", "active", True, False),
    ("", "deactivating", True, False),
    ("", "active", False, False),
])
def test_delayed_systemd_job_never_reopens_admission(monkeypatch, job, active, ours, abandoned):
    pid = os.getpid() if ours else 0
    monkeypatch.setattr(restart, "_systemctl", lambda *_: f"MainPID={pid}\nActiveState={active}\nJob={job}")
    assert restart._restart_abandoned() is abandoned


@pytest.mark.asyncio
async def test_terminal_admission_before_await_and_during_cutover(data, monkeypatch, settings):
    from unittest.mock import AsyncMock
    from twicc import terminal

    settings.TWICC_PASSWORD_HASH = ""
    monkeypatch.setattr(terminal, "scope_remote_access_blocked", lambda _: False)
    monkeypatch.setattr(registry, "get_agent_manager_registry", lambda: {})
    scope = {"type": "websocket"}
    receive = AsyncMock(return_value={"type": "websocket.connect"})
    send = AsyncMock()
    opened = asyncio.Event()

    async def opening(*args):
        opened.set()
        await asyncio.Future()

    monkeypatch.setattr(terminal, "_open_terminal", opening)
    task = asyncio.create_task(terminal.terminal_application(scope, receive, send))
    try:
        await asyncio.wait_for(opened.wait(), 1)
        assert restart.busy()
        assert not await restart._restart()
    finally:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
    assert not restart.busy()
    monkeypatch.setattr(terminal, "_raw_children", frozenset({7}))
    assert restart.busy()
    monkeypatch.setattr(terminal, "_raw_children", frozenset())
    monkeypatch.setattr(restart, "_closed", True)
    monkeypatch.setattr(terminal, "_open_terminal", AsyncMock(side_effect=AssertionError("spawned")))
    await terminal.terminal_application(scope, receive, send)
    send.assert_awaited_once_with({"type": "websocket.close", "code": 1012})
    assert not terminal.has_terminal_work()


@pytest.mark.parametrize("mode,groups,safe", [
    ("control-group", ("0::/unit", "0::/other"), False),
    ("mixed", ("0::/other", "0::/unit/subgroup"), False),
    ("control-group", ("0::/unit-other", "0::/other"), True),
    ("control-group", ("1:name=systemd:/other", "1:name=systemd:/other"), True),
    ("process", ("0::/unit", "0::/unit"), True),
    ("control-group", ("invalid", "0::/other"), False),
    ("control-group", None, False),
])
def test_detached_tmux_server_and_pane_membership(monkeypatch, mode, groups, safe):
    from twicc.core.services import worktree_management

    def inventory(*, include_server):
        assert include_server
        return ((1, 2), False, None) if groups else ((), True, "unknown")

    monkeypatch.setattr(worktree_management, "_tmux_pids", inventory)
    monkeypatch.setattr(restart, "_systemctl", lambda *_: f"ControlGroup=/unit\nKillMode={mode}")
    monkeypatch.setattr(Path, "read_text", lambda path: groups[int(path.parent.name) - 1])
    assert restart._detached_terminals_safe() is safe


def test_terminal_inventory_includes_server_and_deduplicates(monkeypatch, tmp_path):
    from twicc.core.services import worktree_management

    monkeypatch.setenv("TMUX_TMPDIR", str(tmp_path))
    socket = tmp_path / f"tmux-{os.getuid()}" / worktree_management.TMUX_SOCKET_NAME
    socket.parent.mkdir()
    socket.touch()
    monkeypatch.setattr(worktree_management, "get_tmux_path", lambda: "/fake/tmux")

    def run(argv, **kwargs):
        assert argv[-1] == "#{pid} #{pane_pid}"
        return SimpleNamespace(returncode=0, stdout="42 11\n42 12\n")

    monkeypatch.setattr(subprocess, "run", run)
    assert worktree_management._tmux_pids(include_server=True) == ((42, 11, 12), False, None)


@pytest.mark.asyncio
async def test_detached_terminal_at_risk_defers_to_manual_restart(data, monkeypatch):
    from unittest.mock import AsyncMock
    from twicc import provider_updates

    path = candidate()
    runtime.stage_candidate("codex", path.name, path)
    monkeypatch.setattr(provider_updates, "_broadcast", AsyncMock())
    monkeypatch.setattr(restart, "busy", lambda: False)
    monkeypatch.setattr(restart, "_managed", lambda: True)
    monkeypatch.setattr(restart, "_detached_terminals_safe", lambda: False)
    monkeypatch.setattr(restart, "_systemctl", lambda *_: pytest.fail("unsafe restart"))
    await restart._restart()
    assert not restart.restarting()
    assert runtime.get_status()["state"] == "manual_restart"
    assert runtime.get_status()["staged"] == {"codex": path.name}


def claude_candidate(version):
    path = runtime._directory("claude_code", version)
    sdk = path / "claude_agent_sdk"
    binary = sdk / "_bundled" / "claude"
    binary.parent.mkdir(parents=True)
    (sdk / "__init__.py").touch()
    binary.write_text("#!/bin/sh\necho fixture\n")
    binary.chmod(0o700)
    (binary.parent / "claude.version").write_text("fixture")
    metadata = path / f"claude_agent_sdk-{version}.dist-info"
    metadata.mkdir()
    (metadata / "METADATA").write_text(f"Name: claude-agent-sdk\nVersion: {version}\n")
    return path


def test_alternating_updates_restart_failure_and_pair_rollback(data, monkeypatch):
    monkeypatch.setattr(runtime, "_probe", lambda _: None)
    monkeypatch.setattr(runtime, "_select", lambda paths: setattr(runtime, "_selected", paths))

    def install(path):
        runtime.stage_candidate(path.parent.name, path.name, path)
        runtime.prepare_boot()
        assert runtime.transition("activating", "success")
        return path

    a1 = install(claude_candidate("0.1.1"))
    b1 = install(candidate("0.2.1"))
    a2 = install(claude_candidate("0.1.2"))
    b2 = install(candidate("0.2.2"))
    assert runtime.get_status()["backups"] == {"claude_code": a1.name, "codex": b1.name}
    assert all(p.exists() for p in (a1, b1, a2, b2))
    a3 = install(claude_candidate("0.1.3"))
    assert not a1.exists() and b1.exists()
    bad = candidate("0.2.3")
    runtime.stage_candidate("codex", bad.name, bad)
    (bad / "codex_cli_bin/bin/codex").unlink()
    runtime.prepare_boot()
    assert runtime.get_status()["backups"] == {"claude_code": a2.name, "codex": b1.name}
    assert not bad.exists()
    runtime.stage_rollback()
    runtime.prepare_boot()
    assert runtime.transition("activating", "success")
    assert runtime.get_status()["active"] == {"claude_code": a2.name, "codex": b2.name}
    assert runtime.get_status()["backups"] == {"claude_code": a3.name, "codex": b1.name}
    b3 = install(candidate("0.2.3"))
    assert not b1.exists()
    assert all(p.exists() for p in (a2, a3, b2, b3))


def test_legacy_record_and_in_use_paths_survive_boot(data, monkeypatch):
    active = candidate("0.3.4")
    previous = candidate("0.3.3")
    leased = candidate("0.3.2")
    selected = candidate("0.3.1")
    claude = claude_candidate("0.1.0")
    runtime._save(dict(active={"codex": active.name, "claude_code": claude.name},
                       previous={"codex": previous.name, "claude_code": claude.name},
                       state="success", staged={}, error=None))
    assert runtime.get_status()["backups"] == {"codex": previous.name}
    runtime._selected["codex"] = selected
    link = selected.parent / "0.3.0"
    link.symlink_to(selected, target_is_directory=True)
    unrelated = selected.parent / "0.2.9"
    unrelated.mkdir()
    fd = runtime._lease(leased)
    try:
        runtime.prepare_boot()
        assert leased.exists()
        with pytest.raises(BlockingIOError):
            runtime.retire(leased, leased.parent / "replacement")
    finally:
        os.close(fd)
    runtime.prepare_boot()
    assert not leased.exists()
    assert all(path.exists() for path in (active, previous, selected, link, unrelated, claude))


def test_cleanup_error_does_not_fail_activation(data, monkeypatch):
    current = candidate()
    old = candidate("0.1.1")
    runtime.stage_candidate("codex", current.name, current)
    monkeypatch.setattr(runtime, "retire", lambda *_: (_ for _ in ()).throw(PermissionError()))
    assert runtime.transition("waiting", "success")
    assert runtime.get_status()["active"] == {"codex": current.name}
    assert old.exists()
