"""Discover and stage provider releases without modifying the running installation."""
from __future__ import annotations

import hashlib
from importlib.metadata import Distribution, PackageNotFoundError, version as installed_version
import os
from pathlib import Path, PurePosixPath
import shutil
import subprocess
import sys
import tarfile
import tempfile
import tomllib
import zipfile

import httpx
import orjson
from packaging.tags import sys_tags
from packaging.requirements import Requirement
from packaging.specifiers import InvalidSpecifier, SpecifierSet
from packaging.utils import parse_wheel_filename
from packaging.version import InvalidVersion, Version

from twicc.outbound_tls import shared_ssl_context

PYPI_URL = 'https://pypi.org/pypi/claude-agent-sdk/json'
GITHUB_URL = 'https://api.github.com/repos/openai/codex/releases?per_page=50'
MAX_ARCHIVE = 512 * 1024 * 1024
MAX_EXTRACTED = 1024 * 1024 * 1024


class DownloadError(Exception):
    """A download was incomplete, oversized, or failed integrity verification."""


def _stable(value):
    try:
        version = Version(value)
    except InvalidVersion:
        return None
    return None if version.is_prerelease or version.is_devrelease else version


def _claude_release(data):
    compatible = set(sys_tags())
    releases = []
    for name, files in data.get('releases', {}).items():
        version = _stable(name)
        if version is None:
            continue
        for item in files:
            if item.get('yanked') or item.get('packagetype') != 'bdist_wheel':
                continue
            try:
                if item.get('requires_python') and Version('.'.join(map(str, sys.version_info[:3]))) not in SpecifierSet(item['requires_python']):
                    continue
            except InvalidSpecifier:
                continue
            try:
                _, wheel_version, _, tags = parse_wheel_filename(item['filename'])
            except (KeyError, ValueError):
                continue
            sha = item.get('digests', {}).get('sha256')
            url = item.get('url', '')
            if wheel_version == version and compatible.intersection(tags) and sha and url.startswith('https://files.pythonhosted.org/'):
                releases.append((version, {'version': name, 'url': url, 'sha256': sha}))
    if not releases:
        raise ValueError('No compatible Claude SDK release')
    return max(releases, key=lambda entry: entry[0])[1]


def _codex_release(data):
    from twicc.providers.codex.runtime import _platform_tag
    platform = _platform_tag()
    releases = []
    for item in data:
        tag = item.get('tag_name', '')
        version = _stable(tag.removeprefix('rust-v')) if tag.startswith('rust-v') else None
        if version is None or item.get('draft') or item.get('prerelease'):
            continue
        name = f'openai_codex_cli_bin-{version}-py3-none-{platform}.whl'
        url = f'https://github.com/openai/codex/releases/download/{tag}/{name}'
        for asset in item.get('assets', []):
            if asset.get('name') == name and asset.get('browser_download_url') == url:
                digest = asset.get('digest') or ''
                releases.append((version, {'version': str(version), 'url': url,
                    'sha256': digest.removeprefix('sha256:') if digest.startswith('sha256:') else None,
                    'source_url': f'https://codeload.github.com/openai/codex/tar.gz/refs/tags/{tag}'}))
    if not releases:
        raise ValueError('No compatible Codex release')
    return max(releases, key=lambda entry: entry[0])[1]


async def discover(provider):
    url = PYPI_URL if provider == 'claude_code' else GITHUB_URL if provider == 'codex' else None
    if not url:
        raise ValueError('Unknown provider')
    async with httpx.AsyncClient(timeout=15, follow_redirects=True, verify=shared_ssl_context()) as client:
        response = await client.get(url, headers={'Accept': 'application/json'})
        response.raise_for_status()
        data = orjson.loads(response.content)
    return _claude_release(data) if provider == 'claude_code' else _codex_release(data)


def _download(client, url, target, digest=None):
    sha = hashlib.sha256()
    size = 0
    with client.stream('GET', url) as response:
        response.raise_for_status()
        with target.open('wb') as out:
            for chunk in response.iter_bytes():
                size += len(chunk)
                if size > MAX_ARCHIVE:
                    raise DownloadError('Provider download exceeds size limit')
                sha.update(chunk)
                out.write(chunk)
    if digest and sha.hexdigest() != digest:
        raise DownloadError('Provider download digest mismatch')


def _safe_path(name):
    path = PurePosixPath(name)
    if path.is_absolute() or '..' in path.parts or '\\' in name or not path.parts:
        raise ValueError('Unsafe archive path')
    return path


def _wheel_extract(source, target, allowed):
    size = 0
    with zipfile.ZipFile(source) as archive:
        for entry in archive.infolist():
            path = _safe_path(entry.filename)
            if not allowed(path.parts[0]):
                continue
            if (entry.external_attr >> 16) & 0o170000 == 0o120000:
                raise ValueError('Archive links are not supported')
            size += entry.file_size
            if size > MAX_EXTRACTED:
                raise ValueError('Provider archive exceeds size limit')
            dest = target.joinpath(*path.parts)
            if entry.is_dir():
                dest.mkdir(parents=True, exist_ok=True)
            else:
                dest.parent.mkdir(parents=True, exist_ok=True)
                with archive.open(entry) as src, dest.open('wb') as dst:
                    shutil.copyfileobj(src, dst)


def _codex_source_extract(source, target):
    size = 0
    count = 0
    with tarfile.open(source, 'r:gz') as archive:
        for entry in archive:
            path = _safe_path(entry.name)
            parts = path.parts
            if len(parts) == 4 and parts[1:] == ('sdk', 'python', 'pyproject.toml'):
                if not entry.isfile() or entry.size > 256 * 1024:
                    raise ValueError('Invalid Codex SDK metadata')
                with archive.extractfile(entry) as src:
                    (target / 'codex-sdk-pyproject.toml').write_bytes(src.read())
                continue
            if len(parts) < 6 or parts[1:5] != ('sdk', 'python', 'src', 'openai_codex'):
                continue
            if not (entry.isfile() or entry.isdir()):
                raise ValueError('Source archive links are not supported')
            size += entry.size
            if size > MAX_EXTRACTED:
                raise ValueError('Provider source exceeds size limit')
            dest = target.joinpath('openai_codex', *parts[5:])
            if entry.isdir():
                dest.mkdir(parents=True, exist_ok=True)
            else:
                count += 1
                dest.parent.mkdir(parents=True, exist_ok=True)
                with archive.extractfile(entry) as src, dest.open('wb') as dst:
                    shutil.copyfileobj(src, dst)
    if not count:
        raise ValueError('Codex SDK missing from source archive')


def _check_claude_dependencies(candidate):
    metadata = list(candidate.glob('claude_agent_sdk-*.dist-info'))
    if len(metadata) != 1:
        raise ValueError('Claude SDK metadata missing or ambiguous')
    _check_requirements(Distribution.at(metadata[0]).requires or ())


def _check_requirements(requirements):
    for raw in requirements:
        requirement = Requirement(raw)
        if requirement.marker and not requirement.marker.evaluate():
            continue
        if requirement.name.lower().replace('_', '-') == 'openai-codex-cli-bin':
            continue  # The paired CLI is staged separately from the same release.
        try:
            current = installed_version(requirement.name)
        except PackageNotFoundError:
            raise ValueError('Provider SDK requires a missing shared dependency') from None
        if current not in requirement.specifier:
            raise ValueError('Provider SDK requires an incompatible shared dependency')


def _check_codex_dependencies(candidate):
    try:
        project = tomllib.loads((candidate / 'codex-sdk-pyproject.toml').read_text())['project']
        python = project.get('requires-python')
        if python and Version('.'.join(map(str, sys.version_info[:3]))) not in SpecifierSet(python):
            raise ValueError('Codex SDK requires a different Python version')
        _check_requirements(project['dependencies'])
    except (OSError, KeyError, TypeError, tomllib.TOMLDecodeError) as exc:
        raise ValueError('Invalid Codex SDK dependency metadata') from exc


def _check_cli_version(provider, version, candidate, home):
    binary = (candidate / 'claude_agent_sdk' / '_bundled' / 'claude' if provider == 'claude_code'
              else candidate / 'codex_cli_bin' / 'bin' / 'codex')
    if not binary.is_file():
        raise ValueError('Provider CLI missing')
    env = {'HOME': str(home), 'CLAUDE_CONFIG_DIR': str(home), 'CODEX_HOME': str(home),
           'PATH': os.defpath}
    output = subprocess.run([str(binary), '--version'], capture_output=True, text=True,
                            timeout=15, check=True, env=env, cwd=home)
    if provider == 'claude_code':
        record = binary.with_name('claude.version')
        if not record.is_file() or output.stdout.strip() != record.read_text().strip():
            raise ValueError('Claude CLI version mismatch')
    elif output.stdout.strip() != f'codex-cli {version}':
        raise ValueError('Codex CLI version mismatch')


def _check_cli(provider, version, candidate, home):
    _check_cli_version(provider, version, candidate, home)
    if provider == 'codex':
        binary = candidate / 'codex_cli_bin' / 'bin' / 'codex'
        env = {'HOME': str(home), 'CLAUDE_CONFIG_DIR': str(home), 'CODEX_HOME': str(home),
               'PATH': os.defpath}
        from twicc.providers.codex.credentials import _REFRESH_MODEL
        from twicc.providers.codex.hermetic_catalog import catalog_problem, transform_entry
        from twicc.providers.codex.interactive_catalog import transform_catalog
        from twicc.providers.codex.title_suggest import TITLE_MODEL

        result = subprocess.run([str(binary), 'debug', 'models', '--bundled'], capture_output=True,
                                timeout=20, check=True, env=env, cwd=home)
        catalog = orjson.loads(result.stdout)
        transform_catalog(catalog)
        for model in {_REFRESH_MODEL, TITLE_MODEL}:
            entries = [item for item in catalog['models'] if item.get('slug') == model]
            if len(entries) != 1:
                raise ValueError('Required Codex model missing from bundled catalogue')
            for variant in ('production', 'neutral'):
                transformed = transform_entry(entries[0], variant=variant)
                if catalog_problem({'models': [transformed]}, model=model, variant=variant):
                    raise ValueError('Codex hermetic catalogue is incompatible')


def stage(provider, release, root):
    """Download and smoke-check a release in scratch, then publish its version directory."""
    from twicc import provider_runtime
    from twicc.provider_runtime import probe_candidate, stage_candidate
    from twicc.providers.codex.runtime import _EXECUTABLES

    version = release['version']
    if _stable(version) is None or str(Version(version)) != version:
        raise ValueError('Invalid provider version')
    root = Path(root).resolve()
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    root = root / provider
    root.mkdir(mode=0o700, exist_ok=True)
    target = root / version

    def referenced():
        status = provider_runtime.get_status()
        return any(status.get(field, {}).get(provider) == version
                   for field in ('active', 'previous', 'staged'))

    with provider_runtime._lock:
        if referenced():
            raise ValueError('Provider version is already retained')
    with tempfile.TemporaryDirectory(prefix='.download-', dir=root) as temporary:
        temp = Path(temporary)
        candidate = temp / 'candidate'
        candidate.mkdir()
        with httpx.Client(timeout=60, follow_redirects=True, verify=shared_ssl_context()) as client:
            wheel = temp / 'runtime.whl'
            _download(client, release['url'], wheel, release.get('sha256'))
            if provider == 'claude_code':
                _wheel_extract(wheel, candidate, lambda name: name == 'claude_agent_sdk' or name.endswith('.dist-info'))
                _check_claude_dependencies(candidate)
                binary = candidate / 'claude_agent_sdk' / '_bundled' / 'claude'
            elif provider == 'codex':
                _wheel_extract(wheel, candidate, lambda name: name == 'codex_cli_bin')
                source = temp / 'source.tar.gz'
                _download(client, release['source_url'], source)
                _codex_source_extract(source, candidate)
                _check_codex_dependencies(candidate)
                for name in _EXECUTABLES:
                    path = candidate / name
                    if path.is_file():
                        path.chmod(0o755)
                binary = candidate / 'codex_cli_bin' / 'bin' / 'codex'
            else:
                raise ValueError('Unknown provider')
        if not binary.is_file():
            raise ValueError('Provider CLI missing')
        binary.chmod(0o755)
        _check_cli(provider, version, candidate, temp)
        probe_candidate(provider, version, candidate)
        # Import probes may create bytecode. Published artifacts contain source only.
        for path in candidate.rglob('__pycache__'):
            shutil.rmtree(path)
        # Recheck under the same lock used by selection. Never rename a path
        # referenced by the active, previous or staged pair. Refresh even an
        # apparently complete inactive directory against current metadata.
        with provider_runtime._lock:
            if referenced():
                raise ValueError('Provider version is already retained')
            if target.exists() or target.is_symlink():
                target.rename(temp / 'old-candidate')
            candidate.rename(target)
            # A failure after selection was persisted must not remove target.
            stage_candidate(provider, version, target)
