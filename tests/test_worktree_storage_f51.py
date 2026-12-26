"""Disposable fixtures for progressive worktree storage estimates."""

import asyncio
import os
import subprocess
from threading import Event
from unittest.mock import AsyncMock, Mock

import orjson
import pytest
from django.test import AsyncRequestFactory

from twicc.core.services import worktree_storage as storage
from twicc.core.services.worktree_git import list_git_worktrees


def _git(path, *args):
    env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
    env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull)
    return subprocess.run(["git", "-C", str(path), *args], env=env, check=True, capture_output=True, timeout=8)


@pytest.fixture
def checkout(tmp_path, monkeypatch):
    main = tmp_path / "main"
    main.mkdir()
    _git(main, "init", "--initial-branch=main")
    _git(main, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit",
         "--no-gpg-sign", "--allow-empty", "-m", "Fixture")
    target = tmp_path / "linked path"
    _git(main, "worktree", "add", "-b", "fixture", str(target))
    inventory = list_git_worktrees(str(main))
    row = {"path": str(target), "identity": inventory.worktrees[1].identity, "blockers": ["ignored_files"]}
    assert row["identity"]
    monkeypatch.setattr(storage.worktree_dependencies, "mount_points", set)
    monkeypatch.setattr(storage, "_cache", storage.OrderedDict())
    return target, inventory, row


def _allocated(path):
    return os.lstat(path).st_blocks * 512


@pytest.mark.asyncio
async def test_allocated_space_skips_links_mounts_git_and_nested_checkouts(tmp_path):
    target = tmp_path / "linked"
    deps = target / "frontend" / "node_modules"
    deps.mkdir(parents=True)
    (deps / "file").write_bytes(b"x" * 8192)
    os.link(deps / "file", deps / "another-name")
    external = tmp_path / "external"
    external.mkdir()
    (external / "file").write_bytes(b"x" * 32768)
    (deps / "external").symlink_to(external, target_is_directory=True)
    for relative in (".git", "nested", "mount"):
        excluded = target / relative
        excluded.mkdir()
        (excluded / "file").write_bytes(b"x" * 32768)
    measurement = storage._scan(str(target), target.stat(), {str(target / "nested")},
                                {str(target / "mount")}, False, Event())
    row = {"path": str(target), "identity": "fixture", "blockers": ["active_agents"]}
    seen = set()
    result = await storage._storage_row(row, measurement, {}, False, seen)
    depends_on_allocated = sum(_allocated(path) for path in [deps, deps / "file", deps / "external"])
    assert result["complete"]
    assert result["folders"] == [{
        "path": "frontend/node_modules", "bytes": depends_on_allocated, "receipt": None, "reason": "blocked",
    }]
    assert result["bytes"] == depends_on_allocated + _allocated(target) + _allocated(deps.parent)
    other = tmp_path / "other"
    other.mkdir()
    os.link(deps / "file", other / "cross-checkout")
    measurement = storage._scan(str(other), other.stat(), set(), set(), False, Event())
    result = await storage._storage_row(row, measurement, {}, False, seen)
    assert result["bytes"] == _allocated(other)


@pytest.mark.asyncio
async def test_receipt_digest_cache_and_refresh(checkout, monkeypatch):
    target, inventory, row = checkout
    deps = target / "node_modules"
    deps.mkdir()
    child = deps / "library"
    child.write_bytes(b"x" * 8192)

    def snapshot(_path, _relative, _cancel):
        digest = sum(storage.worktree_dependencies.folder_entry_digest(str(path), path.lstat())
                     for path in (deps, child))
        return "fixture-receipt", None, digest

    probe = Mock(side_effect=snapshot)
    monkeypatch.setattr(storage.worktree_dependencies, "inspect_folder_snapshot", probe)

    async def result(refresh=False):
        chunks = [orjson.loads(line) async for line in storage._stream(inventory, [row], refresh)]
        assert len(chunks) == 1
        return chunks[0]

    row["blockers"].append("active_agents")
    busy = await result()
    assert busy["folders"][0]["receipt"] is None
    probe.assert_not_called()
    row["blockers"].remove("active_agents")

    first = await result()
    assert first["folders"][0]["receipt"] == "fixture-receipt"
    assert not first["cached"]
    child.write_bytes(b"x" * 16384)
    cached = await result()
    assert cached["cached"]
    assert cached["folders"] == first["folders"]
    assert probe.call_count == 1

    row["blockers"].append("active_agents")
    busy = await result()
    assert busy["folders"][0]["receipt"] is None
    assert busy["folders"][0]["reason"] == "blocked"
    row["blockers"].remove("active_agents")

    def changed_snapshot(*args):
        child.write_bytes(b"y" * 32768)
        return snapshot(*args)

    probe.side_effect = changed_snapshot
    refreshed = await result(refresh=True)
    assert not refreshed["cached"]
    assert refreshed["folders"][0]["receipt"] is None
    assert refreshed["folders"][0]["reason"] == "changed"


@pytest.mark.asyncio
async def test_incomplete_scan_has_no_receipts(checkout, monkeypatch):
    target, inventory, row = checkout
    (target / "node_modules").mkdir()
    probe = Mock()
    monkeypatch.setattr(storage.worktree_dependencies, "inspect_folder_snapshot", probe)
    monkeypatch.setattr(storage, "_MAX_ENTRIES", 1)
    result = orjson.loads(await anext(storage._stream(inventory, [row], False)))
    assert not result["complete"]
    assert result["bytes"] is not None
    probe.assert_not_called()


@pytest.mark.asyncio
async def test_replaced_checkout_streams_unknown(checkout, monkeypatch):
    target, inventory, row = checkout
    monkeypatch.setattr(storage.worktree_management, "_inventory", AsyncMock(return_value=(None, inventory, [row])))
    request = AsyncRequestFactory().post("/api/worktrees/storage/", {
        "project_id": "fixture", "common_dir": inventory.common_dir, "refresh": False,
    }, content_type="application/json")
    response = await storage.storage_view(request)
    assert response["Content-Type"] == "application/x-ndjson"
    target.rename(target.with_name("moved"))
    target.mkdir()
    chunks = [orjson.loads(line) async for line in response.streaming_content]
    assert chunks == [{
        "path": str(target), "identity": row["identity"], "bytes": None, "complete": False,
        "cached": False, "folders": [], "last_modified_at": None,
    }]


@pytest.mark.asyncio
async def test_cancelled_stream_stops_worker(checkout, monkeypatch):
    _, inventory, row = checkout
    started, stopped = Event(), Event()

    def measure(_checkout, _inventory, _excluded, _eligible, _cached, cancel):
        started.set()
        if cancel.wait(2):
            stopped.set()
        return storage._UNKNOWN, None

    monkeypatch.setattr(storage, "_measure", measure)
    iterator = storage._stream(inventory, [row], False)
    task = asyncio.create_task(anext(iterator))
    try:
        assert await asyncio.to_thread(started.wait, 1)
    finally:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
        await iterator.aclose()
    assert await asyncio.to_thread(stopped.wait, 1)


@pytest.mark.asyncio
async def test_last_modified_uses_existing_scan_without_link_targets_or_git_data(tmp_path):
    target = tmp_path / 'checkout'
    target.mkdir()
    (target / '.git').touch()
    (target / 'file').touch()
    external = tmp_path / 'outside'
    external.touch()
    (target / 'link').symlink_to(external)
    for path in [target, target / 'link']:
        os.utime(path, (100, 100), follow_symlinks=False)
    os.utime(target / 'file', (200, 200))
    measured = storage._scan(str(target), target.stat(), set(), set(), False, Event())
    row = {'path': str(target), 'identity': 'fixture', 'blockers': []}
    result = await storage._storage_row(row, measured, {}, False, set())
    assert result['last_modified_at'] == '1970-01-01T00:03:20+00:00'
    assert (await storage._storage_row(row, storage._UNKNOWN, {}, False, set()))['last_modified_at'] is None
