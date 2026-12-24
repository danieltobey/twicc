"""Offline provider update discovery and archive checks."""
import io
import tarfile
import zipfile

import pytest

from twicc import provider_update_download as update


def test_claude_selects_latest_stable_non_yanked_compatible_wheel():
    def item(version, yanked=False):
        return {'filename': f'claude_agent_sdk-{version}-py3-none-any.whl',
                'packagetype': 'bdist_wheel', 'yanked': yanked,
                'url': f'https://files.pythonhosted.org/{version}.whl',
                'digests': {'sha256': 'abc'}}
    data = {'releases': {'0.2.1': [item('0.2.1')], '0.2.2rc1': [item('0.2.2rc1')],
                         '0.2.3': [item('0.2.3', True)], '0.2.2': [item('0.2.2')]}}
    assert update._claude_release(data)['version'] == '0.2.2'


def test_codex_requires_matching_stable_official_release(monkeypatch):
    from twicc.providers.codex import runtime
    monkeypatch.setattr(runtime, '_platform_tag', lambda: 'manylinux_2_17_x86_64')
    def release(version):
        tag = f'rust-v{version}'
        name = f'openai_codex_cli_bin-{version}-py3-none-manylinux_2_17_x86_64.whl'
        return {'tag_name': tag, 'assets': [{'name': name, 'browser_download_url':
                f'https://github.com/openai/codex/releases/download/{tag}/{name}'}]}
    assert update._codex_release([release('0.177.3'), release('0.178.0')])['version'] == '0.178.0'
    with pytest.raises(ValueError):
        update._codex_release([{'tag_name': 'rust-v0.179.0', 'assets': []}])


def test_wheel_rejects_unsafe_paths(tmp_path):
    archive = tmp_path / 'bad.whl'
    with zipfile.ZipFile(archive, 'w') as wheel:
        wheel.writestr('../outside', 'bad')
    with pytest.raises(ValueError):
        update._wheel_extract(archive, tmp_path / 'out', lambda _: True)
    assert not (tmp_path / 'outside').exists()


def test_codex_extracts_only_sdk(tmp_path):
    archive = tmp_path / 'source.tar.gz'
    with tarfile.open(archive, 'w:gz') as tar:
        for name, content in [('root/sdk/python/src/openai_codex/__init__.py', b'OK'),
                              ('root/other', b'NO')]:
            info = tarfile.TarInfo(name)
            info.size = len(content)
            tar.addfile(info, io.BytesIO(content))
    target = tmp_path / 'out'
    update._codex_source_extract(archive, target)
    assert (target / 'openai_codex' / '__init__.py').read_bytes() == b'OK'
    assert not (target / 'other').exists()


@pytest.mark.asyncio
async def test_discovery_failure_keeps_previous_candidate(monkeypatch):
    from twicc import provider_updates as service
    provider = 'claude_code'
    original = dict(service._state[provider])
    service._state[provider].update(status='checking', latest_version='0.2.500', error=None)
    async def fail(_):
        raise OSError('offline')
    async def broadcast():
        pass
    monkeypatch.setattr(update, 'discover', fail)
    monkeypatch.setattr(service, '_broadcast', broadcast)
    try:
        await service._check(provider)
        assert service._state[provider] == {'status': 'failed', 'latest_version': '0.2.500', 'error': 'check_failed'}
    finally:
        service._state[provider] = original


@pytest.mark.asyncio
async def test_failed_staging_reports_failure_without_changing_current(monkeypatch):
    from twicc import provider_updates as service
    provider = 'codex'
    original = dict(service._state[provider])
    async def broadcast():
        pass
    def fail(*_):
        raise ValueError('bad candidate')
    monkeypatch.setattr(update, 'stage', fail)
    monkeypatch.setattr(service, '_broadcast', broadcast)
    try:
        await service._update(provider, {'version': '0.999.0'})
        assert service._state[provider]['status'] == 'failed'
        assert service._state[provider]['error'] == 'incompatible'
    finally:
        service._state[provider] = original


def test_stage_claude_and_retry_existing_candidate(tmp_path, monkeypatch):
    from twicc import provider_runtime
    wheel_path = tmp_path / 'fixture.whl'
    def make_wheel(content):
        with zipfile.ZipFile(wheel_path, 'w') as wheel:
            wheel.writestr('claude_agent_sdk/__init__.py', content)
            wheel.writestr('claude_agent_sdk/_bundled/claude', '#!/bin/sh\necho "2.1.354 (Claude Code)"\n')
            wheel.writestr('claude_agent_sdk/_bundled/claude.version', '2.1.354 (Claude Code)\n')
            wheel.writestr('claude_agent_sdk-0.2.201.dist-info/METADATA',
                           'Metadata-Version: 2.1\nName: claude-agent-sdk\nVersion: 0.2.201\n')
    make_wheel('initial')
    def download(_client, _url, target, _digest=None):
        target.write_bytes(wheel_path.read_bytes())
    staged = []
    monkeypatch.setattr(update, '_download', download)
    monkeypatch.setattr(provider_runtime, 'probe_candidate', lambda *args: None)
    monkeypatch.setattr(provider_runtime, 'stage_candidate', lambda *args: staged.append(args))
    monkeypatch.setattr(provider_runtime, 'get_status', lambda: {'active': {}, 'previous': {}, 'staged': {}})
    root = tmp_path / 'provider-updates'
    release = {'version': '0.2.201', 'url': 'https://fixture.invalid/sdk.whl'}
    update.stage('claude_code', release, root)
    target = root / 'claude_code' / '0.2.201' / 'claude_agent_sdk'
    make_wheel('replacement')
    update.stage('claude_code', release, root)
    assert (target / '__init__.py').read_text() == 'replacement'
    (target / '_bundled' / 'claude').unlink()
    update.stage('claude_code', release, root)
    assert (target / '_bundled' / 'claude').is_file()
    assert len(staged) == 3


@pytest.mark.asyncio
async def test_check_and_update_endpoints_stage_discovered_candidate(monkeypatch):
    import asyncio
    import orjson
    from django.test import AsyncRequestFactory
    from twicc import provider_updates as service
    provider = 'codex'
    original = dict(service._state[provider])
    prior = service._releases.pop(provider, None)
    staged = []
    async def discover(_):
        return {'version': '999.0.0', 'url': 'https://fixture.invalid'}
    async def broadcast():
        pass
    monkeypatch.setattr(update, 'discover', discover)
    monkeypatch.setattr(update, 'stage', lambda *args: staged.append(args))
    monkeypatch.setattr(service, '_broadcast', broadcast)
    monkeypatch.setattr(service, '_busy', lambda: False)
    monkeypatch.setattr(service, '_snapshot', lambda: {'providers': {provider: {
        **service._state[provider], 'current_version': '0.177.3'}}})
    factory = AsyncRequestFactory()
    try:
        response = await service.check_view(factory.post('/'), provider)
        assert response.status_code == 202
        await asyncio.gather(*list(service._tasks))
        assert service._state[provider]['status'] == 'available'
        response = await service.update_view(factory.post('/'), provider)
        assert response.status_code == 202
        await asyncio.gather(*list(service._tasks))
        assert staged[0][0] == provider
        assert staged[0][1]['version'] == '999.0.0'
        assert service._state[provider]['status'] == 'ready'
        assert orjson.loads(response.content)['providers'][provider]['status'] in ('staging', 'ready')
    finally:
        service._state[provider] = original
        service._releases.pop(provider, None)
        if prior is not None:
            service._releases[provider] = prior


def test_codex_dependency_metadata_rejects_missing_shared_package(tmp_path):
    metadata = tmp_path / 'codex-sdk-pyproject.toml'
    metadata.write_text('[project]\nrequires-python = ">=3.10"\ndependencies = ["pydantic>=2.12", "openai-codex-cli-bin==0.1"]\n')
    update._check_codex_dependencies(tmp_path)
    metadata.write_text('[project]\ndependencies = ["twicc-nonexistent-test-dependency>=1"]\n')
    with pytest.raises(ValueError, match='missing shared dependency'):
        update._check_codex_dependencies(tmp_path)


def test_status_only_marks_changed_provider_pending(monkeypatch):
    from twicc import provider_runtime, provider_updates as service
    monkeypatch.setattr(service, '_baseline_versions', lambda: {'claude_code': '0.2.193', 'codex': '0.177.3'})
    monkeypatch.setattr(provider_runtime, 'get_status', lambda: {
        'active': {'claude_code': '0.2.201'},
        'staged': {'claude_code': '0.2.201', 'codex': '0.178.0'},
        'previous': {}, 'state': 'waiting', 'error': None})
    snapshot = service._snapshot()
    assert snapshot['providers']['claude_code']['current_version'] == '0.2.201'
    assert snapshot['providers']['claude_code']['status'] != 'ready'
    assert snapshot['providers']['codex']['status'] == 'ready'
    assert snapshot['providers']['codex']['latest_version'] == '0.178.0'


@pytest.mark.parametrize('field', ['active', 'previous', 'staged', 'backups'])
def test_restage_refuses_to_replace_retained_directory(tmp_path, monkeypatch, field):
    from twicc import provider_runtime
    root = tmp_path / 'provider-updates'
    target = root / 'codex' / '0.177.3'
    target.mkdir(parents=True)
    (target / 'marker').write_text('preserve')
    selection = {'active': {}, 'previous': {}, 'staged': {}}
    selection[field] = {'codex': '0.177.3'}
    monkeypatch.setattr(provider_runtime, 'get_status', lambda: selection)
    with pytest.raises(ValueError, match='already retained'):
        update.stage('codex', {'version': '0.177.3'}, root)
    assert (target / 'marker').read_text() == 'preserve'


def test_digest_mismatch_is_a_download_error(tmp_path):
    import httpx
    client = httpx.Client(transport=httpx.MockTransport(lambda request: httpx.Response(200, content=b'bad')))
    with client, pytest.raises(update.DownloadError, match='digest mismatch'):
        update._download(client, 'https://fixture.invalid/archive', tmp_path / 'archive', '0' * 64)


@pytest.mark.asyncio
async def test_integrity_failure_reports_download_error(monkeypatch):
    from twicc import provider_updates as service
    provider = 'codex'
    original = dict(service._state[provider])
    async def broadcast():
        pass
    def fail(*_):
        raise update.DownloadError('digest mismatch')
    monkeypatch.setattr(update, 'stage', fail)
    monkeypatch.setattr(service, '_broadcast', broadcast)
    try:
        await service._update(provider, {'version': '0.999.0'})
        assert service._state[provider]['error'] == 'download_failed'
    finally:
        service._state[provider] = original


def test_cli_version_probe_runs_in_isolated_directory(tmp_path):
    candidate = tmp_path / 'candidate'
    binary = candidate / 'claude_agent_sdk' / '_bundled' / 'claude'
    binary.parent.mkdir(parents=True)
    binary.write_text('#!/bin/sh\npwd > probe-cwd\necho "2.1.354 (Claude Code)"\n')
    binary.chmod(0o755)
    binary.with_name('claude.version').write_text('2.1.354 (Claude Code)\n')
    home = tmp_path / 'home'
    home.mkdir()
    update._check_cli_version('claude_code', '0.2.201', candidate, home)
    assert (home / 'probe-cwd').read_text().strip() == str(home)


@pytest.mark.asyncio
async def test_parallel_requests_are_serialized_without_blocking_event_loop(monkeypatch):
    import asyncio
    import time
    from django.test import AsyncRequestFactory
    from twicc import provider_updates as service
    original = {key: dict(value) for key, value in service._state.items()}
    gate = asyncio.Event()
    async def check(_):
        await gate.wait()
    async def broadcast():
        pass
    def busy():
        time.sleep(.1)
        return any(row['status'] == 'checking' for row in service._state.values())
    monkeypatch.setattr(service, '_busy', busy)
    monkeypatch.setattr(service, '_check', check)
    monkeypatch.setattr(service, '_broadcast', broadcast)
    monkeypatch.setattr(service, '_snapshot', lambda: {'providers': service._state})
    factory = AsyncRequestFactory()
    try:
        first = asyncio.create_task(service.check_view(factory.post('/'), 'claude_code'))
        second = asyncio.create_task(service.check_view(factory.post('/'), 'codex'))
        await asyncio.sleep(.02)
        assert not first.done() and not second.done()
        responses = await asyncio.gather(first, second)
        assert sorted(response.status_code for response in responses) == [202, 409]
    finally:
        gate.set()
        await asyncio.gather(*list(service._tasks))
        service._state.update(original)
