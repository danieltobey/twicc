"""Preview and clear verified dependency roots in linked Git worktrees."""

import asyncio
import errno
import hashlib
import hmac
import os
import re
import secrets
import stat
import struct
import tomllib
from contextlib import ExitStack, contextmanager
from threading import Event
from time import monotonic
from typing import NamedTuple

import orjson
from asgiref.sync import sync_to_async
from django.core.exceptions import RequestDataTooBig
from django.db import DatabaseError
from django.db.models import Q
from django.http import HttpResponseNotAllowed, JsonResponse

from twicc import terminal
from twicc.agent.registry import get_agent_manager_registry
from twicc.core.models import Project
from twicc.core.services import worktree_git as git, worktree_management as management
from twicc.worktree_admission import try_reserve_removal

DEPENDENCY_PATHS = ("node_modules", "frontend/node_modules", ".venv")
FILE_ONLY_BLOCKERS = frozenset({"tracked_changes", "untracked_files", "ignored_files"})

_RECEIPT_KEY = secrets.token_bytes(32)
_RECEIPT_AGE = 300
_RECEIPT_FORMAT = re.compile(r"([0-9]{1,16}):([0-9a-f]{64})\Z")
_INSPECTION_TIME = 8
_MAX_DEPTH = 64
_MAX_ENTRIES = 500_000
_MAX_BATCH_LINKS = 50_000
_MAX_PROJECT_METADATA = 16 * 1024 * 1024
_MAX_ITEMS = 100
_MOUNT_ESCAPE = re.compile(rb"\\([0-7]{3})")
_NESTED_REPOSITORY_MARKERS = {".git", ".hg", ".svn", ".bzr"}
_SERVICE_DIRECTORIES = {".devctl", ".twicc", ".claude", ".codex", ".worktrees-env", "provider-homes"}
_DATA_SUFFIXES = (".db", ".sqlite", ".sqlite3", ".db-wal", ".db-shm", ".sqlite-wal", ".sqlite-shm",
                  ".sqlite3-wal", ".sqlite3-shm", ".jsonl", ".log", "-settings-presets.json")
_OPERATIONS = set()


class _FolderError(Exception):
    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


class _FileState(NamedTuple):
    device: int
    inode: int
    mode: int
    links: int
    size: int
    modified: int
    changed: int


class _Node(NamedTuple):
    state: _FileState
    children: dict[str, "_Node"] | None


class _Snapshot(NamedTuple):
    stamp: int
    original_stamp: int
    context: bytes
    directories: tuple[tuple[int, int], ...]
    node: _Node


type _InodeChanges = dict[tuple[int, int], tuple[_FileState, _FileState]]


def _state(info: os.stat_result) -> _FileState:
    return _FileState(info.st_dev, info.st_ino, info.st_mode, info.st_nlink, info.st_size,
                      info.st_mtime_ns, info.st_ctime_ns)


def folder_entry_digest(absolute_path: str, info: os.stat_result) -> int:
    """Digest one name and its filesystem change indicators without opening it."""
    return _entry_digest(absolute_path, _state(info))


def _entry_digest(absolute_path: str, state: _FileState) -> int:
    digest = hashlib.blake2b(digest_size=20)
    digest.update(struct.pack("!QQQQq", *state[:5]))
    digest.update(state.modified.to_bytes(16, signed=True))
    digest.update(state.changed.to_bytes(16, signed=True))
    digest.update(os.fsencode(absolute_path))
    return int.from_bytes(digest.digest())


def mount_points() -> set[str] | None:
    """Return Linux mounts, including same-device bind mounts, or unavailable."""
    try:
        with open("/proc/self/mountinfo", "rb") as mountinfo:
            result = set()
            for record in mountinfo:
                column = record.split(b" ", 5)[4]
                decoded = _MOUNT_ESCAPE.sub(lambda m: bytes((int(m[1], 8),)), column)
                if not decoded.startswith(b"/"):
                    return None
                result.add(os.fsdecode(decoded))
            return result if "/" in result else None
    except (IndexError, OSError, ValueError):
        return None


def _mount_id(fd: int) -> bytes:
    with open(f"/proc/self/fdinfo/{fd}", "rb") as info:
        for line in info:
            if line.startswith(b"mnt_id:"):
                return line.split()[1]
    raise _FolderError("unknown")


def _check_location(fd: int, path: str) -> None:
    if os.readlink(f"/proc/self/fd/{fd}") != path:
        raise _FolderError("changed")


def _protected_location(checkout: str, relative: str) -> None:
    folder = os.path.join(checkout, relative)
    mounts = mount_points()
    if mounts is None:
        raise _FolderError("unknown")
    if any(management._inside(mount, folder)
           or management._inside(mount, checkout) and management._inside(folder, mount) for mount in mounts):
        raise _FolderError("protected")
    if any(management._inside(root, folder) or management._inside(folder, root)
           for root in management._service_data_roots()):
        raise _FolderError("protected")


@contextmanager
def _open_dir(path: str, *, parent: int | None = None):
    if not hasattr(os, "O_NOFOLLOW") or os.open not in os.supports_dir_fd:
        raise _FolderError("unknown")
    if parent is not None:
        mode = os.stat(path, dir_fd=parent, follow_symlinks=False).st_mode
        if stat.S_ISLNK(mode):
            raise _FolderError("protected")
        if not stat.S_ISDIR(mode):
            raise _FolderError("changed")
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
    try:
        yield fd
    finally:
        os.close(fd)


@contextmanager
def _open_folder(checkout: str, relative: str):
    if relative not in DEPENDENCY_PATHS:
        raise _FolderError("blocked")
    if not os.path.isabs(checkout) or checkout != os.path.normpath(checkout):
        raise _FolderError("changed")
    _protected_location(checkout, relative)
    with ExitStack() as stack:
        # Open all components one at a time. An absolute open with O_NOFOLLOW
        # only protects the final component.
        current = stack.enter_context(_open_dir(os.sep))
        for part in checkout.split(os.sep)[1:]:
            current = stack.enter_context(_open_dir(part, parent=current))
        _check_location(current, checkout)
        checkout_fd = current
        root_mount = _mount_id(checkout_fd)
        scope = [os.fstat(checkout_fd)]
        *ancestors, name = relative.split("/")
        for part in ancestors:
            current = stack.enter_context(_open_dir(part, parent=current))
            if _mount_id(current) != root_mount:
                raise _FolderError("protected")
            scope.append(os.fstat(current))
        fd = stack.enter_context(_open_dir(name, parent=current))
        if _mount_id(fd) != root_mount:
            raise _FolderError("protected")
        folder = os.path.join(checkout, relative)
        _check_location(fd, folder)
        yield current, name, fd, root_mount, tuple((item.st_dev, item.st_ino) for item in scope)


def _metadata(fd: int, name: str, mount: bytes) -> bytes:
    previous = os.stat(name, dir_fd=fd, follow_symlinks=False)
    if not stat.S_ISREG(previous.st_mode) or previous.st_size > _MAX_PROJECT_METADATA:
        raise _FolderError("protected")
    descriptor = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
    with os.fdopen(descriptor, "rb") as source:
        if _state(os.fstat(descriptor)) != _state(previous):
            raise _FolderError("changed")
        if _mount_id(descriptor) != mount:
            raise _FolderError("protected")
        data = source.read(_MAX_PROJECT_METADATA + 1)
        if len(data) > _MAX_PROJECT_METADATA or _state(os.fstat(descriptor)) != _state(previous):
            raise _FolderError("changed")
    return data


def _project_metadata(parent: int, folder: int, relative: str, mount: bytes) -> bytes:
    try:
        if relative == ".venv":
            pyproject = _metadata(parent, "pyproject.toml", mount)
            lockfile = _metadata(parent, "uv.lock", mount)
            config = _metadata(folder, "pyvenv.cfg", mount)
            project = tomllib.loads(pyproject.decode())
            lock = tomllib.loads(lockfile.decode())
            if not _matching_uv_project(project, lock) or not any(
                line.partition("=")[0].strip() == "home" and line.partition("=")[2].strip()
                for line in config.decode().splitlines()
            ):
                raise _FolderError("blocked")
            documents = pyproject, lockfile, config
        else:
            package = _metadata(parent, "package.json", mount)
            try:
                lockfile = _metadata(parent, "npm-shrinkwrap.json", mount)
            except FileNotFoundError:
                lockfile = _metadata(parent, "package-lock.json", mount)
            manifest, lock = orjson.loads(package), orjson.loads(lockfile)
            if not isinstance(manifest, dict) or not isinstance(lock, dict) or type(lock.get("lockfileVersion")) is not int:
                raise _FolderError("blocked")
            if manifest.get("name") and lock.get("name") and manifest["name"] != lock["name"]:
                raise _FolderError("blocked")
            documents = package, lockfile
    except (FileNotFoundError, ValueError):
        raise _FolderError("blocked") from None
    return b"".join(hashlib.sha256(document).digest() for document in documents)


def _matching_uv_project(project: dict, lock: dict) -> bool:
    if type(lock.get("version")) is not int:
        return False
    package = project.get("project", {})
    if isinstance(package, dict) and isinstance(name := package.get("name"), str):
        packages = lock.get("package", [])
        normalized_name = re.sub(r"[-_.]+", "-", name).lower()
        return isinstance(packages, list) and any(
            isinstance(locked, dict) and locked.get("name") == normalized_name
            and isinstance(source := locked.get("source"), dict)
            and (source.get("editable") == "." or source.get("virtual") == ".")
            for locked in packages
        )
    # uv also supports dependency-group-only and virtual workspace roots.
    manifest = lock.get("manifest")
    return isinstance(manifest, dict) and bool(manifest.get("dependency-groups") or manifest.get("members"))


def _git_context(checkout: str, relative: str, deadline: float) -> bytes:
    def run(*args):
        return git._run_git(checkout, list(args), deadline=deadline, stage="dependencies")

    scope = os.fsencode(checkout) + b"\nrefs/heads/"
    branch = run("rev-parse", "--show-toplevel", "--symbolic-full-name", "HEAD")
    if not branch.startswith(scope) or not branch.endswith(b"\n"):
        raise _FolderError("changed")
    commit = run("rev-parse", "--verify", "HEAD")
    if run("ls-files", "--cached", "-z", "--", relative) or run("ls-tree", "-z", "HEAD", "--", relative):
        raise _FolderError("protected")
    try:
        run("check-ignore", "--no-index", "--", relative + "/")
    except git.WorktreeGitError as exc:
        if (exc.diagnostics or {}).get("inspection_error") == {"stage": "dependencies", "code": "git_failed"}:
            raise _FolderError("blocked") from None
        raise
    # uv's default ignore file can supply the directory rule from inside the
    # venv. Refuse any exception that makes a descendant visible to Git.
    if run("ls-files", "--others", "--exclude-standard", "-z", "--", relative):
        raise _FolderError("protected")
    return branch[len(scope):] + commit


def _known_local_name(name: str, *, directory: bool) -> bool:
    if name in _NESTED_REPOSITORY_MARKERS or name in _SERVICE_DIRECTORIES:
        return True
    if directory:
        return False
    return (os.fsencode(name) in git._DEV_DATA_FILES or name.endswith(_DATA_SUFFIXES)
            or name == ".env" or name.startswith(".env.") and name.rsplit(".", 1)[-1] not in
            {"example", "sample", "template", "defaults"})


def _budget(cancel: Event, deadline: float) -> None:
    if cancel.is_set() or monotonic() >= deadline:
        raise _FolderError("unknown")


def _scan_tree(
    fd: int, path: str, mount: bytes, cancel: Event, deadline: float, *,
    keep: bool, links_removed: _InodeChanges | None,
) -> tuple[int, int, _Node]:
    entries_left = _MAX_ENTRIES

    def walk(directory: int, current: str, depth: int) -> tuple[int, int, _Node]:
        nonlocal entries_left
        if depth >= _MAX_DEPTH:
            raise _FolderError("unknown")
        initial = os.fstat(directory)
        stamp = folder_entry_digest(current, initial)
        original_stamp = stamp
        children = {} if keep else None
        bare_markers = set()
        with os.scandir(directory) as entries:
            for entry in entries:
                _budget(cancel, deadline)
                entries_left -= 1
                if entries_left < 0:
                    raise _FolderError("unknown")
                info = entry.stat(follow_symlinks=False)
                name = entry.name
                nested = os.path.join(current, name)
                is_dir = stat.S_ISDIR(info.st_mode)
                if _known_local_name(name, directory=is_dir) or info.st_dev != initial.st_dev:
                    raise _FolderError("protected")
                if name in ("HEAD", "objects", "refs"):
                    bare_markers.add(name)
                if is_dir:
                    with _open_dir(name, parent=directory) as child:
                        if _mount_id(child) != mount:
                            raise _FolderError("protected")
                        if _state(os.fstat(child)) != _state(info):
                            raise _FolderError("changed")
                        child_stamp, original_child_stamp, node = walk(child, nested, depth + 1)
                elif stat.S_ISREG(info.st_mode) or stat.S_ISLNK(info.st_mode):
                    entry_state = _state(info)
                    node = _Node(entry_state, None)
                    child_stamp = original_child_stamp = _entry_digest(nested, entry_state)
                    if links_removed and (observed := links_removed.get(entry_state[:2])) and entry_state == observed[1]:
                        original_child_stamp = _entry_digest(nested, observed[0])
                else:
                    raise _FolderError("protected")
                stamp += child_stamp
                original_stamp += original_child_stamp
                if children is not None:
                    children[name] = node
        if len(bare_markers) == 3:
            raise _FolderError("protected")
        if _state(os.fstat(directory)) != _state(initial):
            raise _FolderError("changed")
        return stamp, original_stamp, _Node(_state(initial), children)

    return walk(fd, path, 0)


def _snapshot(
    checkout: str, relative: str, cancel: Event, *, keep: bool, links_removed: _InodeChanges | None = None,
) -> _Snapshot:
    deadline = monotonic() + _INSPECTION_TIME
    _budget(cancel, deadline)
    with _open_folder(checkout, relative) as (parent, _, folder, mount, directories):
        path = os.path.join(checkout, relative)
        context = _git_context(checkout, relative, deadline)
        metadata = _project_metadata(parent, folder, relative, mount)
        stamp, original_stamp, node = _scan_tree(folder, path, mount, cancel, deadline, keep=keep,
                                                 links_removed=links_removed)
        _check_location(folder, path)
    _budget(cancel, deadline)
    return _Snapshot(stamp, original_stamp, context + metadata, directories, node)


def _receipt(issued: str, snapshot: _Snapshot) -> str:
    data = repr((issued, snapshot.stamp, snapshot.directories)).encode() + snapshot.context
    return f"{issued}:{hmac.digest(_RECEIPT_KEY, data, 'sha256').hex()}"


def _receipt_matches(receipt: str, snapshot: _Snapshot) -> bool:
    if not (valid := _RECEIPT_FORMAT.fullmatch(receipt)):
        return False
    issued = valid[1]
    if not 0 <= int(monotonic()) - int(issued) <= _RECEIPT_AGE:
        return False
    return hmac.compare_digest(receipt, _receipt(issued, snapshot)) or (
        snapshot.original_stamp != snapshot.stamp
        and hmac.compare_digest(receipt, _receipt(issued, snapshot._replace(stamp=snapshot.original_stamp)))
    )


def _filesystem_reason(exc: OSError) -> str:
    return "changed" if exc.errno in (errno.ENOENT, errno.ENOTDIR, errno.ELOOP, errno.ESTALE) else "unknown"


def inspect_folder_snapshot(checkout: str, relative: str, cancel: Event) -> tuple[str | None, str | None, int | None]:
    """Inspect eligibility and expose the same stamp used to bind the receipt to a size scan."""
    try:
        snapshot = _snapshot(checkout, relative, cancel, keep=False)
    except _FolderError as exc:
        return None, exc.reason, None
    except OSError as exc:
        return None, _filesystem_reason(exc), None
    except git.WorktreeGitError:
        return None, "unknown", None
    return _receipt(str(int(monotonic())), snapshot), None, snapshot.stamp


def inspect_folder(checkout: str, relative: str, cancel: Event) -> tuple[str | None, str | None]:
    receipt, reason, _ = inspect_folder_snapshot(checkout, relative, cancel)
    return receipt, reason


def _delete_snapshot(checkout: str, relative: str, snapshot: _Snapshot, links_removed: _InodeChanges) -> str:
    """Unlink only inspected names, without following even a concurrently swapped link."""
    removed = False
    unlinked_inodes = {}
    deadline = monotonic() + _INSPECTION_TIME

    def remove(parent: int, name: str, directory: int, path: str, expected: _Node) -> None:
        nonlocal removed
        if _state(os.fstat(directory)) != expected.state:
            raise _FolderError("changed")
        for child, node in expected.children.items():
            if monotonic() >= deadline:
                raise _FolderError("unknown")
            _check_location(directory, path)
            observed = _state(os.stat(child, dir_fd=directory, follow_symlinks=False))
            inode = (node.state.device, node.state.inode)
            if observed != unlinked_inodes.get(inode, node.state):
                raise _FolderError("changed")
            if node.children is not None:
                with _open_dir(child, parent=directory) as nested:
                    if _mount_id(nested) != mount:
                        raise _FolderError("protected")
                    remove(directory, child, nested, os.path.join(path, child), node)
            elif observed.links > 1:
                # A second name for the same inode must match the change made
                # by the first unlink, including the kernel's new ctime.
                link = os.open(child, os.O_PATH | os.O_NOFOLLOW, dir_fd=directory)
                try:
                    if _state(os.fstat(link)) != observed:
                        raise _FolderError("changed")
                    os.unlink(child, dir_fd=directory)
                    removed = True
                    updated = _state(os.fstat(link))
                    if updated != observed._replace(links=observed.links - 1, changed=updated.changed):
                        raise _FolderError("changed")
                    unlinked_inodes[inode] = updated
                    previous = links_removed.get(inode)
                    if (previous is None and len(links_removed) < _MAX_BATCH_LINKS
                            or previous is not None and previous[1] == observed):
                        # A later folder may share a uv-cache inode with this
                        # one. Accept only the exact metadata change we made.
                        links_removed[inode] = (previous[0] if previous else observed, updated)
                finally:
                    os.close(link)
            else:
                os.unlink(child, dir_fd=directory)
                removed = True
                links_removed.pop(inode, None)
        _check_location(directory, path)
        current = _state(os.stat(name, dir_fd=parent, follow_symlinks=False))
        if current[:3] != expected.state[:3]:
            raise _FolderError("changed")
        os.rmdir(name, dir_fd=parent)
        removed = True

    try:
        with _open_folder(checkout, relative) as (parent, name, directory, mount, directories):
            if directories != snapshot.directories or _state(os.fstat(directory)) != snapshot.node.state:
                raise _FolderError("changed")
            context = _git_context(checkout, relative, deadline)
            if context + _project_metadata(parent, directory, relative, mount) != snapshot.context:
                raise _FolderError("changed")
            remove(parent, name, directory, os.path.join(checkout, relative), snapshot.node)
    except _FolderError as exc:
        if removed:
            return "partial"
        return "changed" if exc.reason == "changed" else "blocked"
    except OSError as exc:
        if removed:
            return "partial"
        return "changed" if _filesystem_reason(exc) == "changed" else "failed"
    except git.WorktreeGitError:
        return "blocked"
    return "cleared"


def _verify_checkout(repo: str, common_dir: str, item: dict):
    deadline = monotonic() + _INSPECTION_TIME
    inventory = git._registration_inventory(repo, deadline=deadline)
    target = next((wt for wt in inventory.worktrees if wt.path == item["path"]), None)
    if inventory.common_dir != common_dir or target is None or target.main or (
        target.branch != item["branch"] or target.commit != item["commit"]
    ):
        raise _FolderError("changed")
    target = git._inspect(target, inventory, check_files=True, deadline=deadline)
    if target.identity is not None and target.identity != item["identity"]:
        raise _FolderError("changed")
    if not target.identity or set(target.blockers) - FILE_ONLY_BLOCKERS:
        raise _FolderError("blocked")
    return inventory._replace(worktrees=(target,))


async def _recheck_activity(repo: str, common_dir: str, item: dict, relative: str) -> None:
    inventory = await asyncio.to_thread(_verify_checkout, repo, common_dir, item)
    db_rows = await sync_to_async(management._database_snapshot)(inventory)
    folder = os.path.join(item["path"], relative)
    if await Project.objects.filter(Q(directory=folder) | Q(directory__startswith=folder + os.sep)).aexists():
        raise _FolderError("protected")
    registry = get_agent_manager_registry()
    async with registry.work_dirs_cleanup_guard():
        agents = management._agents_snapshot(registry)
    terminals = await asyncio.to_thread(management._terminal_paths, terminal.raw_terminal_pids())
    rows = await asyncio.to_thread(management._build_rows, inventory, db_rows, agents, terminals)
    if set(rows[0]["blockers"]) - FILE_ONLY_BLOCKERS:
        raise _FolderError("blocked")


def _folder_result(checkout: str, relative: str, status: str) -> dict:
    return {"path": checkout, "folder": relative, "status": status}


async def _clear_folder(repo: str, common_dir: str, item: dict, folder: dict, links_removed: _InodeChanges) -> dict:
    checkout, relative = item["path"], folder["path"]
    try:
        snapshot = await asyncio.to_thread(_snapshot, checkout, relative, Event(), keep=True, links_removed=links_removed)
        if not _receipt_matches(folder["receipt"], snapshot):
            raise _FolderError("changed")
        # Refresh registration and this checkout's use after the slower scan.
        # The path reservation remains held through the last unlink.
        await _recheck_activity(repo, common_dir, item, relative)
        status = await asyncio.to_thread(_delete_snapshot, checkout, relative, snapshot, links_removed)
    except _FolderError as exc:
        status = "changed" if exc.reason == "changed" else "blocked"
    except OSError as exc:
        status = "changed" if _filesystem_reason(exc) == "changed" else "blocked"
    except (git.WorktreeGitError, DatabaseError):
        status = "blocked"
    return _folder_result(checkout, relative, status)


async def _clear_operation(data: dict) -> JsonResponse:
    try:
        _, inventory, rows = await management._inventory(data["project_id"])
    except git.WorktreeGitError as exc:
        return management._error(exc.code, 404 if exc.code == "project_not_found" else 409)
    except DatabaseError:
        return management._error("inventory_failed")
    identity_keys = "branch", "commit", "identity"
    by_path = {row["path"]: row for row in rows}
    results = []
    links_removed = {}
    for item in data["items"]:
        path = item["path"]
        row = by_path.get(path)
        status = None
        if inventory.common_dir != data["common_dir"] or row is None or any(
            row[key] != item[key] for key in identity_keys
        ):
            status = "changed"
        elif set(row["blockers"]) - FILE_ONLY_BLOCKERS:
            status = "blocked"
        else:
            reservation = try_reserve_removal(path, canonical=True)
            if reservation is None:
                status = "blocked"
            else:
                with reservation:
                    for folder in item["folders"]:
                        results.append(await _clear_folder(inventory.main_path, inventory.common_dir, item, folder,
                                                           links_removed))
        if status is not None:
            results.extend(_folder_result(path, folder["path"], status) for folder in item["folders"])
    return JsonResponse({"results": results})


def _strings(value, keys) -> bool:
    return isinstance(value, dict) and all(
        isinstance(field := value.get(key), str) and field and "\0" not in field for key in keys
    )


def _valid_request(data) -> bool:
    if not _strings(data, ("project_id", "common_dir")) or not os.path.isabs(data["common_dir"]):
        return False
    items = data.get("items")
    if not isinstance(items, list) or not 0 < len(items) <= _MAX_ITEMS:
        return False
    paths = set()
    for item in items:
        if not _strings(item, ("path", "branch", "commit", "identity")):
            return False
        path, folders = item["path"], item.get("folders")
        if (not os.path.isabs(path) or path != os.path.normpath(path) or path in paths
                or not isinstance(folders, list) or not 0 < len(folders) <= len(DEPENDENCY_PATHS)):
            return False
        paths.add(path)
        selected = set()
        for folder in folders:
            if (not _strings(folder, ("path", "receipt")) or folder["path"] not in DEPENDENCY_PATHS
                    or folder["path"] in selected or not _RECEIPT_FORMAT.fullmatch(folder["receipt"])):
                return False
            selected.add(folder["path"])
    return True


async def clear_view(request):
    if request.method != "POST":
        return HttpResponseNotAllowed(["POST"])
    try:
        data = orjson.loads(request.body)
    except (orjson.JSONDecodeError, RequestDataTooBig):
        return management._error("invalid_request", 400)
    if not _valid_request(data):
        return management._error("invalid_request", 400)
    # Like whole-worktree removal, the operation owns its reservation even
    # when the request disconnects while a threaded filesystem call is active.
    task = asyncio.create_task(_clear_operation(data))
    _OPERATIONS.add(task)
    task.add_done_callback(_OPERATIONS.discard)
    return await asyncio.shield(task)
