import os
import subprocess
from pathlib import Path

import orjson
import pytest

from twicc.core.services import worktree_git


def _git(path, *args):
    return subprocess.run(
        ["git", "-C", path, *args], capture_output=True, text=True, check=True, timeout=10,
    ).stdout.strip()


@pytest.fixture
def repo(tmp_path):
    root = tmp_path / "main checkout"
    root.mkdir()
    _git(root, "init", "-b", "main")
    _git(root, "config", "user.name", "Test")
    _git(root, "config", "user.email", "test@example.com")
    (root / "tracked").write_text("original")
    (root / ".gitignore").write_text("ignored\n")
    _git(root, "add", ".")
    _git(root, "commit", "-m", "initial")
    path = tmp_path / 'child checkout "quoted"'
    _git(root, "worktree", "add", "-b", "feature", str(path))
    return root, path


def _inventory(root):
    return worktree_git.list_git_worktrees(str(root))


def _remove(root, row, common_dir):
    return worktree_git.remove_git_worktree(
        str(root), path=row.path, branch=row.branch, commit=row.commit, common_dir=common_dir, identity=row.identity,
    )


def test_exact_quoted_path_removal_keeps_branch_and_primary_checkout(repo):
    root, path = repo
    inventory = _inventory(root)
    main, child = inventory.worktrees
    assert inventory.main_path == str(root)
    assert main.blockers == ("main",)
    assert child.path == str(path)
    assert child.blockers == ()
    assert _remove(path, child, inventory.common_dir) == child
    assert not path.exists()
    assert (root / "tracked").read_text() == "original"
    assert _git(root, "rev-parse", "refs/heads/feature") == child.commit
    assert _inventory(root).worktrees == (main,)


@pytest.mark.parametrize("filename,blocker", [
    ("tracked", "tracked_changes"),
    ("untracked", "untracked_files"),
    ("ignored", "ignored_files"),
])
def test_checks_local_files_again_after_inventory(repo, filename, blocker):
    root, path = repo
    inventory = _inventory(root)
    child = inventory.worktrees[1]
    (path / filename).write_text("private local changes")
    assert blocker in _inventory(root).worktrees[1].blockers
    with pytest.raises(worktree_git.WorktreeGitError) as error:
        _remove(root, child, inventory.common_dir)
    assert error.value.code == "blocked"
    assert blocker in error.value.blockers
    assert (path / filename).read_text() == "private local changes"


def test_samples_relative_change_paths_and_reserves_space_for_dev_data(repo):
    root, path = repo
    inventory = _inventory(root)
    clean = inventory.worktrees[1]
    excludes = Path(inventory.common_dir) / "info" / "exclude"
    excludes.write_text("node_modules/\n*.pyc\n.env\n/db/\nodd-ignored\n")
    (path / "a" / "node_modules").mkdir(parents=True)
    (path / "a" / "node_modules" / "dependency").write_text("installed")
    generated_only = _inventory(root).worktrees[1]
    assert generated_only.diagnostics["changes"] == [
        {"kind": "ignored", "path": "a/node_modules/", "category": "generated"},
    ]
    with pytest.raises(worktree_git.WorktreeGitError) as error:
        _remove(root, clean, inventory.common_dir)
    assert (error.value.code, error.value.blockers) == ("blocked", ("ignored_files",))

    for i in range(12):
        (path / f"cache-{i:02d}.pyc").touch()
    (path / ".env").write_text("PRIVATE_CONTENT")
    (path / "db").mkdir()
    (path / "db" / "data.sqlite").touch()
    (path / "odd-ignored").touch()
    (path / "tracked").write_text("modified")
    unusual = 'tracked addition\tÉ\nwith "quotes"'
    (path / unusual).touch()
    _git(path, "add", "--", unusual)
    (path / "untracked").touch()
    (path / os.fsdecode(b"untracked-\xff")).touch()

    child = _inventory(root).worktrees[1]
    assert child.blockers == ("ignored_files", "tracked_changes", "untracked_files")
    assert child.identity == clean.identity
    report = child.diagnostics
    assert report["has_more_changes"] is True
    assert report["inspection_error"] is None
    assert report["operation_markers"] == []
    samples = report["changes"]
    assert [(sample["path"], sample["kind"]) for sample in samples if sample["category"] == "local_dev_data"] == [
        (".env", "ignored"), ("db/", "ignored"),
    ]
    unknown = {(sample["path"], sample["kind"]) for sample in samples if sample["category"] == "unknown"}
    assert unknown == {
        ("tracked", "tracked"), (unusual, "tracked"), ("odd-ignored", "ignored"),
        ("untracked", "untracked"), (r"untracked-\xff", "untracked"),
    }
    assert len([sample for sample in samples if sample["category"] == "generated"]) == 3
    assert samples[0]["category"] == "local_dev_data"
    assert b"PRIVATE_CONTENT" not in orjson.dumps(report)
    assert os.fsencode(path) not in orjson.dumps(report)


@pytest.mark.parametrize("flag", ["--assume-unchanged", "--skip-worktree"])
def test_git_index_flags_block_when_status_hides_local_changes(repo, flag):
    root, path = repo
    _git(path, "update-index", flag, "tracked")
    (path / "tracked").write_text("unreported")
    assert _git(path, "status", "--porcelain", "--ignored") == ""
    row = _inventory(root).worktrees[1]
    assert row.blockers == ("unknown_safety",)
    assert row.diagnostics["inspection_error"] == {"stage": "index", "code": "index_flags"}


def test_blocks_locked_detached_and_operation_in_progress(repo):
    root, path = repo
    identity = _inventory(root).worktrees[1].identity
    _git(root, "worktree", "lock", "--reason", "review pending", str(path))
    locked = _inventory(root).worktrees[1]
    assert locked.locked_reason == "review pending"
    assert locked.blockers == ("locked",)
    assert locked.identity == identity
    assert worktree_git.list_git_worktrees(str(root), check_files=False).worktrees[1].identity == identity
    _git(root, "worktree", "unlock", str(path))
    marker = _git(path, "rev-parse", "--path-format=absolute", "--git-path", "MERGE_HEAD")
    operation = Path(marker)
    operation.write_text(locked.commit)
    merging = _inventory(root).worktrees[1]
    assert merging.blockers == ("operation_in_progress",)
    assert merging.diagnostics["operation_markers"] == ["MERGE_HEAD"]
    operation.unlink()
    _git(path, "switch", "--detach")
    assert _inventory(root).worktrees[1].blockers == ("detached",)
    operation.with_name("REBASE_HEAD").write_text(locked.commit)
    operation.with_name("rebase-merge").mkdir()
    rebasing = _inventory(root).worktrees[1]
    assert rebasing.blockers == ("detached", "operation_in_progress")
    assert rebasing.diagnostics["operation_markers"] == ["REBASE_HEAD", "rebase-merge"]
    assert rebasing.diagnostics["inspection_error"] is None
    assert rebasing.identity == identity


@pytest.mark.parametrize(("scope", "driver"), [("--local", "clean"), ("--worktree", "process")])
def test_configured_filters_are_blocked_before_git_can_run_them(repo, scope, driver, monkeypatch):
    root, path = repo
    inventory = _inventory(root)
    child = inventory.worktrees[1]
    (Path(inventory.common_dir) / "info" / "attributes").write_text("tracked filter=guard\n")
    _git(root, "config", "extensions.worktreeConfig", "true")
    _git(path, "config", scope, f"filter.guard.{driver}", "cat >filter-probe; cat filter-probe")
    (path / "tracked").write_text("modified")
    unrelated_config = root.parent / "unrelated-config"
    unrelated_config.touch()
    monkeypatch.setenv("GIT_CONFIG", str(unrelated_config))

    row = _inventory(root).worktrees[1]
    assert row.blockers == ("unknown_safety",)
    assert row.diagnostics["inspection_error"] == {"stage": "config", "code": "configured_filter"}
    with pytest.raises(worktree_git.WorktreeGitError) as error:
        _remove(root, child, inventory.common_dir)
    assert (error.value.code, error.value.blockers) == ("blocked", ("unknown_safety",))
    assert not (path / "filter-probe").exists()
    assert (path / "tracked").read_text() == "modified"


def test_checks_branch_commit_and_exact_path_at_confirmation(repo):
    root, path = repo
    inventory = _inventory(root)
    child = inventory.worktrees[1]
    alias = root.parent / "alias"
    alias.symlink_to(path, target_is_directory=True)
    with pytest.raises(worktree_git.WorktreeGitError, match="invalid_path"):
        _remove(root, child._replace(path=str(alias)), inventory.common_dir)
    _git(path, "commit", "--allow-empty", "-m", "new commit")
    with pytest.raises(worktree_git.WorktreeGitError, match="worktree_changed"):
        _remove(root, child, inventory.common_dir)
    assert path.is_dir()


def test_missing_registration_and_failed_inventory_are_distinct(repo):
    root, path = repo
    path.rename(root.parent / "moved unexpectedly")
    assert "missing" in _inventory(root).worktrees[1].blockers
    _git(root, "worktree", "remove", str(path))
    assert len(_inventory(root).worktrees) == 1
    with pytest.raises(worktree_git.WorktreeGitError) as error:
        _inventory(root.parent)
    assert error.value.code == "inventory_failed"


def test_nul_inventory_preserves_tabs_newlines_and_unicode(repo):
    root, path = repo
    new_path = path.with_name("child\tÉ\ncheckout")
    _git(root, "worktree", "move", str(path), str(new_path))
    inventory = _inventory(root)
    child = inventory.worktrees[1]
    assert child.path == str(new_path)
    assert child.blockers == ()
    _remove(root, child, inventory.common_dir)
    assert not new_path.exists()


def test_replacement_checkout_with_same_path_branch_and_commit_needs_new_preview(repo):
    root, path = repo
    inventory = _inventory(root)
    previous = inventory.worktrees[1]
    path.rename(root.parent / "original checkout")
    _git(root, "worktree", "remove", str(path))
    _git(root, "worktree", "add", str(path), previous.branch)
    current = _inventory(root).worktrees[1]
    assert (current.path, current.branch, current.commit) == (previous.path, previous.branch, previous.commit)
    assert current.identity != previous.identity
    with pytest.raises(worktree_git.WorktreeGitError, match="worktree_changed"):
        _remove(root, previous, inventory.common_dir)
    assert path.is_dir()


def test_symlinked_replacement_repository_cannot_use_old_preview(repo):
    root, path = repo
    inventory = _inventory(root)
    moved_root = root.with_name("moved original")
    root.rename(moved_root)
    root.symlink_to(moved_root, target_is_directory=True)
    with pytest.raises(worktree_git.WorktreeGitError, match="worktree_changed"):
        _remove(root, inventory.worktrees[1], inventory.common_dir)
    assert path.is_dir()


def test_checks_stop_once_the_inventory_time_budget_is_spent(repo, monkeypatch):
    root, _ = repo
    run = subprocess.run
    clock = 0
    inspection_commands = []

    def run_with_clock(args, **options):
        nonlocal clock
        result = run(args, **options)
        if "--show-toplevel" in args:
            clock = 20
        inspection_commands.append(args)
        return result

    monkeypatch.setattr(worktree_git, "monotonic", lambda: clock)
    monkeypatch.setattr(worktree_git.subprocess, "run", run_with_clock)
    child = _inventory(root).worktrees[1]
    assert child.blockers == ("unknown_safety",)
    assert child.diagnostics["inspection_error"] == {"stage": "index", "code": "budget_exhausted"}
    assert not any("status" in args or "ls-files" in args for args in inspection_commands)


def test_submodule_blocks_clean_checkout(repo):
    root, path = repo
    head = _git(path, "rev-parse", "HEAD")
    _git(path, "update-index", "--add", "--cacheinfo", f"160000,{head},submodule")
    _git(path, "commit", "-m", "record a submodule")
    assert _inventory(root).worktrees[1].blockers == ("submodules",)


def test_read_warning_fails_closed_even_on_success(repo, monkeypatch):
    root, _ = repo
    inventory = _inventory(root)
    run = subprocess.run

    def warn_in_status(args, **options):
        result = run(args, **options)
        if "status" in args:
            result.stderr = b"warning: could not open directory 'private/': Permission denied\n"
        return result

    monkeypatch.setattr(worktree_git.subprocess, "run", warn_in_status)
    row = _inventory(root).worktrees[1]
    assert row.blockers == ("unknown_safety",)
    assert row.diagnostics["inspection_error"] == {"stage": "status", "code": "permission_denied"}
    assert row.identity == inventory.worktrees[1].identity
    with pytest.raises(worktree_git.WorktreeGitError, match="blocked"):
        _remove(root, inventory.worktrees[1], inventory.common_dir)


@pytest.mark.parametrize("reason", ["timeout", "git_failed", "git_warning", "invalid_output"])
def test_reports_status_probe_failure_without_exposing_git_output(repo, monkeypatch, reason):
    root, _ = repo
    preview = _inventory(root)
    run = subprocess.run
    failures = {
        "timeout": subprocess.TimeoutExpired([], 10),
        "git_failed": subprocess.CompletedProcess([], 1, b"", b"private error detail"),
        "git_warning": subprocess.CompletedProcess([], 0, b"", b"private warning detail"),
        "invalid_output": subprocess.CompletedProcess([], 0, b"private unsupported output", b""),
    }

    def failed_status(args, **options):
        if "status" not in args:
            return run(args, **options)
        failure = failures[reason]
        if isinstance(failure, Exception):
            raise failure
        return failure

    monkeypatch.setattr(worktree_git.subprocess, "run", failed_status)
    child = _inventory(root).worktrees[1]
    assert "unknown_safety" in child.blockers
    assert child.identity == preview.worktrees[1].identity
    assert child.diagnostics == {
        "changes": [], "has_more_changes": False, "operation_markers": [],
        "inspection_error": {"stage": "status", "code": reason},
    }
    with pytest.raises(worktree_git.WorktreeGitError, match="blocked") as error:
        _remove(root, preview.worktrees[1], preview.common_dir)
    assert error.value.diagnostics == child.diagnostics


def test_final_status_catches_ignored_file_created_during_registration_check(repo, monkeypatch):
    root, path = repo
    inventory = _inventory(root)
    registration = worktree_git._registered_git_dir

    def checked_registration(*args, **kwargs):
        result = registration(*args, **kwargs)
        (path / "ignored").write_text("new data")
        return result

    monkeypatch.setattr(worktree_git, "_registered_git_dir", checked_registration)
    with pytest.raises(worktree_git.WorktreeGitError, match="blocked") as error:
        _remove(root, inventory.worktrees[1], inventory.common_dir)
    assert error.value.blockers == ("ignored_files",)
    assert (path / "ignored").read_text() == "new data"


@pytest.mark.parametrize("failure,code", [
    (subprocess.CompletedProcess([], 1, b"", b"Git rejected the operation"), "remove_failed"),
    (subprocess.TimeoutExpired([], 60), "remove_timeout"),
])
def test_failed_removal_leaves_the_checkout_available_for_refresh(repo, monkeypatch, failure, code):
    root, path = repo
    inventory = _inventory(root)
    run = subprocess.run

    def fail_remove(args, **options):
        if "remove" in args:
            assert args[-4:] == ["worktree", "remove", "--", str(path)]
            if isinstance(failure, Exception):
                raise failure
            return failure
        return run(args, **options)

    monkeypatch.setattr(worktree_git.subprocess, "run", fail_remove)
    with pytest.raises(worktree_git.WorktreeGitError, match="Git rejected|remove_timeout") as error:
        _remove(root, inventory.worktrees[1], inventory.common_dir)
    assert error.value.code == code
    assert _inventory(root) == inventory
