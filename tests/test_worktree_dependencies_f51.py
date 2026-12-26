"""Dependency cleanup tests use disposable repositories and an isolated test database."""

import asyncio
import os
from threading import Event
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from asgiref.sync import sync_to_async
from tests.test_worktree_management_f51 import environment, find, git, new_repo, snapshot, worktree

from twicc.agent.states import AgentState
from twicc.core.enums import Provider
from twicc.core.services import worktree_dependencies as dependencies
from twicc.worktree_admission import try_admit_paths

CLEAR_URL = "/api/worktrees/clear-dependencies/"


def _install(path, relative):
    folder = path / relative
    folder.mkdir(parents=True)
    with (path / ".gitignore").open("a") as ignore:
        ignore.write(f"/{relative}/\n")
    if relative == ".venv":
        (path / "pyproject.toml").write_text('[project]\nname = "fixture"\nversion = "0.1.0"\n')
        (path / "uv.lock").write_text(
            'version = 1\nrevision = 3\n[[package]]\nname = "fixture"\nversion = "0.1.0"\nsource = { editable = "." }\n'
        )
        (folder / "pyvenv.cfg").write_text("home = /usr/bin\ninclude-system-site-packages = false\n")
        (folder / ".gitignore").write_text("*\n")
        (folder / "bin").mkdir()
        (folder / "bin" / "python").symlink_to("/usr/bin/python")
        (folder / "bin" / "python3").symlink_to("python")
    else:
        (folder.parent / "package.json").write_text('{"name":"fixture","version":"0.1.0"}')
        (folder.parent / "package-lock.json").write_text('{"name":"fixture","lockfileVersion":3}')
        (folder / "db").mkdir()
        (folder / "db" / "cli.js").write_text("package contents")
        (folder / ".bin").mkdir()
        (folder / ".bin" / "package-cli").symlink_to("../db/cli.js")
    return folder


@pytest.fixture
def checkout(tmp_path):
    return worktree(new_repo(tmp_path / "main"), "topic", "linked checkout")


def _inspect(checkout, relative):
    return dependencies.inspect_folder(str(checkout), relative, Event())


def test_preview_requires_exact_ignored_roots_and_project_metadata(checkout):
    folder = _install(checkout, "frontend/node_modules")
    receipt, reason, stamp = dependencies.inspect_folder_snapshot(str(checkout), "frontend/node_modules", Event())
    assert receipt and reason is None
    assert stamp == sum(
        dependencies.folder_entry_digest(str(path), path.lstat()) for path in [folder, *folder.rglob("*")]
    )
    assert _inspect(checkout, "../frontend/node_modules") == (None, "blocked")

    (folder.parent / "package-lock.json").write_text('{"name":"other-project","lockfileVersion":3}')
    assert _inspect(checkout, "frontend/node_modules") == (None, "blocked")
    (folder.parent / "package-lock.json").write_text('{"name":"fixture","lockfileVersion":3}')
    (checkout / ".gitignore").write_text("*.local\n")
    assert _inspect(checkout, "frontend/node_modules") == (None, "blocked")
    (checkout / ".gitignore").write_text("/frontend/node_modules/\n")
    git(checkout, "add", "-f", folder / "db" / "cli.js")
    assert _inspect(checkout, "frontend/node_modules") == (None, "protected")
    stopped = Event()
    stopped.set()
    assert dependencies.inspect_folder(str(checkout), "frontend/node_modules", stopped) == (None, "unknown")


@pytest.mark.parametrize("name", [".git", "settings.json", "state.sqlite", "provider-homes", "session.jsonl"])
def test_protects_nested_repository_and_known_local_data(checkout, name):
    folder = _install(checkout, "node_modules")
    (folder / "db" / name).touch()
    assert _inspect(checkout, "node_modules") == (None, "protected")


def test_protects_dependency_root_symlinks_and_same_device_mounts(checkout, monkeypatch):
    folder = _install(checkout, "frontend/node_modules")
    outside = checkout.parent / "original dependencies"
    folder.rename(outside)
    folder.symlink_to(outside, target_is_directory=True)
    assert _inspect(checkout, "frontend/node_modules") == (None, "protected")
    folder.unlink()
    outside.rename(folder)
    real_mounts = dependencies.mount_points()
    monkeypatch.setattr(dependencies, "mount_points", lambda: real_mounts | {str(folder / "db")})
    assert _inspect(checkout, "frontend/node_modules") == (None, "protected")


def test_uv_generated_ignore_allows_cleanup_only_if_all_dependencies_are_ignored(checkout):
    folder = _install(checkout, ".venv")
    (checkout / ".gitignore").write_text("*.local\n")
    receipt, reason = _inspect(checkout, ".venv")
    assert receipt and reason is None
    (folder / ".gitignore").write_text("*\n!notes.txt\n")
    (folder / "notes.txt").write_text("Visible untracked data")
    assert _inspect(checkout, ".venv") == (None, "protected")


async def _selection(environment, selections):
    inventory = await snapshot(environment.first, environment.root.pk)
    items = []
    for checkout, folders in selections:
        row = find(inventory, checkout)
        item = {key: row[key] for key in ("path", "branch", "commit", "identity")}
        item["folders"] = []
        for folder in folders:
            receipt, reason = await asyncio.to_thread(_inspect, checkout, folder)
            assert receipt and reason is None
            item["folders"].append({"path": folder, "receipt": receipt})
        items.append(item)
    return {"project_id": environment.root.pk, "common_dir": inventory.json()["common_dir"], "items": items}


async def _clear(environment, request):
    response = await environment.first.post(CLEAR_URL, data=request, content_type="application/json")
    assert response.status_code == 200, response.content
    return response.json()["results"]


@pytest.mark.asyncio
@pytest.mark.django_db(transaction=True)
async def test_batch_clears_only_selected_dependencies_on_idle_checkouts(environment):
    e = environment
    npm = _install(e.target, "frontend/node_modules")
    venv = _install(e.external, ".venv")
    protected = e.target / "database.local"
    protected.write_text("local user data")
    external_file = e.repo / "outside-dependency"
    external_file.write_text("a file shared with uv's cache")
    os.link(external_file, npm / "db" / "cached.py")
    os.link(external_file, venv / "cached.py")
    os.link(external_file, venv / "cached-alias.py")
    (npm / "external-link").symlink_to(external_file)

    request = await _selection(e, [(e.target, ["frontend/node_modules"]), (e.external, [".venv"])])
    assert await _clear(e, request) == [
        {"path": str(e.target), "folder": "frontend/node_modules", "status": "cleared"},
        {"path": str(e.external), "folder": ".venv", "status": "cleared"},
    ]
    assert not npm.exists() and not venv.exists()
    assert external_file.read_text() == "a file shared with uv's cache"
    assert protected.read_text() == "local user data"
    assert (e.target / "keep.txt").is_file() and (e.external / "keep.txt").is_file()
    assert await sync_to_async(git)(e.repo, "rev-parse", "refs/heads/topic")
    await e.hidden.arefresh_from_db()
    await e.linked.arefresh_from_db()
    assert e.linked.archived and e.hidden.hidden


@pytest.mark.asyncio
@pytest.mark.django_db(transaction=True)
async def test_same_size_changes_and_stale_receipts_block_before_cleanup(environment):
    e = environment
    folder = _install(e.target, "node_modules")
    request = await _selection(e, [(e.target, ["node_modules"])])
    script = folder / "db" / "cli.js"
    original = script.stat()
    script.write_text("changed contents")
    assert script.stat().st_size == original.st_size
    os.utime(script, ns=(original.st_atime_ns, original.st_mtime_ns))
    assert (await _clear(e, request))[0]["status"] == "changed"
    assert script.read_text() == "changed contents"

    request = await _selection(e, [(e.target, ["node_modules"])])
    receipt = request["items"][0]["folders"][0]["receipt"]
    request["items"][0]["folders"][0]["receipt"] = "0:" + receipt.split(":")[1]
    assert (await _clear(e, request))[0]["status"] == "changed"
    assert script.exists()


@pytest.mark.asyncio
@pytest.mark.django_db(transaction=True)
async def test_final_activity_recheck_sees_hidden_agent_and_keeps_admission_reserved(environment, monkeypatch):
    e = environment
    folder = _install(e.target, "node_modules")
    request = await _selection(e, [(e.target, ["node_modules"])])
    real_recheck = dependencies._recheck_activity

    async def recheck(*args):
        assert try_admit_paths(e.target / "nested", canonical=True) is None
        agent = SimpleNamespace(session_id=e.hidden.pk, state=AgentState.ASSISTANT_TURN,
                                cwd=str(e.target), _work_dirs=())
        monkeypatch.setitem(e.registry.get(Provider.CLAUDE_CODE)._agents, e.hidden.pk, agent)
        await real_recheck(*args)

    monkeypatch.setattr(dependencies, "_recheck_activity", recheck)
    assert (await _clear(e, request))[0]["status"] == "blocked"
    assert folder.is_dir()
    lease = try_admit_paths(e.target, canonical=True)
    assert lease is not None
    lease.release()


@pytest.mark.asyncio
@pytest.mark.django_db(transaction=True)
async def test_link_swapped_after_preview_recheck_is_never_traversed(environment, monkeypatch):
    e = environment
    folder = _install(e.target, "node_modules")
    request = await _selection(e, [(e.target, ["node_modules"])])
    moved = e.target / "real original dependencies"
    real_recheck = dependencies._recheck_activity

    async def swap(*args):
        await real_recheck(*args)
        folder.rename(moved)
        folder.symlink_to(moved, target_is_directory=True)

    monkeypatch.setattr(dependencies, "_recheck_activity", swap)
    assert (await _clear(e, request))[0]["status"] in {"blocked", "changed"}
    assert folder.is_symlink() and (moved / "db" / "cli.js").is_file()


@pytest.mark.asyncio
@pytest.mark.django_db(transaction=True)
async def test_partial_failure_reports_completed_mutations_and_continues_other_folder(environment, monkeypatch):
    e = environment
    npm = _install(e.target, "node_modules")
    venv = _install(e.external, ".venv")
    (npm / "db" / "another.js").touch()
    request = await _selection(e, [(e.target, ["node_modules"]), (e.external, [".venv"])])
    unlink = os.unlink

    # Use an injected error after the first unlink regardless of directory order.
    def fail_after_first(name, *, dir_fd=None):
        if dir_fd is not None and os.readlink(f"/proc/self/fd/{dir_fd}").startswith(str(npm) + "/"):
            fail_after_first.calls += 1
            if fail_after_first.calls == 2:
                raise PermissionError("fixture denies the second unlink")
        unlink(name, dir_fd=dir_fd)

    fail_after_first.calls = 0
    monkeypatch.setattr(os, "unlink", fail_after_first)
    assert [result["status"] for result in await _clear(e, request)] == ["partial", "cleared"]
    assert npm.is_dir() and not venv.exists()
