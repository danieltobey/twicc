"""Process-local path admission shared by worktree removal and TwiCC work.

Normal use can overlap other normal use. Removals conflict with overlapping
normal use and other removals. Normalize paths before the short bookkeeping
lock. A lease represents exclusion until the caller's work settles, with no
lock held while that work runs.
"""

import os
from collections import Counter
from pathlib import Path
from threading import Lock

type PathInput = str | os.PathLike[str]
type PathParts = tuple[str, ...]

_lock = Lock()
_admitted: Counter[PathParts] = Counter()
_working_directories: Counter[PathParts] = Counter()
_removals: Counter[PathParts] = Counter()

REMOVAL_IN_PROGRESS = "A worktree removal is in progress for this directory. Try again when it finishes."
REMOVAL_IN_PROGRESS_KEY = "backend.worktrees.removal_in_progress"


class PathAdmissionBlocked(Exception):
    """An overlapping worktree removal is already in progress."""


def _normalize(paths: tuple[PathInput, ...], canonical: bool) -> frozenset[PathParts]:
    normalized = set()
    for path in paths:
        absolute = os.path.abspath(path)
        normalized.add(Path(absolute).parts)
        if not canonical:
            # Resolve the original path: collapsing `..` before following a
            # symlink could point at a different checkout.
            normalized.add(Path(os.path.realpath(path)).parts)
    return frozenset(normalized)


def _contains(roots, paths) -> bool:
    return any(root == path[:len(root)] for root in roots for path in paths)


class PathLease:
    def __init__(self, counts: Counter[PathParts], paths: frozenset[PathParts]):
        self._counts = counts
        self._paths = paths

    def release(self) -> None:
        """Release the claim once, from any thread or lane."""
        with _lock:
            for path in self._paths:
                self._counts[path] -= 1
                if not self._counts[path]:
                    del self._counts[path]
            self._paths = frozenset()

    def __enter__(self) -> "PathLease":
        return self

    def __exit__(self, *_exc) -> None:
        self.release()


def try_admit_paths(*paths: PathInput, canonical: bool = False, subtree: bool = True) -> PathLease | None:
    """Claim all paths atomically, or return None while removal overlaps.

    Pass canonical=True for paths that were already resolved, so callers on
    the event loop avoid filesystem I/O at the point of admission.
    Pass subtree=False for a process working directory. A shell in $HOME
    does not occupy every checkout beneath it. Removal must separately probe
    live processes for cwd changes after launch.
    """
    keys = _normalize(paths, canonical)
    with _lock:
        if _contains(_removals, keys) or (subtree and _contains(keys, _removals)):
            return None
        counts = _admitted if subtree else _working_directories
        counts.update(keys)
        return PathLease(counts, keys)


def admit_paths(*paths: PathInput, canonical: bool = False) -> PathLease:
    lease = try_admit_paths(*paths, canonical=canonical)
    if lease is None:
        raise PathAdmissionBlocked(REMOVAL_IN_PROGRESS)
    return lease


def try_reserve_removal(path: PathInput, *, canonical: bool = False) -> PathLease | None:
    """Reserve a path against overlapping removals and work, or return None."""
    keys = _normalize((path,), canonical)
    with _lock:
        if (_contains(keys, _admitted) or _contains(_admitted, keys)
                or _contains(keys, _working_directories)
                or _contains(keys, _removals) or _contains(_removals, keys)):
            return None
        _removals.update(keys)
        return PathLease(_removals, keys)
