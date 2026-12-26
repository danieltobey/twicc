"""On-demand, progressive allocated-space estimates for linked checkouts."""

import asyncio
import os
import stat
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from threading import Event
from time import monotonic
from typing import NamedTuple

import orjson
from django.core.exceptions import RequestDataTooBig
from django.http import HttpResponseNotAllowed, StreamingHttpResponse

from twicc.core.services import worktree_dependencies, worktree_management
from twicc.core.services.worktree_git import WorktreeGitError, _identity, _registered_git_dir

_SCAN_WORKERS = ThreadPoolExecutor(max_workers=2, thread_name_prefix="worktree-storage")
_STREAM_SECONDS = 45
_CHECKOUT_SECONDS = 5
_CACHE_SECONDS = 30
_CACHE_ENTRIES = 128
_CACHE_MAX_LINKS = 4096
_MAX_ENTRIES = 250_000
_MAX_SEEN_LINKS = 250_000
_MAX_DEPTH = 128


class _ScanDeadline(Event):
    def __init__(self, deadline):
        super().__init__()
        self.deadline = deadline

    def is_set(self):
        return super().is_set() or monotonic() >= self.deadline


class _Measurement(NamedTuple):
    bytes: int | None
    complete: bool
    folders: dict[str, int]
    protected: set[str]
    digests: dict[str, int]
    # Multi-link inodes are applied in registration order across the stream.
    links: dict[tuple[int, int], tuple[int, str | None]]
    last_modified_at: str | None = None


class _CachedMeasurement(NamedTuple):
    expires: float
    measurement: _Measurement
    receipts: dict[str, tuple[str | None, str | None]]
    inspected: bool


# Only the event loop accesses the cache. Threads return completed snapshots.
_cache = OrderedDict()
_UNKNOWN = _Measurement(None, False, {}, set(), {}, {})


def _scan(path, expected, excluded, mounts, fingerprint, cancel):
    if mounts is None or cancel.is_set() or not hasattr(os, "O_NOFOLLOW"):
        return _UNKNOWN
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    folders = {}
    protected = set()
    links = {}
    digests = {}
    latest = None
    total = 0
    entries = 0
    complete = True
    candidates = worktree_dependencies.DEPENDENCY_PATHS

    def count(info, folder, absolute):
        nonlocal total, latest
        if latest is None or info.st_mtime_ns > latest:
            latest = info.st_mtime_ns
        if fingerprint and folder is not None and folder not in protected:
            digest = worktree_dependencies.folder_entry_digest(absolute, info)
            digests[folder] = digests.get(folder, 0) + digest
        size = info.st_blocks * 512
        if not stat.S_ISDIR(info.st_mode) and info.st_nlink > 1:
            links.setdefault((info.st_dev, info.st_ino), (size, folder))
        else:
            total += size
            if folder is not None:
                folders[folder] += size

    def visit(fd, relative, folder, device, depth):
        nonlocal complete, entries
        if depth >= _MAX_DEPTH:
            complete = False
            return
        with os.scandir(fd) as children:
            for child in children:
                if cancel.is_set() or entries >= _MAX_ENTRIES:
                    complete = False
                    return
                entries += 1
                if child.name == ".git":
                    continue
                subpath = os.path.join(relative, child.name)
                absolute = os.path.join(path, subpath)
                root = subpath in candidates
                if absolute in excluded or absolute in mounts:
                    if root:
                        folders[subpath] = 0
                    if root or folder is not None:
                        protected.add(subpath if root else folder)
                    continue
                try:
                    info = child.stat(follow_symlinks=False)
                    is_directory = stat.S_ISDIR(info.st_mode)
                    if root:
                        folders[subpath] = 0
                        if not is_directory or info.st_dev != device:
                            protected.add(subpath)
                    if info.st_dev != device:
                        if folder is not None:
                            protected.add(folder)
                        continue
                    if is_directory:
                        subfd = os.open(child.name, flags, dir_fd=fd)
                        try:
                            opened = os.fstat(subfd)
                            if not os.path.samestat(opened, info):
                                complete = False
                                continue
                            child_folder = subpath if root else folder
                            count(opened, child_folder, absolute)
                            visit(subfd, subpath, child_folder, device, depth + 1)
                        finally:
                            os.close(subfd)
                    else:
                        count(info, subpath if root else folder, absolute)
                except OSError:
                    complete = False

    try:
        if os.path.realpath(path) != path:
            return _UNKNOWN
        fd = os.open(path, flags)
        try:
            info = os.fstat(fd)
            if not os.path.samestat(info, expected) or not hasattr(info, "st_blocks"):
                return _UNKNOWN
            count(info, None, path)
            visit(fd, "", None, info.st_dev, 0)
            if os.path.realpath(path) != path or not os.path.samestat(info, os.lstat(path)):
                return _UNKNOWN
        finally:
            os.close(fd)
    except OSError:
        return _UNKNOWN
    modified = datetime.fromtimestamp(latest // 1_000_000_000, UTC).isoformat()
    return _Measurement(total, complete and not cancel.is_set(), folders, protected, digests, links, modified)


def _inspect_folders(path, measurement, cancel):
    receipts = {}
    for relative in measurement.folders:
        if cancel.is_set():
            break
        if relative not in measurement.protected:
            receipt, reason, digest = worktree_dependencies.inspect_folder_snapshot(path, relative, cancel)
            if receipt is not None and digest != measurement.digests.get(relative):
                receipt, reason = None, "changed"
            receipts[relative] = receipt, reason
    return receipts


def _measure(checkout, inventory, excluded, fingerprint, cached, cancel):
    if cancel.is_set():
        return _UNKNOWN, None
    try:
        expected = os.lstat(checkout.path)
        git_dir = _registered_git_dir(checkout, inventory.common_dir, deadline=cancel.deadline)
        if not git_dir or _identity(checkout, inventory, git_dir) != checkout.identity:
            return _UNKNOWN, None
        measurement = cached
        if cached is None:
            measurement = _scan(
                checkout.path, expected, excluded, worktree_dependencies.mount_points(), fingerprint, cancel,
            )
        if _identity(checkout, inventory, git_dir) != checkout.identity:
            return _UNKNOWN, None
        return measurement, git_dir
    except (OSError, WorktreeGitError):
        return _UNKNOWN, None


def _verified_receipts(checkout, inventory, git_dir, measurement, cancel):
    receipts = _inspect_folders(checkout.path, measurement, cancel)
    try:
        matches = _identity(checkout, inventory, git_dir) == checkout.identity
    except OSError:
        matches = False
    return receipts if matches else None


async def _storage_row(row, measurement, receipts, cached, seen):
    total = measurement.bytes
    complete = measurement.complete
    by_folder = measurement.folders.copy()
    for index, (inode, (size, relative)) in enumerate(measurement.links.items()):
        if index and index % 1024 == 0:
            await asyncio.sleep(0)
        if inode not in seen:
            if len(seen) >= _MAX_SEEN_LINKS:
                complete = False
                continue
            seen.add(inode)
            total += size
            if relative is not None:
                by_folder[relative] += size
    folders = []
    eligible = not set(row["blockers"]).difference(worktree_dependencies.FILE_ONLY_BLOCKERS)
    for relative, size in sorted(by_folder.items()):
        fallback = "unknown" if eligible else "blocked"
        if relative in measurement.protected:
            fallback = "protected"
        receipt, reason = receipts.get(relative, (None, fallback)) if complete else (None, fallback)
        folders.append({"path": relative, "bytes": size, "receipt": receipt, "reason": reason})
    return {
        "path": row["path"], "identity": row["identity"], "bytes": total,
        "complete": complete, "cached": cached, "folders": folders,
        "last_modified_at": measurement.last_modified_at,
    }


async def _stream(inventory, rows, refresh):
    loop = asyncio.get_running_loop()
    limit = monotonic() + _STREAM_SECONDS
    seen = set()
    excluded = frozenset(
        {worktree.canonical_path for worktree in inventory.worktrees} | {inventory.common_dir},
    )
    checkouts = {checkout.path: checkout for checkout in inventory.worktrees}
    for row in rows:
        path = row["path"]
        identity = row["identity"]
        key = (inventory.common_dir, path, identity, excluded)
        cached = None if refresh or not identity else _cache.get(key)
        now = monotonic()
        eligible = not set(row["blockers"]).difference(worktree_dependencies.FILE_ONLY_BLOCKERS)
        # A measurement taken while busy had no cleanup inspection. If this
        # checkout is now eligible, measure again to bind any new receipts to
        # the same snapshot as the displayed bytes.
        if cached and cached.expires > now and (not eligible or cached.inspected or not cached.measurement.folders):
            _cache.move_to_end(key)
            cached_measurement, cached_receipts = cached.measurement, cached.receipts
        else:
            cached_measurement, cached_receipts = None, {}
        if refresh:
            _cache.pop(key, None)
        was_cached = inspected = False
        measurement, receipts = _UNKNOWN, {}
        checkout = checkouts.get(path)
        if checkout and identity and checkout.identity == identity and now < limit:
            deadline = min(limit, now + _CHECKOUT_SECONDS)
            cancel = _ScanDeadline(deadline)
            try:
                future = loop.run_in_executor(
                    _SCAN_WORKERS, _measure, checkout, inventory, excluded, eligible, cached_measurement, cancel,
                )
                # Give the cooperative scan time to return its partial result.
                measurement, git_dir = await asyncio.wait_for(future, deadline - now + 0.1)
                was_cached = git_dir is not None and cached_measurement is not None
                remaining = deadline - monotonic()
                if eligible and was_cached:
                    receipts = cached_receipts
                elif eligible and measurement.complete and measurement.folders and remaining > 0:
                    future = loop.run_in_executor(
                        _SCAN_WORKERS, _verified_receipts, checkout, inventory, git_dir, measurement, cancel,
                    )
                    verified = await asyncio.wait_for(future, remaining + 0.1)
                    if verified is None:
                        measurement = _UNKNOWN
                    else:
                        receipts = verified
                        inspected = True
            except TimeoutError:
                pass
            finally:
                cancel.set()
            if not was_cached and measurement.complete and len(measurement.links) <= _CACHE_MAX_LINKS:
                _cache[key] = _CachedMeasurement(monotonic() + _CACHE_SECONDS, measurement, receipts, inspected)
                _cache.move_to_end(key)
                if len(_cache) > _CACHE_ENTRIES:
                    _cache.popitem(last=False)
        result = await _storage_row(row, measurement or _UNKNOWN, receipts, was_cached, seen)
        yield orjson.dumps(result) + b"\n"


async def storage_view(request):
    if request.method != "POST":
        return HttpResponseNotAllowed(["POST"])
    try:
        data = orjson.loads(request.body)
    except RequestDataTooBig:
        return worktree_management._error("invalid_request", 413)
    except orjson.JSONDecodeError:
        return worktree_management._error("invalid_request", 400)
    if (
        not isinstance(data, dict)
        or not all(isinstance(data.get(key), str) and data[key] and "\0" not in data[key]
                   for key in ("project_id", "common_dir"))
        or not isinstance(data.get("refresh"), bool)
    ):
        return worktree_management._error("invalid_request", 400)
    try:
        _, inventory, rows = await worktree_management._inventory(data["project_id"])
    except WorktreeGitError as exc:
        return worktree_management._error(exc.code, 404 if exc.code == "project_not_found" else 409)
    if data["common_dir"] != inventory.common_dir:
        return worktree_management._error("worktree_changed")
    response = StreamingHttpResponse(_stream(inventory, rows, data["refresh"]), content_type="application/x-ndjson")
    response["Cache-Control"] = "no-store"
    return response
