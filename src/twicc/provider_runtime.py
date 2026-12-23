"""Select complete SDK packages before import. Only the server may promote a staged pair."""
from __future__ import annotations

from importlib.machinery import SourceFileLoader
from importlib.util import spec_from_file_location
import os
from pathlib import Path
import re
import sys
import threading

from twicc.paths import get_data_dir

_PACKAGES = {"claude_code": "claude_agent_sdk", "codex": "openai_codex"}
_lock = threading.RLock()
_selected: dict[str, Path] = {}
_wake = None


def _root():
    return get_data_dir().resolve() / "provider-updates"


def _directory(provider, version):
    if provider not in _PACKAGES or not isinstance(version, str) or not re.fullmatch(r"[0-9]+(?:\.[0-9]+){2}", version):
        raise ValueError("Invalid provider selection")
    return _root() / provider / version


def selected_directory(provider):
    return _selected.get(provider)


def get_status():
    import orjson

    with _lock:
        try:
            status = orjson.loads((_root() / "selection.json").read_bytes())
        except FileNotFoundError:
            return dict(active={}, previous={}, staged={}, state="idle", error=None)
        for field in ("active", "previous", "staged"):
            for provider, version in status[field].items():
                _directory(provider, version)
        return status


def _save(status):
    import orjson

    root = _root()
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    temp = root / ".selection.tmp"
    with temp.open("wb") as out:
        out.write(orjson.dumps(status))
        out.flush()
        os.fsync(out.fileno())
    temp.replace(root / "selection.json")
    fd = os.open(root, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)
    wake = _wake
    if wake:
        wake()


def _validate(provider, version, path):
    from importlib.metadata import Distribution

    _directory(provider, version)
    if path.resolve() != path or not (path / _PACKAGES[provider] / "__init__.py").is_file():
        raise ValueError("Invalid SDK directory")
    if provider == "claude_code":
        metadata = path / f"claude_agent_sdk-{version}.dist-info"
        if Distribution.at(metadata).version != version:
            raise ValueError("Claude SDK metadata mismatch")
        binaries = ["claude_agent_sdk/_bundled/claude"]
    else:
        binaries = ["codex_cli_bin/bin/codex", "codex_cli_bin/codex-path/rg"]
    for binary in binaries:
        file = path / binary
        if not file.is_file() or not os.access(file, os.X_OK) or file.resolve() != file:
            raise ValueError("Missing provider executable")


_BUSY = {"waiting", "manual_restart", "restarting", "activating"}


def _stage(status, pair):
    if status["state"] in _BUSY:
        raise RuntimeError("Another provider update is pending")
    if pair == status["active"]:
        raise ValueError("Already active")
    status.update(staged=pair, state="waiting", error=None)
    _save(status)


def stage_candidate(provider: str, version: str, path: Path) -> None:
    if path.resolve() != _directory(provider, version):
        raise ValueError("Unexpected provider installation path")
    _validate(provider, version, path.resolve())
    with _lock:
        status = get_status()
        _stage(status, {**status["active"], provider: version})


def stage_rollback():
    with _lock:
        status = get_status()
        _stage(status, status["previous"])


def cancel_candidate():
    with _lock:
        status = get_status()
        if status["state"] not in {"waiting", "manual_restart"}:
            raise RuntimeError("No cancellable update")
        status.update(staged={}, state="idle", error=None)
        _save(status)


def transition(expected, state, error=None):
    with _lock:
        status = get_status()
        if status["state"] != expected:
            return False
        status.update(state=state, error=error)
        if state == "success":
            status.update(previous=status["active"], active=status["staged"])
        if state in {"success", "failed"}:
            status["staged"] = {}
        _save(status)
        return True


class _SourceOnly(SourceFileLoader):
    def get_code(self, fullname):
        return self.source_to_code(self.get_data(self.path), self.path)


class _SDKFinder:
    """Map just the selected Python SDKs. Never search host paths for a missing child."""

    def find_spec(self, fullname, path=None, target=None):
        name, _, suffix = fullname.partition(".")
        for provider, root in _selected.items():
            if name != _PACKAGES[provider]:
                continue
            package = root / name
            folder = package.joinpath(*suffix.split(".")) if suffix else package
            source = folder / "__init__.py"
            if suffix and not source.is_file():
                source = folder.with_suffix(".py")
            if not source.is_file() or source.resolve() != source or not source.is_relative_to(package):
                raise ModuleNotFoundError(f"Missing selected SDK module {fullname}", name=fullname)
            return spec_from_file_location(fullname, source, loader=_SourceOnly(fullname, str(source)))
        return None


_finder = _SDKFinder()


def _select(directories):
    if any(name in sys.modules for name in _PACKAGES.values()):
        raise RuntimeError("Provider SDK imported before runtime selection")
    _selected.clear()
    _selected.update(directories)
    if directories and _finder not in sys.meta_path:
        sys.meta_path.insert(0, _finder)


def bootstrap():
    # CLI tools and spawned compute workers use the same immutable selection.
    if not (_root() / "selection.json").is_file():
        return
    status = get_status()
    activating_child = status["state"] == "activating" and os.environ.get("TWICC_ACTIVATING")
    pair = status["staged"] if activating_child else status["active"]
    if pair:
        _select({key: _directory(key, version) for key, version in pair.items()})


def _probe(directories):
    import subprocess
    import tempfile
    import orjson

    # No user settings, agent credentials, PATH lookups, migrations or provider calls.
    with tempfile.TemporaryDirectory() as home:
        env = {"HOME": home, "TWICC_DATA_DIR": home, "PATH": os.defpath}
        result = subprocess.run(
            [sys.executable, "-I", "-B", "-c", """
import sys, orjson
from pathlib import Path
from twicc import provider_runtime
provider_runtime._select({k: Path(v) for k,v in orjson.loads(sys.argv[1]).items()})
import django
django.setup()
import twicc.cli.run
from twicc.asgi import application
from twicc.agent.registry import AgentManagerRegistry
from twicc.providers.claude_code import compute, hermetic, title_control
from twicc.providers.codex import compute, hermetic, sdk_wrappers
""", orjson.dumps({key: str(path) for key, path in directories.items()}).decode()],
            cwd=home, env=env, timeout=15, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        if result.returncode:
            raise RuntimeError("Provider adapter import failed")


def probe_candidate(provider: str, version: str, path: Path) -> None:
    _validate(provider, version, path)
    _probe({**_selected, provider: path})


def prepare_boot():
    """Called only by the instance lock holder, before Django or either SDK."""
    status = get_status()
    if status["state"] not in _BUSY:
        return
    active = {key: _directory(key, version) for key, version in status["active"].items()}
    try:
        if status["state"] == "activating":
            raise RuntimeError("Interrupted activation")
        target = {key: _directory(key, version) for key, version in status["staged"].items()}
        import tempfile
        from twicc.provider_update_download import _check_cli_version

        with tempfile.TemporaryDirectory() as home:
            for provider, directory in target.items():
                version = status["staged"][provider]
                _validate(provider, version, directory)
                if active.get(provider) != directory:
                    _check_cli_version(provider, version, directory, home)
        _probe(target)
        _select(target)
        transition(status["state"], "activating")
        os.environ["TWICC_ACTIVATING"] = "1"
    except Exception:
        transition(status["state"], "failed", "activation_failed")
        if active != _selected:
            _select(active)
