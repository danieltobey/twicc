"""Provider update discovery and staging endpoints."""
from __future__ import annotations

import asyncio
from functools import lru_cache
from importlib.metadata import version as package_version
import logging

from channels.layers import get_channel_layer
from django.http import HttpResponseNotAllowed, JsonResponse
from packaging.version import Version

from twicc import provider_update_download
from twicc.paths import get_data_dir

logger = logging.getLogger(__name__)
_PROVIDERS = ('claude_code', 'codex')
_state = {provider: {'status': 'idle', 'latest_version': None, 'error': None} for provider in _PROVIDERS}
_releases = {}
_tasks = set()
_request_lock = asyncio.Lock()
_broadcast_lock = asyncio.Lock()


@lru_cache(maxsize=1)
def _baseline_versions():
    from twicc.providers.codex.runtime import CODEX_VERSION
    return {'claude_code': package_version('claude-agent-sdk'), 'codex': CODEX_VERSION}


def _snapshot():
    from twicc.provider_runtime import get_status
    runtime = get_status()
    baseline = _baseline_versions()
    rows = {}
    for provider in _PROVIDERS:
        current = runtime.get('active', {}).get(provider, baseline[provider])
        row = {**_state[provider], 'current_version': current}
        if row['status'] == 'ready' and runtime.get('state') == 'failed':
            row.update(status='failed', error=runtime.get('error') or 'restart_failed')
        if (provider in runtime.get('staged', {})
                and runtime['staged'][provider] != runtime.get('active', {}).get(provider, baseline[provider])):
            row['status'] = 'ready'
            row['latest_version'] = runtime['staged'][provider]
        rows[provider] = row
    return {'providers': rows, 'runtime': runtime}


def _busy():
    from twicc.provider_runtime import get_status
    runtime = get_status()
    return (runtime.get('state') in ('waiting', 'manual_restart', 'restarting', 'activating')
            or any(row['status'] in ('checking', 'staging') for row in _state.values()))


async def _broadcast():
    layer = get_channel_layer()
    if layer is not None:
        async with _broadcast_lock:
            snapshot = await asyncio.to_thread(_snapshot)
            await layer.group_send('updates', {'type': 'broadcast',
                'data': {'type': 'provider_updates_updated', **snapshot}})


def _start(coro):
    task = asyncio.create_task(coro)
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)


async def _check(provider):
    try:
        release = await provider_update_download.discover(provider)
        _releases[provider] = release
        current = (await asyncio.to_thread(_snapshot))['providers'][provider]['current_version']
        status = 'available' if Version(release['version']) > Version(current) else 'idle'
        _state[provider].update(status=status, latest_version=release['version'], error=None)
    except Exception:
        logger.exception('Provider update discovery failed for %s', provider)
        _state[provider].update(status='failed', error='check_failed')
    await _broadcast()


async def _update(provider, release):
    try:
        await asyncio.to_thread(provider_update_download.stage, provider, release, get_data_dir() / 'provider-updates')
        _state[provider].update(status='ready', error=None)
    except (ValueError, RuntimeError):
        logger.exception('Provider update rejected for %s', provider)
        _state[provider].update(status='failed', error='incompatible')
    except Exception:
        logger.exception('Provider update staging failed for %s', provider)
        _state[provider].update(status='failed', error='download_failed')
    await _broadcast()


async def status_view(request):
    if request.method != 'GET':
        return HttpResponseNotAllowed(['GET'])
    return JsonResponse(await asyncio.to_thread(_snapshot))


async def check_view(request, provider):
    if request.method != 'POST':
        return HttpResponseNotAllowed(['POST'])
    if provider not in _PROVIDERS:
        return JsonResponse({'error': 'unknown_provider'}, status=404)
    async with _request_lock:
        if await asyncio.to_thread(_busy):
            return JsonResponse({'error': 'busy'}, status=409)
        _state[provider].update(status='checking', error=None)
        _start(_check(provider))
    await _broadcast()
    return JsonResponse(await asyncio.to_thread(_snapshot), status=202)


async def update_view(request, provider):
    if request.method != 'POST':
        return HttpResponseNotAllowed(['POST'])
    if provider not in _PROVIDERS:
        return JsonResponse({'error': 'unknown_provider'}, status=404)
    async with _request_lock:
        if await asyncio.to_thread(_busy):
            return JsonResponse({'error': 'busy'}, status=409)
        release = _releases.get(provider)
        if not release or _state[provider]['status'] != 'available':
            return JsonResponse({'error': 'check_required'}, status=409)
        _state[provider].update(status='staging', error=None)
        _start(_update(provider, release))
    await _broadcast()
    return JsonResponse(await asyncio.to_thread(_snapshot), status=202)
