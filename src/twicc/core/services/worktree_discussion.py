"""Validate a checkout for an unsent discussion draft; never launch an agent."""

import asyncio
import os

import orjson
from asgiref.sync import sync_to_async
from django.http import HttpResponseNotAllowed, JsonResponse

from twicc.core.models import Project
from twicc.core.serializers import serialize_project
from twicc.core.services.worktree_git import WorktreeGitError, list_git_worktrees
from twicc.core.services.worktree_history import is_removed_checkout
from twicc.core.services.worktree_management import (
    exact_checkout_project_ids, registered_main_project, verify_main_checkout,
)
from twicc.core.ui_messages import ui_error
from twicc.worktree_admission import try_admit_paths

_TASKS = set()


def _error(code, status=409):
    return JsonResponse(ui_error('The worktree could not be opened for discussion.',
                                 'worktrees.manager.error.inventory', code=code), status=status)


def _valid(data):
    if not isinstance(data, dict):
        return False
    for key in ('project_id', 'path', 'commit', 'common_dir', 'identity', 'review_project_id'):
        if not isinstance(data.get(key), str) or not data[key] or '\0' in data[key]:
            return False
    if data.get('branch') is not None and (not isinstance(data['branch'], str) or not data['branch']):
        return False
    if 'branch' not in data or 'target_project_id' not in data:
        return False
    target = data['target_project_id']
    return ((target is None or isinstance(target, str) and target and '\0' not in target)
            and os.path.isabs(data['path']) and os.path.isabs(data['common_dir']))


def _verify(repo, data):
    inventory = list_git_worktrees(repo, check_files=False)
    if inventory.common_dir != data['common_dir']:
        raise WorktreeGitError('worktree_changed')
    rows = [row for row in inventory.worktrees if row.path == data['path']]
    if len(rows) != 1:
        raise WorktreeGitError('worktree_changed')
    row = rows[0]
    if (row.main or row.prunable or 'ambiguous_path' in row.blockers or row.identity is None or row.canonical_path != data['path'] or
            row.branch != data['branch'] or row.commit != data['commit'] or row.identity != data['identity']):
        raise WorktreeGitError('worktree_changed')
    return inventory


def _target_project_error(data):
    matches = exact_checkout_project_ids(data['path'])
    if len(matches) > 1:
        return 'ambiguous_project'
    expected = data['target_project_id']
    if (matches[0] if matches else None) != expected:
        return 'worktree_changed'
    if is_removed_checkout(expected, data['path']):
        return 'checkout_unavailable'
    return None


async def _discuss(data):
    from twicc.views import _resolve_repo_root

    source = await Project.objects.filter(pk=data['project_id']).afirst()
    if source is None:
        return _error('project_not_found', 404)
    repo = await _resolve_repo_root(source)
    if repo and not await asyncio.to_thread(os.path.isdir, repo) and source.worktree_of_id:
        parent = await Project.objects.filter(pk=source.worktree_of_id).afirst()
        repo = await _resolve_repo_root(parent) if parent else None
    if not repo:
        return _error('worktree_changed')
    normalized = await asyncio.to_thread(lambda: (os.path.abspath(repo), os.path.realpath(repo),
                                                   os.path.abspath(data['path']), os.path.realpath(data['path'])))
    if normalized[2] != data['path'] or normalized[3] != data['path']:
        return _error('worktree_changed')
    lease = try_admit_paths(*normalized, canonical=True)
    if lease is None:
        return _error('checkout_unavailable')
    with lease:
        try:
            inventory = await asyncio.to_thread(_verify, repo, data)
            if not await verify_main_checkout(inventory):
                return _error('checkout_unavailable')
            inventory = await asyncio.to_thread(_verify, repo, data)
            error = await sync_to_async(_target_project_error)(data)
            if error:
                return _error(error)
            project = await sync_to_async(registered_main_project)(inventory.main_path)
            if project is None or project.id != data['review_project_id']:
                return _error('checkout_unavailable')
            return JsonResponse({'project_id': project.id, 'project': serialize_project(project)})
        except WorktreeGitError:
            return _error('worktree_changed')


async def discuss_view(request):
    if request.method != 'POST':
        return HttpResponseNotAllowed(['POST'])
    try:
        data = orjson.loads(request.body)
    except orjson.JSONDecodeError:
        return _error('invalid_request', 400)
    if not _valid(data):
        return _error('invalid_request', 400)
    task = asyncio.create_task(_discuss(data))
    _TASKS.add(task)
    task.add_done_callback(_TASKS.discard)
    return await asyncio.shield(task)
