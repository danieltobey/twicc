"""Independent F51 API/runtime tests. No service or provider processes."""

from __future__ import annotations

import asyncio
from datetime import timedelta
import os
import subprocess
from threading import Event
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
import pytest_asyncio
from asgiref.sync import sync_to_async
from django.test import AsyncClient
from django.utils import timezone

def git(path, *args):
    env = {key: value for key, value in os.environ.items() if not key.startswith('GIT_')}
    env.update({'GIT_CONFIG_NOSYSTEM': '1', 'GIT_CONFIG_GLOBAL': os.devnull, 'GIT_CONFIG_SYSTEM': os.devnull})
    return subprocess.run(['git', '-C', str(path), *args], env=env, check=True, text=True,
                          capture_output=True, timeout=8)


def new_repo(path):
    path.mkdir()
    git(path, 'init', '--initial-branch=main')
    git(path, 'config', 'user.name', 'Worktree Fixture')
    git(path, 'config', 'user.email', 'worktree@example.invalid')
    (path / '.gitignore').write_text('*.local\n')
    (path / 'keep.txt').write_text('tracked checkout content\n')
    git(path, 'add', '.')
    git(path, 'commit', '--no-gpg-sign', '-m', 'Fixture root')
    return path


def worktree(repo, branch, name=None):
    path = repo.parent / (name or branch)
    git(repo, 'worktree', 'add', '-b', branch, '--', str(path))
    return path

pytestmark = [pytest.mark.asyncio, pytest.mark.django_db(transaction=True)]
INVENTORY_URL = "/api/worktrees/"
REMOVE_URL = "/api/worktrees/remove/"


@pytest_asyncio.fixture
async def environment(tmp_path, monkeypatch):
    from twicc import terminal
    from twicc.agent import registry
    from twicc.core.models import Project, Session, SessionItem
    from twicc.core.services import worktree_management
    from twicc.paths import path_to_project_id
    from twicc.providers import db_writer

    monkeypatch.setattr(db_writer, "_db_write_lock", asyncio.Lock())
    monkeypatch.setattr(db_writer, "_db_writer_stop_event", asyncio.Event())
    manager_registry = registry.AgentManagerRegistry()
    monkeypatch.setattr(registry, "_registry", manager_registry)
    real_tmux_pids = worktree_management._tmux_pids
    monkeypatch.setattr(worktree_management, "_tmux_pids", lambda: ((), False))
    monkeypatch.setattr(terminal, "raw_terminal_pids", lambda: (), raising=False)

    repo = await sync_to_async(new_repo)(tmp_path / 'Root "fixture"')
    target = await sync_to_async(worktree)(repo, "topic", 'Linked "checkout" with spaces')
    external = await sync_to_async(worktree)(repo, "external")
    root = await Project.objects.acreate(id=path_to_project_id(str(repo)), directory=str(repo), git_root=str(repo), name="Fixture root")
    linked = await Project.objects.acreate(id=path_to_project_id(str(target)), directory=str(target), git_root=str(target),
                                            worktree_of=root, name="Archived linked checkout", archived=True)
    visible = await Session.objects.acreate(id="visible-fixture-chat", project=linked, provider="claude_code",
                                            file_path="fixture/visible.jsonl", last_line=1, title="Visible fixture")
    hidden = await Session.objects.acreate(id="hidden-fixture-chat", project=linked, provider="claude_code",
                                           file_path="fixture/hidden.jsonl", hidden=True, title="Hidden content marker")
    await SessionItem.objects.acreate(session=visible, line_num=1, content='{"fixture":"retained"}', kind="user_message")
    return SimpleNamespace(repo=repo, target=target, external=external, root=root, linked=linked,
                           visible=visible, hidden=hidden, registry=manager_registry, service=worktree_management,
                           terminal=terminal, first=AsyncClient(), other=AsyncClient(), real_tmux_pids=real_tmux_pids)


async def snapshot(client, project_id):
    return await client.get(INVENTORY_URL, {"project_id": project_id})


def find(response, path):
    assert response.status_code == 200, response.content
    rows = response.json()["worktrees"]
    matching = [row for row in rows if row["path"] == str(path)]
    assert len(matching) == 1, rows
    return matching[0]


def selected(response, project, path):
    row = find(response, path)
    return {"project_id": project.pk, "common_dir": response.json()["common_dir"],
            **{key: row[key] for key in ("path", "branch", "commit", "identity")}}


async def confirm(client, request):
    return await client.post(REMOVE_URL, data=request, content_type="application/json")


async def test_inventory_from_linked_archive_private_activity_and_schedule(environment, monkeypatch):
    from twicc.agent.states import AgentState
    from twicc.core.enums import Provider
    from twicc.core.models import SessionCron

    e = environment
    result = await snapshot(e.first, e.linked.pk)
    row = find(result, e.target)
    assert row["removable"] and row["visible_chat_count"] == 1 and row["activity_count"] == 0
    assert row["project_id"] == e.linked.pk
    assert row["created_at"] is None and row["created_by"] is None
    external = find(result, e.external)
    assert external["project_id"] is None and external["removable"]
    assert result.json()["common_dir"] == str(e.repo / ".git")
    assert result.json()["main_path"] == str(e.repo)
    assert result.json()["review_project_id"] == e.root.id
    assert row["visible_sessions"] == [{"id": e.visible.id, "title": e.visible.title, "project_id": e.linked.pk}]
    assert external["visible_sessions"] == []

    manager = e.registry.get(Provider.CLAUDE_CODE)
    hidden_agent = SimpleNamespace(session_id=e.hidden.pk, state=AgentState.ASSISTANT_TURN,
                                   cwd=str(e.target), _work_dirs=())
    monkeypatch.setitem(manager._agents, e.hidden.pk, hidden_agent)
    result = await snapshot(e.other, e.root.pk)
    row = find(result, e.target)
    assert "active_agents" in row["blockers"] and not row["removable"]
    assert row["visible_chat_count"] == 1 and row["activity_count"] == 0
    assert e.hidden.pk.encode() not in result.content
    assert e.hidden.title.encode() not in result.content
    assert find(result, e.external)["removable"]
    denied = await confirm(e.first, selected(result, e.root, e.target))
    assert denied.status_code == 409 and e.target.is_dir()

    # Cwd and granted work directories can cross a session's registered project.
    hidden_agent.cwd = str(e.repo)
    assert "active_agents" not in find(await snapshot(e.first, e.root.pk), e.target)["blockers"]
    hidden_agent._work_dirs = (str(e.target / "nested"),)
    assert "active_agents" in find(await snapshot(e.first, e.root.pk), e.target)["blockers"]
    monkeypatch.delitem(manager._agents, e.hidden.pk)
    now = timezone.now()
    await SessionCron.objects.acreate(provider="claude_code", cron_id="fixture-cron", session_id=e.hidden.pk,
                                      cron_expr="* * * * *", recurring=False, prompt="fixture only", created_at=now,
                                      next_fire=now + timedelta(hours=1))
    result = await snapshot(e.first, e.root.pk)
    row = find(result, e.target)
    assert "scheduled_work" in row["blockers"] and not row["removable"]
    assert e.hidden.pk.encode() not in result.content
    await SessionCron.objects.all().adelete()
    assert find(await snapshot(e.first, e.root.pk), e.target)["removable"]

    e.hidden.auto_resume = {'phase': 'scheduled'}
    await e.hidden.asave(update_fields=['auto_resume'])
    assert 'scheduled_work' in find(await snapshot(e.first, e.root.pk), e.target)['blockers']
    e.hidden.auto_resume = None
    await e.hidden.asave(update_fields=['auto_resume'])

    # A cron can restart at its recorded cwd even when its project differs.
    from twicc.core.models import Session
    other = await Session.objects.acreate(id='cross-project-cron', project=e.root, provider='claude_code',
                                          file_path='fixture/cross.jsonl', cwd=str(e.target), hidden=True,
                                          auto_resume={'phase': 'scheduled'})
    assert 'scheduled_work' in find(await snapshot(e.first, e.root.pk), e.target)['blockers']
    await other.adelete()

    monkeypatch.setattr(e.service, "_tmux_pids", lambda: ((), True))
    row = find(await snapshot(e.first, e.root.pk), e.target)
    assert not row["removable"]
    assert "unknown_safety" in row["blockers"]

    class TerminalProcess:
        def __init__(self, pid):
            self.pid = pid

        def cwd(self):
            return str(e.repo if self.pid == 101 else e.target / "nested")

        def children(self, recursive=False):
            return [TerminalProcess(102)] if self.pid == 101 else []

    monkeypatch.setattr(e.service.psutil, "Process", TerminalProcess)
    monkeypatch.setattr(e.service, "_tmux_pids", lambda: ((101,), False))
    result = await snapshot(e.first, e.root.pk)
    assert "active_terminals" in find(result, e.target)["blockers"]
    assert find(result, e.external)["removable"]
    monkeypatch.setattr(e.service, "_tmux_pids", lambda: ((), False))
    monkeypatch.setattr(e.terminal, "raw_terminal_pids", lambda: (102,))
    assert "active_terminals" in find(await snapshot(e.first, e.root.pk), e.target)["blockers"]
    monkeypatch.setattr(e.terminal, "raw_terminal_pids", lambda: ())
    hidden_agent.cwd = str(e.repo)
    hidden_agent._work_dirs = ()
    hidden_agent.get_pid = lambda: 101
    monkeypatch.setitem(manager._agents, e.hidden.pk, hidden_agent)
    assert 'active_agents' in find(await snapshot(e.first, e.root.pk), e.target)['blockers']
    monkeypatch.delitem(manager._agents, e.hidden.pk)
    monkeypatch.setattr(e.service, "get_data_dir", lambda: e.target / "known-data")
    assert "service_data" in find(await snapshot(e.first, e.root.pk), e.target)["blockers"]


async def test_inventory_archived_and_latest_visible_chat_only(environment, monkeypatch):
    from twicc.core.models import Session

    e = environment
    visible_time = timezone.now() - timedelta(days=2)
    latest_message = visible_time - timedelta(hours=2)
    e.visible.last_updated_at = visible_time
    e.visible.latest_message_at = latest_message
    await e.visible.asave(update_fields=['last_updated_at', 'latest_message_at'])
    e.hidden.last_updated_at = timezone.now()
    e.hidden.latest_message_at = e.hidden.last_updated_at
    await e.hidden.asave(update_fields=['last_updated_at', 'latest_message_at'])
    await Session.objects.acreate(id='fixture-subagent', project=e.linked, provider='codex',
                                  file_path='fixture/subagent.jsonl', type='subagent', last_updated_at=timezone.now())
    response = await snapshot(e.first, e.root.pk)
    row = find(response, e.target)
    assert row['archived'] is True
    assert row['last_visible_chat_activity_at'] == visible_time.isoformat()
    assert row['last_visible_message_at'] == latest_message.isoformat()
    assert row['runtime_diagnostics'] == []
    assert row['visible_sessions'] == [{'id': e.visible.id, 'title': e.visible.title, 'project_id': e.linked.pk}]
    external = find(response, e.external)
    assert external['last_visible_message_at'] is None
    assert external['archived'] is None and external['last_visible_chat_activity_at'] is None
    assert e.hidden.pk.encode() not in response.content
    assert e.hidden.last_updated_at.isoformat().encode() not in response.content

    monkeypatch.setattr(e.service, '_tmux_pids', lambda: ((), True))
    row = find(await snapshot(e.first, e.root.pk), e.target)
    assert 'unknown_safety' in row['blockers']
    assert row['runtime_diagnostics'] == ['terminal_inventory_unavailable']


async def test_duplicate_project_registrations_for_one_checkout_are_ambiguous(environment):
    from twicc.core.models import Project

    e = environment
    await Project.objects.acreate(id='duplicate-project-fixture', directory=str(e.target), name='Other registration')
    row = find(await snapshot(e.first, e.root.pk), e.target)
    assert row['project_id'] is None and row['archived'] is None
    assert 'ambiguous_path' in row['blockers'] and 'ambiguous_project' in row['runtime_diagnostics']
    assert not row['removable']


async def test_runtime_diagnostics_distinguish_agent_and_removed_marker(environment):
    from twicc.agent.states import AgentState
    from twicc.core.enums import Provider
    from twicc.core.models import RemovedWorktreeRoot

    e = environment

    def unavailable_pid():
        raise OSError('fixture unavailable')

    agent = SimpleNamespace(session_id=e.hidden.pk, state=AgentState.ASSISTANT_TURN,
                            cwd=str(e.repo), _work_dirs=(), get_pid=unavailable_pid)
    manager = e.registry.get(Provider.CLAUDE_CODE)
    manager._agents[e.hidden.pk] = agent
    await RemovedWorktreeRoot.objects.acreate(path=str(e.target), removed_at=timezone.now())
    response = await snapshot(e.first, e.root.pk)
    row = find(response, e.target)
    assert set(row['runtime_diagnostics']) == {'agent_process_unavailable', 'removed_checkout_marker'}
    assert row['blockers'].count('unknown_safety') == 1
    assert e.hidden.pk.encode() not in response.content


async def test_tmux_timeout_is_diagnosed_separately(environment, monkeypatch, tmp_path):
    e = environment
    socket_dir = tmp_path / f'tmux-{os.getuid()}'
    socket_dir.mkdir()
    (socket_dir / e.service.TMUX_SOCKET_NAME).touch()
    monkeypatch.setenv('TMUX_TMPDIR', str(tmp_path))
    monkeypatch.setattr(e.service, '_tmux_pids', e.real_tmux_pids)
    monkeypatch.setattr(e.service, 'get_tmux_path', lambda: '/fixture/tmux')

    def timeout(*args, **kwargs):
        raise subprocess.TimeoutExpired('tmux', 5)

    monkeypatch.setattr(e.service.subprocess, 'run', timeout)
    assert e.service._terminal_paths(()) == ([], True, ['terminal_inventory_timeout'])


async def test_inventory_exposes_bounded_relative_git_diagnostics(environment):
    e = environment
    (e.target / 'keep.txt').write_text('modified fixture')
    (e.target / 'untracked.txt').write_text('untracked fixture')
    (e.target / 'scratch.local').write_text('ignored fixture')
    response = await snapshot(e.first, e.root.pk)
    row = find(response, e.target)
    assert set(row['blockers']) >= {'tracked_changes', 'untracked_files', 'ignored_files'}
    changes = row['diagnostics']['changes']
    assert {change['kind'] for change in changes} == {'tracked', 'untracked', 'ignored'}
    assert {change['path'] for change in changes} == {'keep.txt', 'untracked.txt', 'scratch.local'}
    assert all(not os.path.isabs(change['path']) for change in changes)
    assert row['diagnostics']['inspection_error'] is None


async def test_inventory_explains_git_filter_inspection_refusal(environment):
    e = environment
    await sync_to_async(git)(e.repo, 'config', 'filter.fixture.clean', 'cat')
    row = find(await snapshot(e.first, e.root.pk), e.target)
    assert 'unknown_safety' in row['blockers'] and not row['removable']
    assert row['diagnostics']['inspection_error'] == {'stage': 'config', 'code': 'configured_filter'}


async def test_confirm_file_and_branch_changes_remove_preserve_and_refresh(environment):
    from twicc.core.models import SessionItem

    e = environment
    preview = await snapshot(e.first, e.root.pk)
    request = selected(preview, e.root, e.target)
    wrong_branch = await confirm(e.other, request | {"branch": "wrong"})
    assert wrong_branch.status_code == 409 and wrong_branch.json()["code"] == "worktree_changed"
    late = e.target / "ignored.local"
    late.write_text("fixture ignored bytes")
    refused = await confirm(e.other, request)
    assert refused.status_code == 409
    assert "ignored_files" in find(await snapshot(e.first, e.root.pk), e.target)["blockers"]
    assert late.read_text() == "fixture ignored bytes"
    late.unlink()
    response = await confirm(e.first, request)
    assert response.status_code == 200, response.content
    assert str(e.target) not in [row["path"] for row in response.json()["worktrees"]]
    assert str(e.external) in [row["path"] for row in response.json()["worktrees"]]
    assert not e.target.exists() and e.repo.is_dir() and e.external.is_dir()
    ref = await sync_to_async(git)(e.repo, "rev-parse", "refs/heads/topic")
    assert ref.stdout.strip() == request["commit"]
    await e.linked.arefresh_from_db()
    assert e.linked.archived and e.linked.worktree_removed_at is not None
    assert (await SessionItem.objects.aget(session=e.visible, line_num=1)).content == '{"fixture":"retained"}'
    stale = await confirm(e.other, request)
    assert stale.status_code == 409


async def test_removal_and_new_activity_cannot_overlap_even_on_disconnect(environment, monkeypatch):
    from twicc.providers.claude_code.agent.manager import ClaudeCodeAgentManager
    from twicc.providers.helpers import AgentSettings
    from twicc.worktree_admission import try_admit_paths

    e = environment
    request = selected(await snapshot(e.first, e.root.pk), e.root, e.target)
    original = e.service.remove_git_worktree
    entered, finish, complete = Event(), Event(), Event()

    def blocked_in_git(*args, **kwargs):
        entered.set()
        try:
            assert finish.wait(timeout=8)
            return original(*args, **kwargs)
        finally:
            complete.set()

    monkeypatch.setattr(e.service, "remove_git_worktree", blocked_in_git)
    first = asyncio.create_task(confirm(e.first, request))
    try:
        assert await asyncio.to_thread(entered.wait, 4)
        other = await asyncio.wait_for(confirm(e.other, request), timeout=4)
        assert other.status_code == 409 and e.target.exists()
        manager = ClaudeCodeAgentManager()
        mocked_launch = AsyncMock()
        monkeypatch.setattr(manager, "_start_agent_with_admission", mocked_launch)
        with pytest.raises(Exception, match="(?i)worktree.*removal|worktree.*being removed"):
            await asyncio.wait_for(manager._start_agent(e.visible.pk, e.linked.pk, str(e.target), "resume fixture",
                                                        True, settings=AgentSettings()), timeout=3)
        mocked_launch.assert_not_awaited()

        # When the first browser disconnects, its removal thread is still inside
        # the fake delay. Safety requires the path admission lease to stay active.
        first.cancel()
        await asyncio.sleep(0.05)
        assert not complete.is_set()
        lease = try_admit_paths(e.target)
        if lease:
            lease.release()
        assert lease is None, "Cancellation released checkout while Git was still running"
    finally:
        finish.set()
        await asyncio.gather(first, return_exceptions=True)
        if entered.is_set():
            assert await asyncio.to_thread(complete.wait, 4)
    for _ in range(30):
        if (await type(e.linked).objects.aget(pk=e.linked.pk)).worktree_removed_at is not None:
            break
        await asyncio.sleep(0.02)
    else:
        pytest.fail("Durable removal finished without marking retained history")
    assert not e.target.exists()


async def test_timeout_of_intact_checkout_and_inventory_failures(environment, monkeypatch):
    e = environment
    request = selected(await snapshot(e.first, e.root.pk), e.root, e.target)

    def times_out(*args, **kwargs):
        raise e.service.WorktreeGitError("remove_timeout")

    monkeypatch.setattr(e.service, "remove_git_worktree", times_out)
    response = await confirm(e.first, request)
    assert response.status_code == 409 and response.json()["code"] == "remove_timeout"
    assert e.target.exists()
    await e.linked.arefresh_from_db()
    assert e.linked.worktree_removed_at is None
    result = await snapshot(e.first, e.root.pk)
    assert find(result, e.target)["removable"]

    other_root = await sync_to_async(new_repo)(e.repo.parent / "no linked checkouts")
    other = await type(e.root).objects.acreate(id="no-worktrees", directory=str(other_root), git_root=str(other_root))
    empty = await snapshot(e.first, other.pk)
    assert empty.status_code == 200 and empty.json()["worktrees"] == []
    other.git_root = str(e.repo.parent / "not a repository")
    await other.asave(update_fields=["git_root"])
    failed = await snapshot(e.first, other.pk)
    assert failed.status_code == 409 and failed.json()["code"] == "inventory_failed"

    bad = await confirm(e.first, request | {"path": str(e.target) + "\x00bad"})
    assert bad.status_code in {400, 409}, bad.content
    assert e.target.is_dir()


async def test_removing_the_selected_linked_checkout_refreshes_using_main_root(environment):
    e = environment
    linked = await snapshot(e.first, e.linked.pk)
    request = selected(linked, e.linked, e.target)
    response = await confirm(e.first, request)
    assert not e.target.exists()
    assert response.status_code == 200, response.content
    assert find(response, e.external)["removable"]


async def test_success_with_failed_refresh_reports_removal_without_fake_empty_inventory(environment, monkeypatch):
    e = environment
    request = selected(await snapshot(e.first, e.root.pk), e.root, e.target)
    original = e.service.list_git_worktrees
    calls = 0

    def fail_refresh(*args, **kwargs):
        nonlocal calls
        calls += 1
        if calls > 1:
            raise e.service.WorktreeGitError('inventory_failed')
        return original(*args, **kwargs)

    monkeypatch.setattr(e.service, 'list_git_worktrees', fail_refresh)
    response = await confirm(e.first, request)
    assert response.status_code == 200
    assert response.json() == {'removed': True, 'inventory_error': True}
    assert not e.target.exists()
    await e.linked.arefresh_from_db()
    assert e.linked.worktree_removed_at is not None


@pytest.mark.parametrize("failure_code", ["remove_timeout", "remove_failed"])
async def test_error_after_git_unregistered_checkout_refreshes_and_marks(environment, monkeypatch, failure_code):
    e = environment
    request = selected(await snapshot(e.first, e.linked.pk), e.linked, e.target)
    original = e.service.remove_git_worktree

    def remove_then_error(*args, **kwargs):
        original(*args, **kwargs)
        raise e.service.WorktreeGitError(failure_code, "fixture uncertain result after successful Git action")

    monkeypatch.setattr(e.service, "remove_git_worktree", remove_then_error)
    response = await confirm(e.first, request)
    assert response.status_code == 409 and response.json()["code"] == failure_code
    assert not e.target.exists()
    assert str(e.target) not in [row["path"] for row in response.json()["inventory"]["worktrees"]]
    assert str(e.external) in [row["path"] for row in response.json()["inventory"]["worktrees"]]
    await e.linked.arefresh_from_db()
    assert e.linked.worktree_removed_at is not None


async def test_checkout_locked_after_confirmation_is_blocked_without_marking_it_removed(environment, monkeypatch):
    e = environment
    request = selected(await snapshot(e.first, e.root.pk), e.root, e.target)
    original = e.service.remove_git_worktree

    def lock_then_remove(*args, **kwargs):
        git(e.repo, "worktree", "lock", "--reason", "fixture still in use", "--", str(e.target))
        return original(*args, **kwargs)

    monkeypatch.setattr(e.service, "remove_git_worktree", lock_then_remove)
    response = await confirm(e.first, request)
    assert response.status_code == 409 and response.json()["code"] in {"blocked", "worktree_changed"}
    assert e.target.is_dir()
    await e.linked.arefresh_from_db()
    assert e.linked.worktree_removed_at is None, "A worktree locked just before removal was falsely marked removed"


async def test_git_rejected_lock_after_status_leaves_history_available(environment, monkeypatch):
    from twicc.core.services import worktree_git

    e = environment
    request = selected(await snapshot(e.first, e.root.pk), e.root, e.target)
    original = worktree_git._run_git

    def lock_before_git_remove(directory, args, **kwargs):
        if kwargs.get('remove'):
            git(e.repo, 'worktree', 'lock', '--reason', 'fixture race', '--', str(e.target))
        return original(directory, args, **kwargs)

    monkeypatch.setattr(worktree_git, '_run_git', lock_before_git_remove)
    response = await confirm(e.first, request)
    assert response.status_code == 409 and response.json()['code'] == 'remove_failed'
    assert e.target.is_dir()
    await e.linked.arefresh_from_db()
    assert e.linked.worktree_removed_at is None


async def test_invalid_and_mismatched_remove_targets_leave_checkouts_intact(environment):
    e = environment
    request = selected(await snapshot(e.first, e.root.pk), e.root, e.target)
    for patch in (
        {"path": "relative-checkout"},
        {"identity": ""},
        {"path": str(e.target) + "\x00trailing"},
        {"common_dir": str(e.repo / "different-git")},
        {"path": str(e.repo)},
        {"commit": "0" * len(request["commit"])},
        {"path": str(e.external)},
    ):
        response = await confirm(e.other, request | patch)
        assert response.status_code in {400, 409}, response.content
        assert e.target.is_dir() and e.external.is_dir() and e.repo.is_dir()
    await e.linked.arefresh_from_db()
    assert e.linked.worktree_removed_at is None


async def test_visible_chat_uses_its_own_project_when_cwd_points_into_an_external_worktree(environment):
    e = environment
    e.visible.cwd = str(e.external)
    await e.visible.asave(update_fields=['cwd'])
    row = find(await snapshot(e.first, e.root.pk), e.external)
    assert row['project_id'] is None
    assert row['visible_sessions'] == [{'id': e.visible.id, 'title': e.visible.title, 'project_id': e.linked.pk}]


async def test_batch_items_recheck_only_confirmed_checkout_and_keep_local_changes(environment, monkeypatch):
    from twicc.core.services import worktree_git

    e = environment
    preview = await snapshot(e.first, e.root.pk)
    requests = [selected(preview, e.root, path) | {'batch_item': True} for path in (e.external, e.target)]
    local = e.external / 'ignored.local'
    local.write_text('created after preview')
    inspected = []
    inspect = worktree_git._inspect

    def record(row, *args, **kwargs):
        inspected.append(row.path)
        return inspect(row, *args, **kwargs)

    monkeypatch.setattr(worktree_git, '_inspect', record)
    refused = await confirm(e.first, requests[0])
    assert refused.status_code == 409 and refused.json()['code'] == 'blocked'
    assert set(inspected) == {str(e.external)}
    inspected.clear()
    # A new hidden job must be detected even on the single-checkout path.
    from twicc.agent.states import AgentState
    from twicc.core.enums import Provider

    manager = e.registry.get(Provider.CLAUDE_CODE)
    hidden = SimpleNamespace(session_id=e.hidden.pk, state=AgentState.ASSISTANT_TURN,
                             cwd=str(e.target), _work_dirs=())
    monkeypatch.setitem(manager._agents, e.hidden.pk, hidden)
    denied = await confirm(e.first, requests[1])
    assert denied.status_code == 409 and denied.json()['code'] == 'blocked'
    assert e.target.exists() and e.hidden.pk.encode() not in denied.content
    monkeypatch.delitem(manager._agents, e.hidden.pk)
    removed = await confirm(e.first, requests[1])
    assert removed.json() == {'removed': True}
    assert set(inspected) == {str(e.target)}
    assert not e.target.exists() and local.read_text() == 'created after preview'
    assert (await sync_to_async(git)(e.repo, 'rev-parse', 'refs/heads/topic')).stdout.strip() == requests[1]['commit']
    await e.visible.arefresh_from_db()
    assert e.visible.title == 'Visible fixture'
    assert (await confirm(e.first, requests[1])).status_code == 409


async def ignored_preview(e):
    (e.target / "ignored.local").write_text("disposable")
    preview = await snapshot(e.first, e.root.pk)
    row = find(preview, e.target)
    assert row["blockers"] == ["ignored_files"] and not row["removable"]
    assert row["ignored_receipt"]
    return selected(preview, e.root, e.target) | {"batch_item": True, "ignored_receipt": row["ignored_receipt"]}


async def test_ignored_removal_needs_exact_opt_in_and_retains_branch_and_chat(environment):
    e = environment
    request = await ignored_preview(e)
    ordinary = {k: v for k, v in request.items() if k != "ignored_receipt"}
    assert (await confirm(e.first, ordinary)).status_code == 409
    for value in [None, True, "", []]:
        assert (await confirm(e.first, ordinary | {"ignored_receipt": value})).status_code == 400
    assert (await confirm(e.first, ordinary | {"ignored_receipt": "0" * 64})).status_code == 409
    assert (e.target / "ignored.local").is_file()
    result = await confirm(e.first, request)
    assert result.json() == {"removed": True}
    assert not e.target.exists() and e.external.is_dir()
    assert git(e.repo, "rev-parse", "refs/heads/topic").stdout.strip() == request["commit"]
    await e.visible.arefresh_from_db()
    await e.linked.arefresh_from_db()
    assert e.visible.project_id == e.linked.pk and e.linked.worktree_removed_at


@pytest.mark.parametrize("change", ["tracked", "untracked", "active", "mount", "operation", "clean", "nested"])
async def test_ignored_decision_cannot_bypass_other_guards(environment, monkeypatch, change):
    from twicc.agent.states import AgentState
    from twicc.core.enums import Provider
    from twicc.core.services import worktree_git

    e = environment
    request = await ignored_preview(e)
    if change == "active":
        manager = e.registry.get(Provider.CLAUDE_CODE)
        agent = SimpleNamespace(session_id=e.hidden.pk, state=AgentState.ASSISTANT_TURN,
                                cwd=str(e.target), _work_dirs=())
        monkeypatch.setitem(manager._agents, e.hidden.pk, agent)
    elif change == "mount":
        monkeypatch.setattr(worktree_git, "mount_points", lambda: {str(e.target / "cache.local")})
    elif change == "operation":
        from pathlib import Path
        git_dir = Path(git(e.target, "rev-parse", "--absolute-git-dir").stdout.strip())
        (git_dir / "MERGE_HEAD").write_text(request["commit"] + "\n")
    elif change == "clean":
        (e.target / "ignored.local").unlink()
    elif change == "nested":
        git(e.repo, "worktree", "add", "-b", "nested", "--", str(e.target / "nested.local"))
    else:
        (e.target / ("keep.txt" if change == "tracked" else "new.txt")).write_text("new work")
    assert not find(await snapshot(e.first, e.root.pk), e.target)["ignored_receipt"]
    assert (await confirm(e.first, request)).status_code == 409
    assert e.target.is_dir()


async def test_final_git_check_rejects_late_ignored_path_beyond_samples(environment, monkeypatch):
    e = environment
    for i in range(5):
        (e.target / f"{i}.local").write_text("sample")
    request = await ignored_preview(e)
    original = e.service.remove_git_worktree

    def raced(*args, **kwargs):
        (e.target / "zzz.local").write_text("late")
        return original(*args, **kwargs)

    monkeypatch.setattr(e.service, "remove_git_worktree", raced)
    assert (await confirm(e.first, request)).status_code == 409
    assert (e.target / "zzz.local").is_file()
    await e.linked.arefresh_from_db()
    assert e.linked.worktree_removed_at is None


async def override_preview(e):
    preview = await snapshot(e.first, e.root.pk)
    row = find(preview, e.target)
    assert row["override_receipt"] and not row["ignored_receipt"] and not row["removable"], row
    return selected(preview, e.root, e.target) | {"batch_item": True, "override_receipt": row["override_receipt"]}


@pytest.mark.parametrize("kind", ["tracked", "staged", "untracked", "detached", "detached_dirty"])
async def test_confirm_specific_worktree_losses(environment, kind):
    e = environment
    if kind.startswith("detached"):
        git(e.target, "switch", "--detach")
    if kind in ("tracked", "staged"):
        (e.target / "keep.txt").write_text("local edit")
        if kind == "staged":
            git(e.target, "add", "keep.txt")
    if kind in ("untracked", "detached_dirty"):
        (e.target / "only here").write_text("local data")
    (e.target / "ignored.local").write_text("ignored")
    request = await override_preview(e)
    ordinary = {k: v for k, v in request.items() if k != "override_receipt"}
    assert (await confirm(e.first, ordinary)).status_code in (400, 409)
    assert (await confirm(e.first, request | {"ignored_receipt": "0" * 64})).status_code == 400
    assert (await confirm(e.first, request | {"override_receipt": "0" * 64})).status_code == 409
    assert e.target.is_dir()
    assert (await confirm(e.first, request)).json() == {"removed": True}
    assert not e.target.exists() and e.external.exists()
    assert git(e.repo, "rev-parse", "topic").stdout.strip() == request["commit"]
    await e.visible.arefresh_from_db()


async def test_detached_branch_retention_rechecked(environment):
    e = environment
    git(e.target, "switch", "--detach")
    git(e.target, "commit", "--allow-empty", "-m", "unique")
    assert not find(await snapshot(e.first, e.root.pk), e.target)["override_receipt"]
    git(e.target, "branch", "rescue")
    request = await override_preview(e)
    git(e.target, "branch", "-D", "rescue")
    assert (await confirm(e.first, request)).status_code == 409
    assert e.target.is_dir()


@pytest.mark.parametrize("change", ["rewrite", "session", "lock", "rebase", "unresolved"])
async def test_override_rechecks_other_guards(environment, monkeypatch, change):
    from pathlib import Path
    from twicc.agent.states import AgentState
    from twicc.core.enums import Provider

    e = environment
    (e.target / "keep.txt").write_text("edit")
    request = await override_preview(e)
    if change == "rewrite":
        (e.target / "keep.txt").write_text("more")
    elif change == "session":
        manager = e.registry.get(Provider.CLAUDE_CODE)
        agent = SimpleNamespace(session_id=e.hidden.pk, state=AgentState.ASSISTANT_TURN,
                                cwd=str(e.target), _work_dirs=())
        monkeypatch.setitem(manager._agents, e.hidden.pk, agent)
    elif change == "lock":
        git(e.repo, "worktree", "lock", str(e.target))
    elif change == "rebase":
        (Path(git(e.target, "rev-parse", "--absolute-git-dir").stdout.strip()) / "REBASE_HEAD").write_text(request["commit"])
    else:
        blob = git(e.target, "rev-parse", "HEAD:keep.txt").stdout.strip()
        subprocess.run(["git", "-C", str(e.target), "update-index", "--index-info"], check=True,
                       input=f"0 {'0'*len(blob)}\tkeep.txt\n100644 {blob} 2\tkeep.txt\n", text=True, timeout=5)
    assert (await confirm(e.first, request)).status_code == 409
    if change != "rewrite":
        assert not find(await snapshot(e.first, e.root.pk), e.target)["override_receipt"]
    assert e.target.is_dir()


async def test_finished_rebase_with_residual_marker(environment):
    from pathlib import Path

    e = environment
    for directory, text in [(e.target, "topic"), (e.repo, "main")]:
        (directory / "keep.txt").write_text(text)
        git(directory, "commit", "-am", text)
    with pytest.raises(subprocess.CalledProcessError):
        git(e.target, "rebase", "main")
    git_dir = Path(git(e.target, "rev-parse", "--absolute-git-dir").stdout.strip())
    assert (git_dir / "REBASE_HEAD").is_file()
    assert not find(await snapshot(e.first, e.root.pk), e.target)["override_receipt"]
    (e.target / "keep.txt").write_text("resolved")
    git(e.target, "add", "keep.txt")
    git(e.target, "-c", "core.editor=true", "rebase", "--continue")
    if not (git_dir / "REBASE_HEAD").exists():
        pytest.skip("Git cleared its residual rebase marker")
    row = find(await snapshot(e.first, e.root.pk), e.target)
    assert row["blockers"] == ["stale_rebase"], row
    request = await override_preview(e)
    assert (await confirm(e.first, request)).json() == {"removed": True}
    assert git(e.repo, "rev-parse", "topic").stdout.strip() == request["commit"]
