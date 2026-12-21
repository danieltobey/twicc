"""Validate a checkout for an unsent discussion draft; never launch an agent."""

import asyncio
import os

import orjson
from asgiref.sync import sync_to_async
from django.http import HttpResponseNotAllowed, JsonResponse

from twicc.core.models import Project
from twicc.core.serializers import serialize_project
from twicc.core.services.worktree_creation import adopt_existing_worktree
from twicc.core.services.worktree_git import WorktreeGitError, list_git_worktrees
from twicc.core.services.worktree_history import is_removed_checkout
from twicc.core.ui_messages import ui_error
from twicc.paths import path_to_project_id
from twicc.providers.db_writer import run_under_db_write_lock
from twicc.worktree_admission import try_admit_paths

_TASKS = set()


def _error(code, status=409):
    return JsonResponse(ui_error('The worktree could not be opened for discussion.',
                                 'worktrees.manager.error.inventory', code=code), status=status)


def _valid(data):
    if not isinstance(data, dict):
        return False
    for key in ('project_id', 'path', 'commit', 'common_dir', 'identity'):
        if not isinstance(data.get(key), str) or not data[key] or '\0' in data[key]:
            return False
    if data.get('branch') is not None and (not isinstance(data['branch'], str) or not data['branch']):
        return False
    if 'branch' not in data or 'target_project_id' not in data:
        return False
    if data['target_project_id'] is not None and (not isinstance(data['target_project_id'], str) or not data['target_project_id']):
        return False
    return (isinstance(data.get('confirm_unarchive', False), bool)
            and os.path.isabs(data['path']) and os.path.isabs(data['common_dir']))


def _exact_projects(path):
    return [(pid, archived) for pid, directory, archived in Project.objects.exclude(directory__isnull=True)
            .order_by().values_list('id', 'directory', 'archived')
            if directory and os.path.realpath(directory) == path]


def _verify(repo, data):
    inventory = list_git_worktrees(repo, check_files=False)
    if inventory.common_dir != data['common_dir']:
        raise WorktreeGitError('worktree_changed')
    rows = [row for row in inventory.worktrees if row.path == data['path']]
    if len(rows) != 1:
        raise WorktreeGitError('worktree_changed')
    row = rows[0]
    if (row.main or row.prunable or row.identity is None or row.canonical_path != data['path'] or
            row.branch != data['branch'] or row.commit != data['commit'] or row.identity != data['identity']):
        raise WorktreeGitError('worktree_changed')
    return inventory.main_path


def _finish_project(project_id, path, confirm):
    project = Project.objects.filter(pk=project_id).first()
    if project is None or project.directory != path:
        return None, 'worktree_changed', False
    if project.worktree_removed_at:
        return None, 'checkout_unavailable', False
    if project.archived and not confirm:
        return None, 'confirmation_required', False
    changed = bool(project.archived)
    if changed:
        project.archived = False
        project.save(update_fields=['archived'])
    return project, None, changed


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
            await asyncio.to_thread(_verify, repo, data)
            matches = await sync_to_async(_exact_projects)(data['path'])
            if len(matches) > 1:
                return _error('ambiguous_project')
            expected = data['target_project_id']
            if (matches[0][0] if matches else None) != expected:
                return _error('worktree_changed')
            if matches and matches[0][1] and not data.get('confirm_unarchive', False):
                return _error('confirmation_required')
            if not matches or await asyncio.to_thread(is_removed_checkout, expected, data['path']):
                # Adoption also clears a tombstone, but only after verifying the
                # actual linked checkout. Never silently create a directory.
                if matches and expected != path_to_project_id(data['path']):
                    return _error('checkout_unavailable')
                if not matches:
                    candidate = await Project.objects.filter(pk=path_to_project_id(data['path'])).afirst()
                    if candidate is not None:
                        if candidate.directory:
                            return _error('worktree_changed')
                        if candidate.archived and not data.get('confirm_unarchive', False):
                            return _error('confirmation_required')
                result = await adopt_existing_worktree(source_project_id=data['project_id'], path=data['path'],
                                                       unarchive=False)
                if not result.success or result.project is None:
                    return _error('checkout_unavailable')
                target_id = result.project.id
            else:
                target_id = expected
            await asyncio.to_thread(_verify, repo, data)
            final_matches = await sync_to_async(_exact_projects)(data['path'])
            if len(final_matches) != 1 or final_matches[0][0] != target_id:
                return _error('worktree_changed')
            if await asyncio.to_thread(is_removed_checkout, target_id, data['path']):
                return _error('checkout_unavailable')
            project, error, changed = await run_under_db_write_lock(lambda: sync_to_async(_finish_project)(
                target_id, data['path'], data.get('confirm_unarchive', False)))
            if error:
                return _error(error)
            if changed:
                from twicc.projects import _broadcast_project_updated
                await _broadcast_project_updated(project.id)
            # Registration / the DB writer can take time. Do not hand the UI
            # a draft target if the checkout was replaced in the meantime.
            await asyncio.to_thread(_verify, repo, data)
            if await asyncio.to_thread(is_removed_checkout, target_id, data['path']):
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
