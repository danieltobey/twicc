"""Git inventory and disk safety checks for deliberate worktree removal."""

import hashlib
import os
import re
import stat
import subprocess
import sys
from collections import Counter
from time import monotonic
from typing import NamedTuple

from twicc.git import read_only_git_env

_MOUNT_ESCAPE = re.compile(rb"\\([0-7]{3})")
_READ_TIMEOUT = 10
_INVENTORY_BUDGET = 12
_REMOVE_TIMEOUT = 60
_REPOSITORY_ENV = (
    "GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_PREFIX",
    "GIT_NAMESPACE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    "GIT_CONFIG", "GIT_CONFIG_PARAMETERS", "GIT_CONFIG_COUNT",
)
_OPERATION_MARKERS = (
    "MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "REBASE_HEAD", "SQUASH_MSG",
    "rebase-apply", "rebase-merge", "sequencer", "BISECT_START",
    "index.lock", "HEAD.lock", "AUTO_MERGE", "MERGE_AUTOSTASH",
)
_SAMPLE_CATEGORIES = ("local_dev_data", "unknown", "generated")
_CHANGE_BLOCKERS = {"tracked": "tracked_changes", "untracked": "untracked_files", "ignored": "ignored_files"}
_TRACKED_STATUS_FIELDS = {b"1 ": 8, b"u ": 10}
_SAMPLES_PER_GROUP = 3
_SAMPLE_PATH_LIMIT = 320
_GENERATED_DIRS = frozenset({
    b"node_modules", b".venv", b"venv", b"__pycache__", b".cache", b".pytest_cache",
    b".mypy_cache", b".ruff_cache", b".vite", b".next", b".nuxt", b".svelte-kit",
    b".turbo", b".gradle", b".tox", b".nox", b"dist", b"build", b"_build", b"target", b"coverage",
})
_DEV_DATA_DIRS = frozenset({
    b".devctl", b".twicc", b".claude", b".codex", b".worktrees-env", b"artifacts", b"scratch",
    b"db", b"logs", b"search-index", b"backups", b"project-icons", b"provider-homes",
    b"drop-requests", b"mcp-configs",
})
_DEV_DATA_FILES = frozenset({
    b"settings.json", b"workspaces.json", b"layouts.json", b"homes.json", b"auth.json",
    b"terminal-config.json", b"message-snippets.json", b"tts.json", b"seen-tips.json", b"seen-help.json",
    b"providers-status.json", b"api-tokens.json", b"telemetry.json", b"secret-key", b"twicc.heartbeat",
    b"twicc.lock", b"twicc.info.json", b"local_settings.py",
})


class GitWorktree(NamedTuple):
    path: str
    canonical_path: str
    branch: str | None
    commit: str | None
    main: bool
    detached: bool
    locked: bool
    locked_reason: str
    prunable: bool
    prunable_reason: str
    blockers: tuple[str, ...]
    identity: str | None = None
    diagnostics: dict | None = None
    ignored_receipt: str | None = None
    override_receipt: str | None = None


class GitWorktreeInventory(NamedTuple):
    common_dir: str
    main_path: str
    worktrees: tuple[GitWorktree, ...]


class WorktreeGitError(Exception):
    def __init__(
        self, code: str, detail: str = "", blockers: tuple[str, ...] = (), *, diagnostics: dict | None = None,
    ):
        super().__init__(detail or code)
        self.code = code
        self.detail = detail
        self.blockers = blockers
        self.diagnostics = diagnostics


def _diagnostics(*, changes=(), has_more_changes=False, markers=(), failure=None) -> dict | None:
    if not (changes or has_more_changes or markers or failure):
        return None
    return {
        "changes": list(changes),
        "has_more_changes": has_more_changes,
        "operation_markers": list(markers),
        "inspection_error": {"stage": failure[0], "code": failure[1]} if failure else None,
    }


def _run_git(
    directory: str, args: list[str], *, remove: bool = False, deadline: float | None = None,
    stage: str = "registration",
) -> bytes:
    env = read_only_git_env()
    for key in _REPOSITORY_ENV:
        env.pop(key, None)
    env["GIT_NO_LAZY_FETCH"] = "1"
    if remove:
        env.pop("GIT_OPTIONAL_LOCKS", None)
    else:
        env["LC_ALL"] = "C"
    error = "remove_failed" if remove else "inventory_failed"
    timeout = _REMOVE_TIMEOUT if remove else _READ_TIMEOUT
    if deadline is not None:
        timeout = min(timeout, deadline - monotonic())
        if timeout <= 0:
            raise WorktreeGitError(error, diagnostics=_diagnostics(failure=(stage, "budget_exhausted")))
    try:
        result = subprocess.run(
            [
                "git", "-C", directory,
                "-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false", "-c", "core.hooksPath=/dev/null",
                *args,
            ],
            capture_output=True, env=env, timeout=timeout,
        )
    except subprocess.TimeoutExpired as exc:
        raise WorktreeGitError(
            "remove_timeout" if remove else error,
            diagnostics=None if remove else _diagnostics(failure=(stage, "timeout")),
        ) from exc
    except OSError as exc:
        reason = "permission_denied" if isinstance(exc, PermissionError) else "filesystem_error"
        raise WorktreeGitError(
            error, str(exc), diagnostics=None if remove else _diagnostics(failure=(stage, reason)),
        ) from exc
    # A successful status can still warn that it could not inspect a path.
    if result.returncode != 0 or not remove and result.stderr.strip():
        detail = result.stderr[:2048].decode(errors="replace").strip()
        reason = "git_failed" if result.returncode else "git_warning"
        if any(line.endswith(("Permission denied", "Operation not permitted")) for line in detail.splitlines()):
            reason = "permission_denied"
        raise WorktreeGitError(
            error, detail, diagnostics=None if remove else _diagnostics(failure=(stage, reason)),
        )
    return result.stdout


def _porcelain_records(output: bytes) -> list[dict[bytes, bytes]]:
    if not output.endswith(b"\0\0"):
        raise WorktreeGitError("inventory_failed")
    records = []
    for record in output[:-2].split(b"\0\0"):
        fields = {}
        for line in record.split(b"\0"):
            key, _, value = line.partition(b" ")
            if not key or key in fields:
                raise WorktreeGitError("inventory_failed")
            fields[key] = value
        if not record.startswith(b"worktree ") or not os.path.isabs(os.fsdecode(fields[b"worktree"])):
            raise WorktreeGitError("inventory_failed")
        records.append(fields)
    return records


def _registration_inventory(repo_root: str, *, deadline: float | None = None) -> GitWorktreeInventory:
    if not os.path.isabs(repo_root) or "\0" in repo_root:
        raise WorktreeGitError("invalid_path")
    directory = os.fsdecode(_run_git(
        repo_root, ["rev-parse", "--path-format=absolute", "--git-common-dir"], deadline=deadline,
    ).removesuffix(b"\n"))
    if not os.path.isabs(directory):
        raise WorktreeGitError("inventory_failed")
    common_dir = os.path.realpath(directory)
    records = _porcelain_records(_run_git(repo_root, ["worktree", "list", "--porcelain", "-z"], deadline=deadline))
    paths = [os.fsdecode(record[b"worktree"]) for record in records]
    canonical = [os.path.realpath(path) for path in paths]
    multiplicity = Counter(canonical)
    rows = []
    for index, (record, path, resolved) in enumerate(zip(records, paths, canonical)):
        main = index == 0
        detached = b"detached" in record
        locked = b"locked" in record
        prunable = b"prunable" in record
        branch_ref = record.get(b"branch", b"")
        branch = os.fsdecode(branch_ref[len(b"refs/heads/"):]) if branch_ref.startswith(b"refs/heads/") else None
        commit = record.get(b"HEAD", b"").decode("ascii", errors="replace") or None
        blockers = []
        if main or b"bare" in record:
            blockers.append("main")
        elif detached or not branch:
            blockers.append("detached")
        if locked:
            blockers.append("locked")
        if prunable:
            blockers.append("missing")
        if path != resolved or multiplicity[resolved] != 1:
            blockers.append("ambiguous_path")
        if commit is None and not main:
            blockers.append("unknown_safety")
        rows.append(GitWorktree(
            path, resolved, branch, commit, main, detached, locked,
            os.fsdecode(record.get(b"locked", b"")), prunable, os.fsdecode(record.get(b"prunable", b"")),
            tuple(blockers),
        ))
    return GitWorktreeInventory(common_dir, canonical[0], tuple(rows))


def _existing_path(path: str) -> bool:
    try:
        os.lstat(path)
    except FileNotFoundError:
        return False
    return True


def _registered_git_dir(row: GitWorktree, common_dir: str, *, deadline: float | None = None) -> str | None:
    # Check the primary working directory and shared repository together. Match
    # the known suffix rather than splitting on LF because paths may contain LF.
    result = _run_git(
        row.path, ["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir", "--show-toplevel"],
        deadline=deadline,
    )
    suffix = b"\n" + os.fsencode(common_dir) + b"\n" + os.fsencode(row.path) + b"\n"
    if not result.endswith(suffix):
        return None
    git_dir = os.fsdecode(result[:-len(suffix)])
    if os.path.dirname(git_dir) != os.path.join(common_dir, "worktrees") or os.path.realpath(git_dir) != git_dir:
        return None
    return git_dir


def _identity(row: GitWorktree, inventory: GitWorktreeInventory, git_dir: str) -> str | None:
    identifiers = []
    for path in (row.path, git_dir, inventory.common_dir, inventory.main_path):
        info = os.lstat(path)
        if not stat.S_ISDIR(info.st_mode) or os.path.realpath(path) != path or not info.st_ino:
            return None
        identifiers.append(f"{info.st_dev}:{info.st_ino}")
    return hashlib.sha256("|".join(identifiers).encode()).hexdigest()


def _operation_markers(git_dir: str) -> tuple[str, ...]:
    try:
        return tuple(name for name in _OPERATION_MARKERS if _existing_path(os.path.join(git_dir, name)))
    except OSError as exc:
        reason = "permission_denied" if isinstance(exc, PermissionError) else "filesystem_error"
        raise WorktreeGitError("inventory_failed", diagnostics=_diagnostics(failure=("operation", reason))) from exc


def _sample_category(parts: list[bytes]) -> str:
    name = parts[-1]
    if (
        parts[0] in _DEV_DATA_DIRS or name in _DEV_DATA_FILES
        or name == b".env" or name.startswith(b".env.") and name.rsplit(b".", 1)[-1] not in (
            b"example", b"sample", b"template", b"defaults",
        )
        or name.endswith((
            b".db", b".sqlite", b".sqlite3", b".sqlite-wal", b".sqlite-shm",
            b".sqlite3-wal", b".sqlite3-shm", b".log", b"-settings-presets.json",
        ))
    ):
        return "local_dev_data"
    if any(part in _GENERATED_DIRS or part.endswith(b".egg-info") for part in parts) or name.endswith(
        (b".pyc", b".pyo"),
    ):
        return "generated"
    return "unknown"


def _finished_rebase(row: GitWorktree, git_dir: str, deadline: float | None) -> bytes | None:
    """Recognize the residual pseudo-ref left by a completed conflict resolution."""
    if not row.branch or not row.commit:
        return None
    marker = os.path.join(git_dir, "REBASE_HEAD")
    info = os.lstat(marker)
    try:
        log = os.lstat(os.path.join(git_dir, "logs", "HEAD"))
    except FileNotFoundError:
        return None
    if (not stat.S_ISREG(info.st_mode) or not stat.S_ISREG(log.st_mode)
            or info.st_ctime_ns >= log.st_mtime_ns):
        return None
    old = _run_git(row.path, ["rev-parse", "--verify", "REBASE_HEAD^{commit}"], deadline=deadline).strip()
    original = _run_git(row.path, ["rev-parse", "--verify", "ORIG_HEAD^{commit}"], deadline=deadline).strip()
    latest = _run_git(row.path, ["reflog", "show", "-1", "--format=%H %gs", "HEAD"], deadline=deadline)
    expected = os.fsencode(f"{row.commit} rebase (finish): returning to refs/heads/{row.branch}\n")
    return old if old and old == original and latest == expected else None


def _status_blockers(row: GitWorktree, git_dir: str, status: bytes, *, finished=False) -> tuple[tuple[str, ...], dict | None]:
    blockers = set()
    samples = {}
    has_more = False
    failure = None if status.endswith(b"\0") else ("status", "invalid_output")
    branch = commit = None
    for record in status.split(b"\0"):
        if record.startswith(b"# branch.oid "):
            commit = os.fsdecode(record[len(b"# branch.oid "):])
        elif record.startswith(b"# branch.head "):
            branch = os.fsdecode(record[len(b"# branch.head "):])
        elif not record or record.startswith(b"# "):
            continue
        else:
            prefix = record[:2]
            if prefix in (b"? ", b"! "):
                kind = "untracked" if prefix == b"? " else "ignored"
                path = record[2:]
            else:
                kind = "tracked"
                # Porcelain v2 has ordinary and unmerged tracked records. The
                # probe disables renames so there is no second NUL-delimited path.
                field_count = _TRACKED_STATUS_FIELDS.get(prefix)
                fields = record.split(b" ", field_count) if field_count else ()
                path = fields[-1] if field_count and len(fields) == field_count + 1 else b""
            blockers.add(_CHANGE_BLOCKERS[kind])
            parts = path.rstrip(b"/").split(b"/")
            if any(part in (b"", b".", b"..") for part in parts):
                failure = ("status", "invalid_output")
                continue
            category = _sample_category(parts)
            group = samples.setdefault((category, kind), [])
            if len(group) == _SAMPLES_PER_GROUP or len(path) > _SAMPLE_PATH_LIMIT:
                has_more = True
                continue
            display_path = path.decode(sys.getfilesystemencoding(), errors="backslashreplace")
            if len(display_path) > _SAMPLE_PATH_LIMIT:
                has_more = True
                continue
            group.append({"kind": kind, "path": display_path, "category": category})
    if commit is None or branch is None:
        failure = ("status", "invalid_output")
    elif not failure and (branch != ("(detached)" if row.detached else row.branch) or commit != row.commit):
        failure = ("status", "checkout_changed")
    if failure:
        blockers.add("unknown_safety")
    markers = _operation_markers(git_dir)
    if finished and markers == ("REBASE_HEAD",):
        blockers.add("stale_rebase")
    elif markers or finished:
        blockers.add("operation_in_progress")
    changes = [
        sample for category in _SAMPLE_CATEGORIES for kind in _CHANGE_BLOCKERS
        for sample in samples.get((category, kind), ())
    ]
    return tuple(sorted(blockers)), _diagnostics(
        changes=changes, has_more_changes=has_more, markers=markers, failure=failure,
    )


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


def _file_blockers(
    row: GitWorktree, git_dir: str, identity: str, *, deadline: float | None = None,
) -> tuple[tuple[str, ...], dict | None, str | None]:
    markers = _operation_markers(git_dir)
    finished = _finished_rebase(row, git_dir, deadline) if markers == ("REBASE_HEAD",) else None
    if markers and not finished:
        return (*row.blockers, "operation_in_progress"), _diagnostics(markers=markers), None
    if row.blockers and row.blockers != ("detached",):
        return row.blockers, None, None
    if row.detached:
        retained = _run_git(row.path, [
            "for-each-ref", "--count=1", f"--contains={row.commit}", "--format=%(refname)", "refs/heads/",
        ], deadline=deadline)
        if not retained.startswith(b"refs/heads/"):
            return (*row.blockers, "unknown_safety"), None, None

    # Ordinary status can hide changes behind assume-unchanged or skip-worktree.
    # Git also requires force for submodules, even if their contents are clean.
    index = _run_git(row.path, ["ls-files", "--stage", "-v", "-z"], deadline=deadline, stage="index")
    blockers = set()
    for entry in index.split(b"\0"):
        if entry and not entry.partition(b"\t")[0].endswith(b" 0"):
            blockers.add("unknown_safety")
        if entry[2:9] == b"160000 ":
            blockers.add("submodules")
        if entry[:1].islower() or entry.startswith(b"S "):
            blockers.add("unknown_safety")
    if blockers:
        failure = ("index", "index_flags") if "unknown_safety" in blockers else None
        return tuple(sorted(blockers)), _diagnostics(failure=failure), None

    # Status may run a configured clean/process filter while rehashing a file.
    # Include conditional and per-worktree Git config before trusting the probe.
    keys = _run_git(
        row.path, ["config", "--includes", "--null", "--name-only", "--list"], deadline=deadline, stage="config",
    )
    if any(key.startswith(b"filter.") and key.endswith((b".clean", b".process")) for key in keys.split(b"\0")):
        return ("unknown_safety",), _diagnostics(failure=("config", "configured_filter")), None

    # Keep status last: it verifies branch, HEAD and local files in one probe
    # immediately before a removal, including ignored files Git would discard.
    status = _run_git(row.path, [
        "status", "--porcelain=v2", "--branch", "-z", "--untracked-files=normal", "--ignored=matching",
        "--ignore-submodules=none", "--no-renames",
    ], deadline=deadline, stage="status")
    blockers, diagnostics = _status_blockers(row, git_dir, status, finished=bool(finished))
    blockers = (*row.blockers, *blockers)
    # Bind the decision to every Git-reported path, including names omitted
    # from the preview. Git can group a whole ignored directory into one record.
    receipt = None
    if blockers == ("ignored_files",):
        receipt = hashlib.sha256(identity.encode() + os.fsencode(row.path) + b"\0" + status).hexdigest()
    elif blockers and set(blockers) <= {"tracked_changes", "untracked_files", "ignored_files", "detached", "stale_rebase"}:
        # Porcelain reports identical status codes for consecutive edits. Bind
        # tracked and untracked entries to their metadata as well as the index.
        digest = hashlib.sha256(identity.encode() + os.fsencode(row.path) + b"\0" + status)
        digest.update(index)
        digest.update(finished or b"")
        for record in status.split(b"\0"):
            if not record.startswith((b"1 ", b"? ")):
                continue
            path = record.split(b" ", 8)[-1] if record.startswith(b"1 ") else record[2:]
            if deadline is not None and monotonic() >= deadline:
                raise WorktreeGitError("inventory_failed")
            try:
                info = os.lstat(os.path.join(os.fsencode(row.path), path.rstrip(b"/")))
            except FileNotFoundError:
                digest.update(b"missing")
            else:
                digest.update(repr((info.st_dev, info.st_ino, info.st_mode, info.st_size,
                                    info.st_mtime_ns, info.st_ctime_ns)).encode())
        receipt = digest.hexdigest()
    return blockers, diagnostics, receipt


def _inspect(
    row: GitWorktree, inventory: GitWorktreeInventory, *, check_files: bool, deadline: float | None = None,
) -> GitWorktree:
    if deadline is not None and monotonic() >= deadline:
        return row._replace(
            blockers=row.blockers or ("unknown_safety",),
            diagnostics=_diagnostics(failure=("registration", "budget_exhausted")),
        )
    try:
        mode = os.lstat(row.path).st_mode
        if not stat.S_ISDIR(mode):
            return row._replace(blockers=tuple(dict.fromkeys((*row.blockers, "ambiguous_path"))))
        if set(row.blockers).difference(("locked", "detached")):
            return row
        git_dir = _registered_git_dir(row, inventory.common_dir, deadline=deadline)
        identity = _identity(row, inventory, git_dir) if git_dir else None
        if identity is None:
            return row._replace(
                blockers=("ambiguous_path",), diagnostics=_diagnostics(failure=("registration", "checkout_changed")),
            )
        blockers, diagnostics, receipt = row.blockers, None, None
        if check_files:
            try:
                blockers, diagnostics, receipt = _file_blockers(row, git_dir, identity, deadline=deadline)
                if receipt:
                    # A single ignored directory can conceal another registered
                    # checkout or a bind mount that Git would recursively remove.
                    mounts = mount_points()
                    prefix = row.path + os.sep
                    if (mounts is None or row.path in mounts or any(path.startswith(prefix) for path in mounts)
                            or any(other.canonical_path.startswith(prefix) for other in inventory.worktrees)):
                        blockers = (*blockers, "unknown_safety")
                        receipt = None
            except WorktreeGitError as exc:
                blockers = tuple(dict.fromkeys((*row.blockers, "unknown_safety")))
                diagnostics = exc.diagnostics
        if _identity(row, inventory, git_dir) != identity:
            return row._replace(
                blockers=("ambiguous_path",), diagnostics=_diagnostics(failure=("filesystem", "checkout_changed")),
            )
        ignored_only = blockers == ("ignored_files",)
        return row._replace(blockers=blockers, diagnostics=diagnostics, identity=identity,
                            ignored_receipt=receipt if ignored_only else None,
                            override_receipt=None if ignored_only else receipt)
    except (FileNotFoundError, NotADirectoryError):
        return row._replace(blockers=tuple(dict.fromkeys((*row.blockers, "missing"))))
    except OSError as exc:
        reason = "permission_denied" if isinstance(exc, PermissionError) else "filesystem_error"
        return row._replace(
            blockers=tuple(dict.fromkeys((*row.blockers, "unknown_safety"))),
            diagnostics=_diagnostics(failure=("filesystem", reason)),
        )
    except WorktreeGitError as exc:
        return row._replace(
            blockers=tuple(dict.fromkeys((*row.blockers, "unknown_safety"))), diagnostics=exc.diagnostics,
        )


def list_git_worktrees(repo_root: str, *, check_files: bool = True, only_path: str | None = None) -> GitWorktreeInventory:
    """Inspect all registrations or one selected checkout against the full registration list."""
    deadline = monotonic() + _INVENTORY_BUDGET
    inventory = _registration_inventory(repo_root, deadline=deadline)
    return inventory._replace(worktrees=tuple(
        _inspect(row, inventory, check_files=check_files, deadline=deadline)
        for row in inventory.worktrees if only_path is None or row.path == only_path
    ))


def remove_git_worktree(
    repo_root: str, *, path: str, branch: str | None, commit: str, common_dir: str, identity: str,
    ignored_receipt: str | None = None, override_receipt: str | None = None,
) -> GitWorktree:
    """Recheck and remove one checkout. Caller holds the runtime admission reservation."""
    if not isinstance(path, str) or not os.path.isabs(path) or "\0" in path or path != os.path.realpath(path):
        raise WorktreeGitError("invalid_path")

    inventory = _registration_inventory(repo_root)
    if inventory.common_dir != common_dir:
        raise WorktreeGitError("worktree_changed")
    row = next((candidate for candidate in inventory.worktrees if candidate.path == path), None)
    if row is None or row.branch != branch or row.commit != commit:
        raise WorktreeGitError("worktree_changed")
    verified = _inspect(row, inventory, check_files=True)
    if verified.identity is not None and verified.identity != identity:
        raise WorktreeGitError("worktree_changed")
    if ignored_receipt is not None and ignored_receipt != verified.ignored_receipt:
        raise WorktreeGitError("worktree_changed")
    allowed = ("ignored_files",) if ignored_receipt is not None else ()
    force = False
    if override_receipt is not None:
        if ignored_receipt is not None or override_receipt != verified.override_receipt:
            raise WorktreeGitError("worktree_changed")
        allowed = verified.blockers
        force = bool({"tracked_changes", "untracked_files"}.intersection(allowed))
    if verified.blockers != allowed or verified.identity is None:
        raise WorktreeGitError(
            "blocked", blockers=verified.blockers or ("unknown_safety",), diagnostics=verified.diagnostics,
        )
    # Never retry or escalate on failure. In particular two force flags
    # would bypass a lock acquired since inspection.
    args = ["worktree", "remove"]
    if force:
        args.append("--force")
    _run_git(inventory.main_path, [*args, "--", path], remove=True)
    return verified
