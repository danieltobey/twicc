"""Discovery uses runtime metadata, then keeps exact new model pins additive."""

import asyncio
from pathlib import Path
from types import SimpleNamespace

import orjson
import pytest

from twicc.core.enums import Provider
from twicc.providers import model_discovery as discovery
from twicc.providers.helpers import AgentSettings, get_provider_helpers


def claude_row(model="claude-opus-9-1", **kwargs):
    return {"value": "opus", "resolvedModel": model, "displayName": "Opus",
            "supportsAdaptiveThinking": True, "supportsEffort": True,
            "supportedEffortLevels": ["low", "medium", "high", "future"], **kwargs}


def codex_row(model="gpt-9.1-example", **kwargs):
    return {"id": "catalog-id", "model": model, "displayName": "Example", "hidden": False,
            "supportedReasoningEfforts": [{"reasoningEffort": effort} for effort in ("medium", "high", "ultra")],
            **kwargs}


@pytest.fixture(autouse=True)
def isolated_catalog(monkeypatch):
    monkeypatch.setattr(discovery, "_models", {})
    monkeypatch.setattr(discovery, "_tasks", {})


def test_claude_only_adds_verified_exact_models_and_keeps_the_existing_alias():
    provider = Provider.CLAUDE_CODE
    helpers = get_provider_helpers(provider)
    bundled = helpers.serialize_model_registry()
    existing = helpers.find_model("opus").full_name
    rows = discovery.claude_models({"models": [claude_row(), claude_row(existing, supportsThinkingOff=True),
        claude_row("claude-theory-9", supportsEffort=False), claude_row("claude-theory-8", supportsAdaptiveThinking=False),
        claude_row("claude-theory-7", supportedEffortLevels=["future"]), claude_row("https://example.test/model"),
        {"displayName": "Only an alias", "value": "new-alias"}]})
    assert list(rows) == ["claude-opus-9-1"]
    discovery._models[provider] = rows
    combined = helpers.serialize_model_registry()
    assert combined[:-1] == bundled
    assert helpers.find_model("opus").full_name == existing
    new = combined[-1]
    assert new["selected_model"] == new["full_name"] == "claude-opus-9-1"
    assert new["release_date"] is None and not new["latest"]
    assert new["provider_extra"]["effort_levels"] == ("low", "medium", "high")
    adjusted = helpers.enforce_agent_settings_consistency(AgentSettings(
        selected_model=new["selected_model"], effort="xhigh", fast_mode=True, context_max=1_000_000,
        thinking_enabled=False, permission_mode="auto",
    ))
    assert (adjusted.effort, adjusted.fast_mode, adjusted.context_max) == ("low", False, 200_000)
    assert adjusted.thinking_enabled is True and adjusted.permission_mode == "default"
    assert helpers.resolve_sdk_model(adjusted.selected_model, 1_000_000) == "claude-opus-9-1"


def test_codex_joins_visible_models_to_the_interactive_catalog_and_keeps_ultra_off():
    provider = Provider.CODEX
    helpers = get_provider_helpers(provider)
    existing = helpers.resolve_sdk_model("gpt-sol")
    rows = discovery.codex_models({"data": [codex_row(), codex_row("gpt-unverified"),
        codex_row("gpt-internal", hidden=True), codex_row(existing), codex_row("gpt-bad-window"),
        codex_row("gpt-confirmed-p", serviceTiers=[{"id": "priority"}])]}, {"models": [
        {"slug": "gpt-9.1-example", "context_window": 333_000},
        {"slug": "gpt-internal", "context_window": 500_000},
        {"slug": "gpt-bad-window", "context_window": True},
        {"slug": existing, "context_window": 694_000},
        {"slug": "gpt-confirmed-p", "context_window": 420_000},
    ]})
    assert list(rows) == ["gpt-9.1-example", "gpt-confirmed-p"]
    discovery._models[provider] = rows
    entry = next(row for row in helpers.serialize_model_registry() if row.get("discovered"))
    assert entry["selected_model"] == "gpt-9.1-example"
    assert entry["display_name"] == "Example"
    assert entry["provider_extra"]["context_window"] == 333_000
    assert entry["provider_extra"]["effort_levels"] == ("medium", "high")
    assert not entry["provider_extra"]["supports_effort_ultra"]
    assert not entry["provider_extra"]["supports_fast"]
    assert helpers.selected_model_supports_fast("gpt-confirmed-p")
    assert helpers.selected_model_context_window("gpt-sol") == 500_000
    assert helpers.resolve_sdk_model("gpt-sol") == existing
    adjusted = helpers.enforce_agent_settings_consistency(AgentSettings(
        selected_model="gpt-9.1-example", context_max=500_000, effort="max", fast_mode=True,
    ))
    assert (adjusted.context_max, adjusted.effort, adjusted.fast_mode) == (333_000, "medium", False)
    assert helpers.resolve_sdk_model(adjusted.selected_model) == "gpt-9.1-example"


@pytest.mark.parametrize("provider", (Provider.CLAUDE_CODE, Provider.CODEX))
@pytest.mark.asyncio
async def test_only_active_selected_runtime_starts_a_probe_and_reconnect_matches_the_broadcast(monkeypatch, provider):
    release = asyncio.Event()
    emitted = []
    calls = []

    class ChannelLayer:
        async def group_send(self, group, message):
            emitted.append((group, message["data"]))

    async def probe():
        calls.append(provider)
        await release.wait()
        if provider == Provider.CLAUDE_CODE:
            return discovery.claude_models({"models": [claude_row()]})
        return discovery.codex_models({"data": [codex_row()]}, {"models": [{"slug": "gpt-9.1-example", "context_window": 333_000}]})

    monkeypatch.setattr(discovery, "get_channel_layer", ChannelLayer)
    monkeypatch.setattr(discovery, "_probe_claude" if provider == Provider.CLAUDE_CODE else "_probe_codex", probe)
    monkeypatch.setattr(discovery, "selected_directory", lambda _: None)
    await discovery.note_model_auth(provider, True)
    assert not discovery._tasks

    monkeypatch.setattr(discovery, "selected_directory", lambda _: Path("/fixture/version"))
    await discovery.note_model_auth(provider, False)
    assert not discovery._tasks
    await discovery.note_model_auth(provider, True)
    await discovery.note_model_auth(provider, True)
    release.set()
    await discovery._tasks[provider]
    assert calls == [provider]
    assert emitted == [("updates", discovery.registry_frame(provider))]
    assert any(row.get("discovered") for row in emitted[0][1]["model_registry"])
    await discovery.note_model_auth(provider, False)
    assert not any(row.get("discovered") for row in emitted[-1][1]["model_registry"])


@pytest.mark.asyncio
async def test_claude_probe_opens_only_a_metadata_connection(monkeypatch):
    import claude_agent_sdk
    from twicc.providers.claude_code import hermetic

    calls = []
    options = SimpleNamespace(settings=None, tools=[], strict_mcp_config=True)

    class ClaudeClient:
        def __init__(self, options):
            assert options.tools == [] and options.strict_mcp_config
            assert orjson.loads(options.settings) == {"disableAllHooks": True}

        async def connect(self):
            calls.append("connect")

        async def get_server_info(self):
            calls.append("catalogue")
            return {"models": [claude_row()]}

        async def disconnect(self):
            calls.append("disconnect")

    monkeypatch.setattr(hermetic, "hermetic_client_options", lambda *, model: options)
    monkeypatch.setattr(claude_agent_sdk, "ClaudeSDKClient", ClaudeClient)
    assert list(await discovery._probe_claude()) == ["claude-opus-9-1"]
    assert calls == ["connect", "catalogue", "disconnect"]


@pytest.mark.asyncio
async def test_codex_probe_lists_only_models_in_the_filtered_catalog(monkeypatch, tmp_path):
    from twicc.providers import hermetic
    from twicc.providers.codex import bin, interactive_catalog, sdk_wrappers

    calls = []
    catalog = tmp_path / "interactive.json"
    catalog.write_bytes(orjson.dumps({"models": [{"slug": "gpt-9.1-example", "context_window": 333_000}]}))

    async def config(**kwargs):
        assert kwargs["cwd"] == str(tmp_path)
        assert f'model_catalog_json="{catalog}"' in kwargs["config_overrides"]

    class CodexClient:
        def __init__(self, config):
            self._client = self

        async def _ensure_initialized(self):
            calls.append("connect")

        async def model_list(self, *, include_hidden):
            calls.append("model/list")
            assert not include_hidden
            return SimpleNamespace(model_dump=lambda **kwargs: {"data": [codex_row()]})

        async def close(self):
            calls.append("close")

    monkeypatch.setattr(hermetic, "hermetic_cwd", lambda: tmp_path)
    monkeypatch.setattr(bin, "codex_binary_path", lambda: tmp_path / "binary")
    monkeypatch.setattr(bin, "make_codex_config", config)
    monkeypatch.setattr(interactive_catalog, "ensure_catalog", lambda path: catalog)
    monkeypatch.setattr(sdk_wrappers, "TwiccAsyncCodex", CodexClient)
    assert list(await discovery._probe_codex()) == ["gpt-9.1-example"]
    assert calls == ["connect", "model/list", "close"]
