"""Worktree provenance and retained chat history use disposable checkouts."""

import asyncio
import os
import subprocess
from unittest.mock import AsyncMock

import pytest
from asgiref.sync import async_to_sync

from twicc.agent.exceptions import SendDeliveryError
from twicc.core.enums import Provider
from twicc.core.models import Project, Session, SessionItem
from twicc.core.serializers import serialize_project, serialize_session_item
from twicc.core.services.worktree_creation import adopt_existing_worktree, create_worktree_from_source
from twicc.core.services.worktree_history import assert_checkout_available, mark_worktree_removed, worktree_project_ids
from twicc.paths import path_to_project_id

pytestmark = pytest.mark.django_db(transaction=True)


@pytest.fixture(autouse=True)
def writer(monkeypatch):
    monkeypatch.setattr('twicc.providers.db_writer._db_write_lock', asyncio.Lock())
    monkeypatch.setattr('twicc.providers.db_writer._db_writer_stop_event', asyncio.Event())
    monkeypatch.setattr('twicc.projects.auto_add_project_to_workspaces', AsyncMock())


def git(repo, *args):
    return subprocess.run(['git', '-C', str(repo), *args], check=True, capture_output=True, text=True)


def test_creation_removal_history_and_verified_adoption(tmp_path):
    repo = tmp_path / 'repo'
    repo.mkdir()
    git(repo, 'init', '-q')
    git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.test', '-c', 'commit.gpgsign=false',
        'commit', '-q', '--allow-empty', '-m', 'initial')
    source = Project.objects.create(id=path_to_project_id(str(repo)), directory=str(repo))
    Session.objects.create(id='hidden-agent', project=source, provider=Provider.CODEX, hidden=True, file_path='hidden.jsonl')
    path = tmp_path / 'checkout with spaces'
    created = async_to_sync(create_worktree_from_source)(source_project_id=source.id, path=str(path), branch='feature',
                                                         created_by='agent', creator_session_id='hidden-agent')
    assert created.success
    project = Project.objects.get(pk=created.project_id)
    assert project.worktree_created_at is not None
    assert (project.worktree_created_by, project.worktree_creator_session_id) == ('agent', 'hidden-agent')
    assert 'worktree_creator_session_id' not in serialize_project(project)
    nested = Project.objects.create(id='nested-project', directory=str(path / 'subdir'))
    session = Session.objects.create(id='retained-chat', project=project, provider=Provider.CODEX, file_path='retained.jsonl')
    item = SessionItem.objects.create(session=session, line_num=1, content='{"message":"retained"}')
    ids = worktree_project_ids(str(path))
    assert set(ids) == {project.id, nested.id}
    git(repo, 'worktree', 'remove', str(path))
    assert mark_worktree_removed(ids, str(path)) == 2
    assert serialize_session_item(item)['content'] == '{"message":"retained"}'
    assert Session.objects.get(pk=session.id).unavailable_reason is None
    path.mkdir()
    with pytest.raises(SendDeliveryError, match='worktree was removed'):
        async_to_sync(assert_checkout_available)(project.id)
    invalid = async_to_sync(adopt_existing_worktree)(source_project_id=source.id, path=str(path))
    assert not invalid.success
    assert Project.objects.get(pk=project.id).worktree_removed_at is not None
    path.rmdir()
    git(repo, 'worktree', 'add', '-q', str(path), 'feature')
    restored = async_to_sync(adopt_existing_worktree)(source_project_id=source.id, path=str(path))
    assert restored.success
    project.refresh_from_db()
    nested.refresh_from_db()
    assert project.worktree_removed_at is None and nested.worktree_removed_at is None
    assert project.worktree_creator_session_id == 'hidden-agent'
    async_to_sync(assert_checkout_available)(project.id)
    git(repo, 'worktree', 'remove', str(path))
    assert git(repo, 'branch', '--list', 'feature').stdout.strip() == 'feature'


def test_removed_root_blocks_late_project_until_verified_adoption(tmp_path):
    from twicc.core.models import RemovedWorktreeRoot
    from twicc.core.services.worktree_history import is_removed_checkout

    repo = tmp_path / 'root-repo'
    repo.mkdir()
    git(repo, 'init', '-q')
    git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.test', '-c', 'commit.gpgsign=false',
        'commit', '-q', '--allow-empty', '-m', 'initial')
    source = Project.objects.create(id='root-source', directory=str(repo))
    path = tmp_path / 'removed-worktree'
    git(repo, 'worktree', 'add', '-q', '-b', 'late-feature', str(path))
    git(repo, 'worktree', 'remove', str(path))
    assert mark_worktree_removed((), str(path)) == 0
    assert RemovedWorktreeRoot.objects.filter(pk=str(path)).exists()
    path.mkdir()
    late = Project.objects.create(id='late-project', directory=str(path / 'nested'))
    assert is_removed_checkout(late.id, late.directory)
    assert is_removed_checkout(None, str(path / 'another' / 'directory'))
    assert not is_removed_checkout(None, str(tmp_path / 'removed-worktree-sibling'))
    with pytest.raises(SendDeliveryError, match='worktree was removed'):
        async_to_sync(assert_checkout_available)(late.id, late.directory)
    assert not async_to_sync(adopt_existing_worktree)(source_project_id=source.id, path=str(path)).success
    assert RemovedWorktreeRoot.objects.filter(pk=str(path)).exists()
    path.rmdir()
    git(repo, 'worktree', 'add', '-q', str(path), 'late-feature')
    assert async_to_sync(adopt_existing_worktree)(source_project_id=source.id, path=str(path)).success
    assert not RemovedWorktreeRoot.objects.filter(pk=str(path)).exists()
    assert not is_removed_checkout(late.id, late.directory)
    git(repo, 'worktree', 'remove', str(path))


def test_admission_blocks_creation_and_adoption(tmp_path):
    from twicc.worktree_admission import try_reserve_removal

    repo = tmp_path / 'repo'
    repo.mkdir()
    git(repo, 'init', '-q')
    source = Project.objects.create(id='gate-source', directory=str(repo))
    target = tmp_path / 'target'
    lease = try_reserve_removal(str(target))
    assert lease is not None
    with lease:
        for operation in (lambda: async_to_sync(create_worktree_from_source)(source_project_id=source.id,
                            path=str(target), branch='feature'),
                          lambda: async_to_sync(adopt_existing_worktree)(source_project_id=source.id, path=str(target))):
            result = operation()
            assert not result.success and result.errors[0].code == 'worktree_busy'
    assert not os.path.exists(target)


def test_new_worktree_clears_old_root_only_after_verified_creation(tmp_path):
    from twicc.core.models import RemovedWorktreeRoot

    repo = tmp_path / 'recreate-repo'
    repo.mkdir()
    git(repo, 'init', '-q')
    git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.test', '-c', 'commit.gpgsign=false',
        'commit', '-q', '--allow-empty', '-m', 'initial')
    source = Project.objects.create(id='recreate-source', directory=str(repo))
    target = tmp_path / 'recreated-worktree'
    mark_worktree_removed((), str(target))
    result = async_to_sync(create_worktree_from_source)(source_project_id=source.id, path=str(target), branch='new-feature')
    assert result.success
    assert not RemovedWorktreeRoot.objects.filter(pk=str(target)).exists()
    async_to_sync(assert_checkout_available)(result.project_id, str(target))
    git(repo, 'worktree', 'remove', str(target))


def test_cancelled_caller_keeps_admission_until_operation_settles(tmp_path):
    from twicc.core.services.worktree_creation import _with_worktree_admission
    from twicc.worktree_admission import try_reserve_removal

    repo = tmp_path / 'repo'
    repo.mkdir()
    target = tmp_path / 'target'
    source = Project.objects.create(id='cancel-source', directory=str(repo))

    async def check():
        entered, finish = asyncio.Event(), asyncio.Event()

        async def operation():
            entered.set()
            await finish.wait()

        task = asyncio.create_task(_with_worktree_admission(source.id, None, str(target), operation))
        await entered.wait()
        task.cancel()
        await asyncio.sleep(0)
        assert try_reserve_removal(str(target)) is None
        finish.set()
        with pytest.raises(asyncio.CancelledError):
            await task
        lease = try_reserve_removal(str(target))
        assert lease is not None
        lease.release()

    asyncio.run(check())
