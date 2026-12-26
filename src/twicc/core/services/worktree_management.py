"""On-demand worktree inventory and guarded, confirmed removal."""

import asyncio
import os
import subprocess
from heapq import nlargest

import orjson
import psutil
from asgiref.sync import sync_to_async
from django.db.models import Q
from django.http import HttpResponseNotAllowed, JsonResponse
from django.utils import timezone

from twicc.agent.registry import get_agent_manager_registry
from twicc.agent.states import AgentState
from twicc.core.models import Project, RemovedWorktreeRoot, Session, SessionCron, SessionType
from twicc.core.services.worktree_git import WorktreeGitError, _run_git, list_git_worktrees, remove_git_worktree
from twicc.core.services.worktree_history import (
    clear_worktree_removed, is_removed_checkout, mark_worktree_removed, worktree_project_ids,
)
from twicc.core.ui_messages import ui_error
from twicc.paths import get_data_dir
from twicc.projectless import is_projectless, projectless_root
from twicc.projects import _broadcast_project_updated
from twicc.provider_homes import claude_config_dir, claude_secure_storage_dir, codex_home
from twicc.providers.db_writer import run_under_db_write_lock
from twicc.terminal import TMUX_SOCKET_NAME, get_tmux_path

_REMOVALS = set()
_VISIBLE_SESSION_LIMIT = 20


def _inside(path, root):
    try:
        return os.path.commonpath((path, root)) == root
    except (ValueError, OSError):
        return False


def _tmux_pids(*, include_server=False):
    """Return pane PIDs, uncertainty and a diagnostic. Restart also needs the server PID."""
    tmux = get_tmux_path()
    socket_dir = os.environ.get('TMUX_TMPDIR') or '/tmp'
    socket = os.path.join(socket_dir, f'tmux-{os.getuid()}', TMUX_SOCKET_NAME)
    try:
        os.stat(socket)
    except FileNotFoundError:
        return (), False, None
    except OSError:
        return (), True, 'terminal_inventory_unavailable'
    if not tmux:
        return (), True, 'terminal_inventory_unavailable'
    try:
        fields = '#{pid} #{pane_pid}' if include_server else '#{pane_pid}'
        result = subprocess.run([tmux, '-L', TMUX_SOCKET_NAME, 'list-panes', '-a', '-F', fields],
                                capture_output=True, text=True, timeout=5)
    except subprocess.TimeoutExpired:
        return (), True, 'terminal_inventory_timeout'
    except OSError:
        return (), True, 'terminal_inventory_unavailable'
    if result.returncode:
        # A server can exit between stat and query. Other errors are unknown.
        try:
            os.stat(socket)
        except FileNotFoundError:
            return (), False, None
        except OSError:
            pass
        return (), True, 'terminal_inventory_unavailable'
    try:
        lines = result.stdout.splitlines()
        if include_server:
            if not lines or any(len(line.split()) != 2 for line in lines):
                raise ValueError
            pids = tuple(dict.fromkeys(int(pid) for line in lines for pid in line.split()))
        else:
            pids = tuple(int(line) for line in lines)
        if any(pid <= 0 for pid in pids):
            raise ValueError
    except ValueError:
        return (), True, 'terminal_inventory_unavailable'
    return pids, False, None


def _process_paths(pids):
    """Inspect process trees; inaccessible locations fail closed."""
    unknown = False
    paths = []
    for pid in pids:
        try:
            process = psutil.Process(pid)
            processes = [process, *process.children(recursive=True)]
            for child in processes:
                try:
                    paths.append(child.cwd())
                except (psutil.NoSuchProcess, psutil.ZombieProcess):
                    continue
                except (psutil.AccessDenied, OSError):
                    unknown = True
        except (psutil.NoSuchProcess, psutil.ZombieProcess):
            continue
        except (psutil.AccessDenied, OSError):
            unknown = True
    return paths, unknown


def _terminal_paths(raw_pids):
    result = _tmux_pids()
    pids, unknown = result[:2]
    paths, process_unknown = _process_paths((*pids, *raw_pids))
    diagnostics = []
    if unknown:
        diagnostics.append(result[2] if len(result) > 2 else 'terminal_inventory_unavailable')
    if process_unknown:
        diagnostics.append('terminal_process_unavailable')
    return paths, unknown or process_unknown, diagnostics


def _service_data_roots():
    return tuple(os.path.realpath(root) for root in (
        get_data_dir(), claude_config_dir().path, claude_secure_storage_dir().path, codex_home().path,
    ))


def _database_snapshot(inventory):
    projects = list(Project.objects.exclude(directory__isnull=True).order_by().only(
        'id', 'directory', 'name', 'archived', 'worktree_created_at', 'worktree_created_by', 'worktree_removed_at'))
    resolved = [(p, os.path.realpath(p.directory)) for p in projects if p.directory]
    roots = {wt.canonical_path: i for i, wt in enumerate(inventory.worktrees) if not wt.main}
    project_rows = [None] * len(inventory.worktrees)
    ambiguous_projects = set()
    project_scopes = {}
    marked = set()
    for project, path in resolved:
        matches = {index for root, index in roots.items() if _inside(path, root)}
        if matches:
            project_scopes[project.id] = matches
            if project.worktree_removed_at:
                marked.update(matches)
        if path in roots:
            index = roots[path]
            if project_rows[index] is not None:
                ambiguous_projects.add(index)
            else:
                project_rows[index] = project

    sessions_by_root = [[] for _ in inventory.worktrees]
    scopes_by_session = {}
    query = Q(project_id__in=project_scopes)
    if len(roots) > 200:
        # Keep SQLite's expression depth bounded for unusually large repos.
        query = Q()
    else:
        for root in roots:
            query |= (Q(git_directory=root) | Q(git_directory__startswith=root + os.sep)
                      | Q(cwd=root) | Q(cwd__startswith=root + os.sep))
    if roots:
        for sid, project_id, directory, cwd, hidden, kind, auto_resume, last_updated, latest_message, title in (
            Session.objects.filter(query).order_by().values_list(
                'id', 'project_id', 'git_directory', 'cwd', 'hidden', 'type', 'auto_resume',
                'last_updated_at', 'latest_message_at', 'title',
            ).iterator(chunk_size=2000)
        ):
            scopes = set(project_scopes.get(project_id, ()))
            for directory_path in (directory, cwd):
                if not directory_path:
                    continue
                path = os.path.normpath(directory_path)
                while path:
                    if path in roots:
                        scopes.add(roots[path])
                    parent = os.path.dirname(path)
                    if parent == path:
                        break
                    path = parent
            if not scopes:
                continue
            scopes_by_session[sid] = scopes
            for index in scopes:
                sessions_by_root[index].append((sid, hidden, kind, auto_resume, last_updated, latest_message, title, project_id))

    scheduled = {index for index, sessions in enumerate(sessions_by_root)
                 if any(row[3] is not None for row in sessions)}
    if scopes_by_session:
        crons = SessionCron.objects.filter(
            Q(recurring=True) | Q(recurring=False, next_fire__gt=timezone.now()),
            session_id__in=scopes_by_session,
        ).order_by().values_list('session_id', flat=True)
        for sid in crons.iterator(chunk_size=2000):
            scheduled.update(scopes_by_session[sid])
    ancestors = {}
    for root, index in roots.items():
        path = root
        while True:
            ancestors.setdefault(path, set()).add(index)
            parent = os.path.dirname(path)
            if parent == path:
                break
            path = parent
    if ancestors:
        for path in RemovedWorktreeRoot.objects.filter(pk__in=ancestors).values_list('pk', flat=True):
            marked.update(ancestors[path])
    return [(None if i in ambiguous_projects else project_rows[i], sessions,
             i in scheduled, i in marked, i in ambiguous_projects)
            for i, sessions in enumerate(sessions_by_root)]


def _agents_snapshot(registry):
    agents = []
    for _, manager in registry.items():
        for agent in tuple(manager._agents.values()):
            if agent.state != AgentState.DEAD:
                pid_getter = getattr(agent, 'get_pid', None)
                try:
                    pid = pid_getter() if pid_getter is not None else None
                except Exception:
                    pid = -1  # Unknown runtime state must block removal.
                agents.append((agent.session_id, (agent.cwd, *agent._work_dirs), pid))
    return agents


def _build_rows(inventory, db_rows, agents, terminal_status):
    result = []
    agent_unknown = False
    resolved_agents = []
    for sid, paths, pid in agents:
        if pid is None:
            child_paths, unknown = (), False
        elif not isinstance(pid, int) or pid <= 0:
            child_paths, unknown = (), True
        else:
            child_paths, unknown = _process_paths((pid,))
        agent_unknown |= unknown
        resolved_agents.append((sid, tuple(os.path.realpath(p) for p in (*paths, *child_paths) if p)))
    terminal_paths = tuple(os.path.realpath(path) for path in terminal_status[0])
    service_roots = _service_data_roots()
    for wt, (project, sessions, scheduled, marked, ambiguous) in zip(inventory.worktrees, db_rows, strict=True):
        if wt.main:
            continue
        blockers = list(wt.blockers)
        runtime_diagnostics = list(terminal_status[2])
        active = [sid for sid, paths in resolved_agents if any(p and _inside(p, wt.canonical_path) for p in paths)]
        if active:
            blockers.append('active_agents')
        if any(_inside(path, wt.canonical_path) for path in terminal_paths):
            blockers.append('active_terminals')
        if terminal_status[1] or agent_unknown:
            blockers.append('unknown_safety')
        if agent_unknown:
            runtime_diagnostics.append('agent_process_unavailable')
        if marked:
            blockers.append('unknown_safety')
            runtime_diagnostics.append('removed_checkout_marker')
        if ambiguous:
            blockers.append('ambiguous_path')
            runtime_diagnostics.append('ambiguous_project')
        if scheduled:
            blockers.append('scheduled_work')
        if any(_inside(path, wt.canonical_path) for path in service_roots):
            blockers.append('service_data')
        visible = {
            sid: (title, max((value for value in (updated, latest) if value is not None), default=None), project_id)
            for sid, hidden, kind, _, updated, latest, title, project_id in sessions
            if not hidden and kind == SessionType.SESSION
        }
        last_message = max((latest for sid, _, _, _, _, latest, _, _ in sessions
                            if sid in visible and latest is not None), default=None)
        activity_times = (activity for _, activity, _ in visible.values() if activity is not None)
        last_activity = max(activity_times, default=None)
        latest_sessions = nlargest(
            _VISIBLE_SESSION_LIMIT, visible,
            key=lambda sid: (visible[sid][1] is not None, visible[sid][1], sid),
        )
        result.append({
            'path': wt.path, 'branch': wt.branch, 'commit': wt.commit, 'identity': wt.identity,
            'is_main': wt.main, 'detached': wt.detached, 'locked': wt.locked,
            'override_receipt': wt.override_receipt if tuple(blockers) == wt.blockers else None,
            'ignored_receipt': wt.ignored_receipt if blockers == ['ignored_files'] else None,
            'removable': not blockers, 'blockers': list(dict.fromkeys(blockers)),
            'project_id': project.id if project else None, 'project_name': project.name if project else None,
            'visible_chat_count': len(visible), 'activity_count': len(visible.keys() & set(active)),
            'archived': project.archived if project else None,
            'last_visible_message_at': last_message.isoformat() if last_message else None,
            'last_visible_chat_activity_at': last_activity.isoformat() if last_activity else None,
            'visible_sessions': [{'id': sid, 'title': visible[sid][0], 'project_id': visible[sid][2]} for sid in latest_sessions],
            'runtime_diagnostics': runtime_diagnostics,
            'diagnostics': getattr(wt, 'diagnostics', None),
            'created_at': project.worktree_created_at.isoformat() if project and project.worktree_created_at else None,
            'created_by': project.worktree_created_by if project else None,
        })
    return result


async def _inventory(project_id, repo_override=None, *, only_path=None):
    project = await Project.objects.filter(pk=project_id).afirst()
    if project is None:
        raise WorktreeGitError('project_not_found')
    from twicc.views import _resolve_repo_root
    repo = repo_override or await _resolve_repo_root(project)
    if not repo_override and repo and not await asyncio.to_thread(os.path.isdir, repo) and project.worktree_of_id:
        parent = await Project.objects.filter(pk=project.worktree_of_id).afirst()
        if parent is not None:
            repo = await _resolve_repo_root(parent)
    if not repo:
        raise WorktreeGitError('inventory_failed')
    inventory = await asyncio.to_thread(list_git_worktrees, repo, only_path=only_path)
    db_rows = await sync_to_async(_database_snapshot)(inventory)
    registry = get_agent_manager_registry()
    async with registry.work_dirs_cleanup_guard():
        agents = _agents_snapshot(registry)
    from twicc import terminal
    terminal_status = await asyncio.to_thread(_terminal_paths, terminal.raw_terminal_pids())
    rows = await asyncio.to_thread(_build_rows, inventory, db_rows, agents, terminal_status)
    return repo, inventory, rows


def exact_checkout_project_ids(path):
    matches = []
    rows = Project.objects.exclude(directory__isnull=True).order_by().values_list('id', 'directory')
    for project_id, directory in rows.iterator(chunk_size=500):
        if directory and os.path.realpath(directory) == path:
            matches.append(project_id)
            if len(matches) == 2:
                break
    return matches


def registered_main_project(path):
    matches = exact_checkout_project_ids(path)
    if len(matches) != 1 or is_projectless(matches[0]):
        return None
    project = Project.objects.filter(pk=matches[0], directory=path, archived=False, stale=False).first()
    if project is None or is_removed_checkout(project.id, path):
        return None
    return project


async def verify_main_checkout(inventory):
    """Check that the registered main path is itself a Git checkout in this repository."""
    main = inventory.worktrees[0]
    path = inventory.main_path
    if (not main.main or not main.commit or main.path != path or main.prunable
            or set(main.blockers) - {'main'} or path == projectless_root()):
        return False
    try:
        actual = await asyncio.to_thread(
            _run_git, path, ['rev-parse', '--path-format=absolute', '--git-common-dir', '--show-toplevel'],
        )
    except WorktreeGitError:
        return False
    expected = os.fsencode(inventory.common_dir) + b'\n' + os.fsencode(path) + b'\n'
    return actual == expected


async def _inventory_payload(project_id, repo, inventory, rows):
    project = None
    if await verify_main_checkout(inventory):
        project = await sync_to_async(registered_main_project)(inventory.main_path)
    return {'project_id': project_id, 'repository_path': repo, 'common_dir': inventory.common_dir,
            'main_path': inventory.main_path, 'review_project_id': project.id if project else None,
            'worktrees': rows}


def _error(code, status=409):
    key = 'worktrees.manager.error.inventory' if code in ('inventory_failed', 'project_not_found') else 'worktrees.manager.error.remove'
    return JsonResponse(ui_error('Worktree operation could not be completed.',
                                 key, code=code), status=status)


async def inventory_view(request):
    if request.method != 'GET':
        return HttpResponseNotAllowed(['GET'])
    project_id = request.GET.get('project_id', '')
    if not project_id:
        return _error('project_not_found', 400)
    try:
        repo, inventory, rows = await _inventory(project_id)
    except WorktreeGitError as exc:
        return _error(exc.code, 404 if exc.code == 'project_not_found' else 409)
    return JsonResponse(await _inventory_payload(project_id, repo, inventory, rows))


async def remove_view(request):
    if request.method != 'POST':
        return HttpResponseNotAllowed(['POST'])
    try:
        data = orjson.loads(request.body)
    except orjson.JSONDecodeError:
        return _error('invalid_request', 400)
    if not isinstance(data, dict):
        return _error('invalid_request', 400)
    fields = ('project_id', 'path', 'commit', 'common_dir', 'identity')
    if 'override_receipt' not in data or 'branch' not in data or data['branch'] is not None:
        fields += ('branch',)
    receipts = [data[key] for key in ('ignored_receipt', 'override_receipt') if key in data]
    if (not all(isinstance(data.get(k), str) and data[k] and '\0' not in data[k] for k in fields)
            or len(receipts) > 1 or any(not isinstance(value, str) or len(value) != 64 for value in receipts)
            or not os.path.isabs(data['path']) or not os.path.isabs(data['common_dir'])):
        return _error('invalid_request', 400)
    # A disconnected client must not release the reservation while Git is
    # still running in a worker thread. The task owns it through settlement.
    task = asyncio.create_task(_remove_operation(data))
    _REMOVALS.add(task)
    task.add_done_callback(_REMOVALS.discard)
    return await asyncio.shield(task)


async def _remove_operation(data):
    from twicc.worktree_admission import try_reserve_removal
    canonical_path = await asyncio.to_thread(os.path.realpath, data['path'])
    if canonical_path != data['path']:
        return _error('invalid_path', 400)
    reservation = try_reserve_removal(canonical_path, canonical=True)
    if reservation is None:
        return _error('blocked')
    project_ids = ()
    result_error = None
    refresh_repo = None
    try:
        # Batch requests revalidate only this checkout. The caller refreshes
        # the entire repository once after the sequence settles.
        if data.get('batch_item') is True:
            repo, inventory, rows = await _inventory(data['project_id'], only_path=canonical_path)
        else:
            repo, inventory, rows = await _inventory(data['project_id'])
        refresh_repo = inventory.main_path
        row = next((row for row in rows if row['path'] == data['path']), None)
        if (row is None or inventory.common_dir != data['common_dir'] or
                any(row[key] != data[key] for key in ('branch', 'commit', 'identity'))):
            raise WorktreeGitError('worktree_changed')
        options = {}
        if 'override_receipt' in data:
            if row['override_receipt'] != data['override_receipt']:
                raise WorktreeGitError('worktree_changed')
            options['override_receipt'] = data['override_receipt']
        elif 'ignored_receipt' in data:
            if row['blockers'] != ['ignored_files'] or row['ignored_receipt'] != data['ignored_receipt']:
                raise WorktreeGitError('worktree_changed')
            options['ignored_receipt'] = data['ignored_receipt']
        elif not row['removable']:
            raise WorktreeGitError('blocked')
        project_ids = await sync_to_async(worktree_project_ids)(data['path'])
        # Never erase a previous removal marker merely because an unverified
        # directory appeared at the old path. It must first be re-adopted.
        if await asyncio.to_thread(is_removed_checkout, None, canonical_path) or await Project.objects.filter(
            pk__in=project_ids, worktree_removed_at__isnull=False
        ).aexists():
            raise WorktreeGitError('blocked')
        # Establish the durable guard before invoking Git. If the process dies
        # during removal, a later launch cannot recreate a missing checkout.
        await run_under_db_write_lock(lambda: sync_to_async(mark_worktree_removed)(project_ids, canonical_path))
        should_mark = True
        try:
            await asyncio.to_thread(remove_git_worktree, refresh_repo, path=data['path'], branch=data['branch'],
                                    commit=data['commit'], common_dir=data['common_dir'], identity=data['identity'], **options)
        except WorktreeGitError as exc:
            result_error = exc.code
            if exc.code in ('blocked', 'worktree_changed', 'invalid_path', 'inventory_failed'):
                # These are pre-removal validation failures; no Git removal ran.
                should_mark = False
            else:
                try:
                    refreshed = await asyncio.to_thread(list_git_worktrees, refresh_repo, check_files=False)
                    should_mark = not any(w.path == data['path'] and w.identity == data['identity']
                                          for w in refreshed.worktrees)
                except WorktreeGitError:
                    pass  # Unknown outcome: preserve the resume guard.
        if should_mark:
            # A history watcher can discover a previously unknown project
            # while Git runs. Include any such rows before recording removal.
            later_ids = await sync_to_async(worktree_project_ids)(data['path'])
            project_ids = tuple(set(project_ids).union(later_ids))
            await run_under_db_write_lock(lambda: sync_to_async(mark_worktree_removed)(project_ids, canonical_path))
        else:
            await run_under_db_write_lock(lambda: sync_to_async(clear_worktree_removed)(project_ids, canonical_path))
    except WorktreeGitError as exc:
        result_error = exc.code
    finally:
        reservation.release()
    for project_id in project_ids:
        await _broadcast_project_updated(project_id)
    if data.get('batch_item') is True:
        return _error(result_error) if result_error else JsonResponse({'removed': True})
    # Single removals also return the refreshed inventory on failure.
    try:
        repo, inventory, rows = await _inventory(data['project_id'], repo_override=refresh_repo)
        payload = await _inventory_payload(data['project_id'], repo, inventory, rows)
    except WorktreeGitError:
        payload = None
    if result_error:
        response = ui_error('Worktree operation could not be completed.',
                            'worktrees.manager.error.remove', code=result_error, inventory=payload)
        return JsonResponse(response, status=409)
    if payload is None:
        return JsonResponse({'removed': True, 'inventory_error': True})
    return JsonResponse(payload)
