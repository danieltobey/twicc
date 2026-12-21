"""Discussion preparation validates a preview without creating a session."""

import os

import pytest
from asgiref.sync import sync_to_async

from tests.test_worktree_management_f51 import environment, find, git, snapshot

pytestmark = [pytest.mark.asyncio, pytest.mark.django_db(transaction=True)]


def payload(response, source, target):
    row = find(response, target)
    return {'project_id': source.id, 'common_dir': response.json()['common_dir'],
            'target_project_id': row['project_id'], 'confirm_unarchive': False,
            **{key: row[key] for key in ('path', 'branch', 'commit', 'identity')}}


async def discuss(client, data):
    return await client.post('/api/worktrees/discuss/', data=data, content_type='application/json')


async def test_archived_requires_confirmation_and_never_creates_session(environment):
    from twicc.core.models import Project, Session

    e = environment
    before = await Session.objects.acount()
    data = payload(await snapshot(e.first, e.root.id), e.root, e.target)
    result = await discuss(e.first, data)
    assert result.status_code == 409 and result.json()['code'] == 'confirmation_required'
    assert (await Project.objects.aget(pk=e.linked.id)).archived
    data['confirm_unarchive'] = True
    result = await discuss(e.first, data)
    assert result.status_code == 200, result.content
    assert result.json()['project_id'] == e.linked.id
    assert result.json()['project']['directory'] == str(e.target)
    assert not (await Project.objects.aget(pk=e.linked.id)).archived
    assert await Session.objects.acount() == before


async def test_external_dirty_checkout_is_registered_without_starting_agent(environment):
    from twicc.core.models import Session

    e = environment
    await sync_to_async((e.external / 'untracked.txt').write_text)('fixture')
    before = await Session.objects.acount()
    data = payload(await snapshot(e.first, e.root.id), e.root, e.external)
    assert data['target_project_id'] is None and data['identity']
    result = await discuss(e.first, data)
    assert result.status_code == 200, result.content
    assert result.json()['project']['directory'] == str(e.external)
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


async def test_confirmation_and_target_are_bound_to_preview(environment):
    e = environment
    data = payload(await snapshot(e.first, e.root.id), e.root, e.target)
    data['target_project_id'] = None
    data['confirm_unarchive'] = True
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
    assert result.json()['project']['directory'] == str(e.external)


async def test_duplicate_projects_are_not_selected_arbitrarily(environment):
    from twicc.core.models import Project

    e = environment
    data = payload(await snapshot(e.first, e.root.id), e.root, e.target)
    await Project.objects.acreate(id='duplicate-path', directory=str(e.target))
    data['confirm_unarchive'] = True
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


async def test_project_archived_during_validation_still_requires_confirmation(environment, monkeypatch):
    from twicc.core.models import Project
    from twicc.core.services import worktree_discussion

    e = environment
    await Project.objects.filter(pk=e.linked.id).aupdate(archived=False)
    data = payload(await snapshot(e.first, e.root.id), e.root, e.target)
    verify = worktree_discussion._verify
    calls = 0

    def archive_after_preview(repo, request):
        nonlocal calls
        result = verify(repo, request)
        calls += 1
        if calls == 2:
            Project.objects.filter(pk=e.linked.id).update(archived=True)
        return result

    monkeypatch.setattr(worktree_discussion, '_verify', archive_after_preview)
    result = await discuss(e.first, data)
    assert result.status_code == 409 and result.json()['code'] == 'confirmation_required'
    await e.linked.arefresh_from_db()
    assert e.linked.archived
