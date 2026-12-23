import asyncio
import os
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import AsyncMock, Mock
from urllib.parse import urlencode

import orjson
import pytest
from asgiref.sync import sync_to_async
from django.test import RequestFactory

from twicc import projects, terminal, views
from twicc.core.models import Project, Session
from twicc.core.services.project_mutation import create_project_from_payload
from twicc.core.services.worktree_history import mark_worktree_removed
from twicc.worktree_admission import PathAdmissionBlocked, try_admit_paths, try_reserve_removal


def test_aliases_and_overlapping_paths_share_the_gate_across_threads(tmp_path):
    checkout = tmp_path / "worktree with spaces"
    checkout.mkdir()
    alias = tmp_path / "alias"
    alias.symlink_to(checkout, target_is_directory=True)
    sibling = tmp_path / "worktree with spaces sibling"

    first = try_admit_paths(alias / "subfolder")
    second = try_admit_paths(checkout)
    assert first is not None and second is not None
    with ThreadPoolExecutor(max_workers=1) as worker:
        try:
            assert worker.submit(try_reserve_removal, checkout).result() is None
            worker.submit(first.release).result()
            first.release()
            assert worker.submit(try_reserve_removal, checkout).result() is None
        finally:
            first.release()
            second.release()

        removal = worker.submit(try_reserve_removal, checkout).result()
        assert removal is not None
        with removal:
            assert try_reserve_removal(tmp_path) is None
            assert try_admit_paths(alias / "subfolder", sibling) is None
            sibling_removal = try_reserve_removal(sibling)
            assert sibling_removal is not None
            sibling_removal.release()


def test_process_in_parent_working_directory_does_not_claim_descendants(tmp_path):
    checkout = tmp_path / "checkout"
    process = try_admit_paths(tmp_path, subtree=False)
    assert process is not None
    with process:
        removal = try_reserve_removal(checkout)
        assert removal is not None
        with removal:
            new_process = try_admit_paths(tmp_path, subtree=False)
            assert new_process is not None
            new_process.release()
            assert try_admit_paths(checkout / "subfolder", subtree=False) is None


@pytest.mark.asyncio
async def test_project_creation_refuses_before_making_directory(tmp_path):
    target = tmp_path / "removing"
    directory = target / "new"
    payload = {"directory": str(directory), "create_directory": True}
    lease = try_reserve_removal(target)
    assert lease is not None
    with lease:
        response = await views._create_project(RequestFactory().post(
            "/api/projects/", data=orjson.dumps(payload), content_type="application/json",
        ))
        assert response.status_code == 409
        assert orjson.loads(response.content)["code"] == "worktree_removal_in_progress"
        result = await create_project_from_payload(payload)
        assert not result.success
        assert result.errors[0].code == "worktree_removal_in_progress"
    assert not directory.exists()


@pytest.mark.asyncio
async def test_project_registration_holds_until_announcement_finishes(tmp_path, monkeypatch):
    checkout = tmp_path / "checkout"
    entered, finish = asyncio.Event(), asyncio.Event()
    unit = object()

    async def announce(*args, **kwargs):
        entered.set()
        await finish.wait()

    register = Mock(return_value=(unit, True, False))
    monkeypatch.setattr(projects, "register_project_db_only", register)
    monkeypatch.setattr(projects, "announce_registered_project", announce)
    removal = try_reserve_removal(checkout)
    assert removal is not None
    with removal, pytest.raises(PathAdmissionBlocked):
        await projects.register_project("id", directory=str(checkout))
    register.assert_not_called()

    task = asyncio.create_task(projects.register_project("id", directory=str(checkout)))
    try:
        await asyncio.wait_for(entered.wait(), 2)
        assert try_reserve_removal(checkout) is None
    finally:
        finish.set()
        assert await task == (unit, True)
    removal = try_reserve_removal(checkout)
    assert removal is not None
    removal.release()


@pytest.mark.asyncio
@pytest.mark.parametrize("use_tmux", [False, True])
async def test_terminal_fork_and_client_cleanup_hold_the_path(tmp_path, monkeypatch, settings, use_tmux):
    settings.TWICC_PASSWORD_HASH = ""
    checkout = tmp_path / "checkout"
    checkout.mkdir()
    started = asyncio.Event()
    closed = []
    child_pid = 54321
    pidfd, signal_exit = os.pipe()
    child_exited = False

    async def serve(*_args):
        started.set()
        await asyncio.Future()

    def close_client(fd, pid):
        os.close(fd)
        closed.append(pid)

    def spawn(cwd, *_args, **_kwargs):
        assert cwd == str(checkout)
        assert terminal.has_terminal_work()
        assert try_reserve_removal(checkout) is None
        return child_pid, os.open(os.devnull, os.O_RDWR)

    spawn = Mock(side_effect=spawn)
    monkeypatch.setattr(terminal, "scope_remote_access_blocked", lambda _: False)
    monkeypatch.setattr(terminal, "get_terminal_cwd", AsyncMock(return_value=terminal.TerminalLocation(str(checkout))))
    monkeypatch.setattr(terminal, "_terminal_checkout_removed", lambda *_: False)
    monkeypatch.setattr(terminal, "wants_tmux", lambda _: use_tmux)
    monkeypatch.setattr(terminal, "get_tmux_path", lambda: "/usr/bin/tmux")
    monkeypatch.setattr(terminal, "purge_tmux_global_env", Mock())
    monkeypatch.setattr(terminal, "spawn_tmux_pty" if use_tmux else "spawn_pty", spawn)
    monkeypatch.setattr(terminal, "set_winsize", Mock())
    monkeypatch.setattr(terminal, "_serve_terminal", serve)
    monkeypatch.setattr(terminal, "cleanup_pty", close_client)
    monkeypatch.setattr(terminal, "_child_reaped", lambda _pid: child_exited)
    monkeypatch.setattr(terminal.os, "pidfd_open", lambda _pid: pidfd, raising=False)

    scope = {"type": "websocket", "url_route": {"kwargs": {"project_id": "test"}}}
    receive = AsyncMock(return_value={"type": "websocket.connect"})
    send = AsyncMock()
    removal = try_reserve_removal(checkout)
    assert removal is not None
    with removal:
        await terminal.terminal_application(scope, receive, send)
    spawn.assert_not_called()
    assert not terminal.has_terminal_work()
    send.assert_awaited_with({"type": "websocket.close", "code": terminal.WS_CLOSE_WORKTREE_REMOVAL})

    task = asyncio.create_task(terminal.terminal_application(scope, receive, send))
    try:
        await asyncio.wait_for(started.wait(), 2)
        assert terminal.has_terminal_work()
        assert (child_pid in terminal.raw_terminal_pids()) is not use_tmux
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        assert closed == [child_pid]
        assert terminal.has_terminal_work()
        assert try_reserve_removal(checkout) is None
        assert (child_pid in terminal.raw_terminal_pids()) is not use_tmux
    finally:
        child_exited = True
        os.write(signal_exit, b"x")
        os.close(signal_exit)
        await asyncio.wait_for(asyncio.gather(*terminal._terminal_reapers), 2)

    assert child_pid not in terminal.raw_terminal_pids()
    assert not terminal.has_terminal_work()
    removal = try_reserve_removal(checkout)
    assert removal is not None
    removal.release()


@pytest.mark.asyncio
@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("recreated", [False, True])
async def test_removed_checkout_refuses_session_and_workspace_terminals(tmp_path, monkeypatch, settings, recreated):
    settings.TWICC_PASSWORD_HASH = ""
    checkout = tmp_path / "removed checkout"
    await sync_to_async(mark_worktree_removed)((), str(checkout))
    if recreated:
        checkout.mkdir()
    alias = tmp_path / "alias"
    alias.symlink_to(checkout, target_is_directory=True)
    # The watcher learns this project only after removal. The URL still has
    # the old project id, so resolve the guard against the actual saved session.
    project = await Project.objects.acreate(id="late", directory=str(checkout))
    await Session.objects.acreate(id="saved", project=project)
    spawn = Mock()
    monkeypatch.setattr(terminal, "scope_remote_access_blocked", lambda _: False)
    monkeypatch.setattr(terminal, "wants_tmux", lambda _: False)
    monkeypatch.setattr(terminal, "spawn_pty", spawn)

    for kwargs, qs in (
        ({"session_id": "saved", "project_id": "previous"}, b""),
        ({"project_id": "late"}, b""),
        ({}, urlencode({"name": "workspace", "cwd": str(checkout)}).encode()),
        ({}, urlencode({"name": "workspace", "cwd": str(alias)}).encode()),
    ):
        send = AsyncMock()
        scope = {"type": "websocket", "url_route": {"kwargs": kwargs}, "query_string": qs}
        await terminal.terminal_application(scope, AsyncMock(return_value={"type": "websocket.connect"}), send)
        send.assert_awaited_with({"type": "websocket.close", "code": terminal.WS_CLOSE_WORKTREE_REMOVED})
    spawn.assert_not_called()
