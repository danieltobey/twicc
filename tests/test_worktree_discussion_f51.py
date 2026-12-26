"""Discussion preparation validates a preview without creating a session."""

import os

import pytest
from asgiref.sync import sync_to_async

from tests.test_worktree_management_f51 import environment, find, git, snapshot

pytestmark = [pytest.mark.asyncio, pytest.mark.django_db(transaction=True)]


def payload(response, source, target):
    row = find(response, target)
    return {'project_id': source.id, 'common_dir': response.json()['common_dir'],
            'target_project_id': row['project_id'], 'review_project_id': response.json()['review_project_id'],
            **{key: row[key] for key in ('path', 'branch', 'commit', 'identity')}}


async def discuss(client, data):
    return await client.post('/api/worktrees/discuss/', data=data, content_type='application/json')


async def test_archived_target_is_unchanged_and_draft_uses_main(environment):
    from twicc.core.models import Session

    e = environment
    before = await Session.objects.acount()
    data = payload(await snapshot(e.first, e.linked.id), e.linked, e.target)
    result = await discuss(e.first, data)
    assert result.status_code == 200, result.content
    assert result.json()['project_id'] == e.root.id
    assert result.json()['project']['directory'] == str(e.repo)
    await e.linked.arefresh_from_db()
    assert e.linked.archived
    assert await Session.objects.acount() == before


async def test_external_dirty_checkout_is_not_registered(environment):
    from twicc.core.models import Project, Session

    e = environment
    await sync_to_async((e.external / 'untracked.txt').write_text)('fixture')
    before = await Session.objects.acount()
    data = payload(await snapshot(e.first, e.root.id), e.root, e.external)
    assert data['target_project_id'] is None and data['identity']
    result = await discuss(e.first, data)
    assert result.status_code == 200, result.content
    assert result.json()['project']['directory'] == str(e.repo)
    assert not await Project.objects.filter(directory=str(e.external)).aexists()
    assert await Session.objects.acount() == before


async def test_preview_identity_rejects_missing_and_replaced_checkout(environment):
    e = environment
    data = payload(await snapshot(e.first, e.root.id), e.root, e.external)
    moved = e.external.with_name('temporarily-moved')
    await sync_to_async(os.rename)(e.external, moved)
    try:
        result = await discuss(e.first, data)
        assert result.status_code == 409 and result.json()['code'] == 'worktree_changed'
        await sync_to_async(e.external.mkdir)()
        result = await discuss(e.first, data)
        assert result.status_code == 409 and result.json()['code'] == 'worktree_changed'
        await sync_to_async(e.external.rmdir)()
    finally:
        await sync_to_async(os.rename)(moved, e.external)


async def test_target_project_is_bound_to_preview(environment):
    e = environment
    data = payload(await snapshot(e.first, e.root.id), e.root, e.target)
    data['target_project_id'] = None
    result = await discuss(e.first, data)
    assert result.status_code == 409 and result.json()['code'] == 'worktree_changed'
    await e.linked.arefresh_from_db()
    assert e.linked.archived


async def test_detached_checkout_can_be_discussed(environment):
    e = environment
    await sync_to_async(git)(e.external, 'checkout', '--detach', '-q')
    data = payload(await snapshot(e.first, e.root.id), e.root, e.external)
    assert data['branch'] is None and data['identity']
    result = await discuss(e.first, data)
    assert result.status_code == 200, result.content
    assert result.json()['project']['directory'] == str(e.repo)


async def test_duplicate_projects_are_not_selected_arbitrarily(environment):
    from twicc.core.models import Project

    e = environment
    data = payload(await snapshot(e.first, e.root.id), e.root, e.target)
    await Project.objects.acreate(id='duplicate-path', directory=str(e.target))
    result = await discuss(e.first, data)
    assert result.status_code == 409 and result.json()['code'] == 'ambiguous_project'
    await e.linked.arefresh_from_db()
    assert e.linked.archived


async def test_changed_branch_invalidates_preview(environment):
    e = environment
    data = payload(await snapshot(e.first, e.root.id), e.root, e.external)
    await sync_to_async(git)(e.external, 'checkout', '--detach', '-q')
    result = await discuss(e.first, data)
    assert result.status_code == 409 and result.json()['code'] == 'worktree_changed'


@pytest.mark.parametrize('change', ['archived', 'stale', 'removed', 'duplicate', 'unregistered'])
async def test_unavailable_main_disables_review_and_rejects_stale_preview(environment, change):
    from django.utils import timezone

    from twicc.core.models import Project, RemovedWorktreeRoot

    e = environment
    data = payload(await snapshot(e.first, e.linked.id), e.linked, e.target)
    if change == 'duplicate':
        await Project.objects.acreate(id='duplicate-main', directory=str(e.repo))
    elif change == 'unregistered':
        await Project.objects.filter(pk=e.root.id).aupdate(directory=str(e.repo / 'nested'))
    elif change == 'removed':
        await RemovedWorktreeRoot.objects.acreate(path=str(e.repo), removed_at=timezone.now())
    else:
        await Project.objects.filter(pk=e.root.id).aupdate(**{change: True})
    refreshed = await snapshot(e.first, e.linked.id)
    assert refreshed.status_code == 200, refreshed.content
    assert refreshed.json()['main_path'] == str(e.repo)
    assert refreshed.json()['review_project_id'] is None
    result = await discuss(e.first, data)
    assert result.status_code == 409 and result.json()['code'] == 'checkout_unavailable'


async def test_target_tombstone_and_wrong_main_project_reject_preview(environment):
    from django.utils import timezone

    from twicc.core.models import RemovedWorktreeRoot

    e = environment
    data = payload(await snapshot(e.first, e.linked.id), e.linked, e.external)
    result = await discuss(e.first, {**data, 'review_project_id': e.linked.id})
    assert result.status_code == 409 and result.json()['code'] == 'checkout_unavailable'
    await RemovedWorktreeRoot.objects.acreate(path=str(e.external), removed_at=timezone.now())
    result = await discuss(e.first, data)
    assert result.status_code == 409 and result.json()['code'] == 'checkout_unavailable'


async def test_main_archived_during_checkout_revalidation_rejects_draft(environment, monkeypatch):
    from twicc.core.models import Project
    from twicc.core.services import worktree_discussion

    e = environment
    data = payload(await snapshot(e.first, e.root.id), e.root, e.target)
    verify = worktree_discussion._verify
    calls = 0

    def archive_on_final_check(repo, request):
        nonlocal calls
        inventory = verify(repo, request)
        calls += 1
        if calls == 2:
            Project.objects.filter(pk=e.root.id).update(archived=True)
        return inventory

    monkeypatch.setattr(worktree_discussion, '_verify', archive_on_final_check)
    result = await discuss(e.first, data)
    assert result.status_code == 409 and result.json()['code'] == 'checkout_unavailable'
