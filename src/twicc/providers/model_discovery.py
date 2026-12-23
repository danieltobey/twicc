"""Metadata-only model discovery for independently selected provider runtimes."""

import asyncio
import logging
import re

from channels.layers import get_channel_layer

from twicc.core.enums import Provider
from twicc.provider_runtime import selected_directory
from twicc.providers.helpers import ModelVersion, get_provider_helpers

logger = logging.getLogger(__name__)

_models: dict[Provider, dict[str, ModelVersion]] = {}
_tasks: dict[Provider, asyncio.Task] = {}
_SAFE_ID = re.compile(r"[a-z0-9][a-z0-9.-]{0,95}\Z")
_MAX_ROWS = 256


def discovered_models(provider: Provider | None) -> tuple[ModelVersion, ...]:
    if provider is None:
        return ()
    return tuple(_models.get(provider, {}).values())


def find_discovered_model(provider: Provider | None, identifier: str) -> ModelVersion | None:
    if provider is None:
        return None
    return _models.get(provider, {}).get(identifier)


def _known_ids(provider: Provider) -> set[str]:
    helpers = get_provider_helpers(provider)
    return {value for row in helpers.MODEL_VERSIONS for value in
            (row.full_name, helpers.selected_model_value(row), f"{row.model}-{row.version}")}


def _label(value: object, fallback: str) -> str:
    """Provider labels are optional. Never put multiline or control text in a picker."""
    if isinstance(value, str) and 0 < len(value) <= 96 and value.isprintable() and value.strip():
        return value.strip()
    return fallback


def _efforts(provider: Provider, values: list) -> tuple[str, ...]:
    accepted = {value for value in values if isinstance(value, str)}
    return tuple(value for value in get_provider_helpers(provider).get_agent_settings_choices()["effort"]
                 if value in accepted)


def _new_model(provider: Provider, identifier: str, label: str, extra, rank: int) -> ModelVersion:
    # Dynamic entries do not acquire a strength rank or participate in bundled fallback.
    return ModelVersion(provider, identifier, "", identifier, None, None, False, extra, -rank,
                        discovered=True, display_name=label)


def claude_models(info: object) -> dict[str, ModelVersion]:
    from .claude_code.constants import ClaudeCodeModelExtra

    provider = Provider.CLAUDE_CODE
    listing = info.get("models") if isinstance(info, dict) else None
    if not isinstance(listing, list):
        return {}
    known = _known_ids(provider)
    result = {}
    for row in listing[:_MAX_ROWS]:
        if not isinstance(row, dict):
            continue
        identifier = row.get("resolvedModel")
        if (not isinstance(identifier, str) or not identifier.startswith("claude-") or not _SAFE_ID.fullmatch(identifier)
                or identifier in known or identifier in result):
            continue
        # The existing Claude picker and launcher need an effort and adaptive thinking.
        levels = row.get("supportedEffortLevels")
        if row.get("supportsEffort") is not True or row.get("supportsAdaptiveThinking") is not True or not isinstance(levels, list):
            continue
        efforts = _efforts(provider, levels)
        if not efforts:
            continue
        extra = ClaudeCodeModelExtra(
            supports_1m=False, supports_effort_xhigh="xhigh" in efforts, supports_effort_max="max" in efforts,
            supports_fast=False, supports_permission_auto=row.get("supportsAutoMode") is True,
            supports_highres_images=False, supports_thinking_disabled=row.get("supportsThinkingOff") is True,
            effort_levels=efforts,
        )
        # Claude's displayName (e.g. "Opus") is commonly a floating alias. The
        # resolved SDK id identifies the new exact pin unambiguously.
        result[identifier] = _new_model(provider, identifier, identifier, extra, len(result) + 1)
    return result


def codex_models(info: object, catalog: object) -> dict[str, ModelVersion]:
    from .codex.constants import CodexModelExtra, ULTRA_EFFORT_TEMPORARILY_DISABLED

    provider = Provider.CODEX
    listing = info.get("data") if isinstance(info, dict) else None
    installed = catalog.get("models") if isinstance(catalog, dict) else None
    if not isinstance(listing, list) or not isinstance(installed, list):
        return {}
    entries = {row["slug"]: row for row in installed if isinstance(row, dict) and isinstance(row.get("slug"), str)}
    known = _known_ids(provider)
    result = {}
    for row in listing[:_MAX_ROWS]:
        if not isinstance(row, dict) or row.get("hidden") is not False:
            continue
        identifier = row.get("model")
        if (not isinstance(identifier, str) or not _SAFE_ID.fullmatch(identifier)
                or identifier in known or identifier in result or identifier not in entries):
            continue
        window = entries[identifier].get("context_window")
        if type(window) is not int or not 0 < window <= 2_147_483_647:
            continue
        levels = row.get("supportedReasoningEfforts")
        if not isinstance(levels, list):
            continue
        efforts = _efforts(provider, [item.get("reasoningEffort") for item in levels if isinstance(item, dict)])
        if ULTRA_EFFORT_TEMPORARILY_DISABLED:
            efforts = tuple(value for value in efforts if value != "ultra")
        if not efforts:
            continue
        service_tiers = row.get("serviceTiers")
        extra = CodexModelExtra(
            supports_effort_max="max" in efforts, supports_effort_ultra="ultra" in efforts,
            supports_fast=isinstance(service_tiers, list) and any(
                isinstance(tier, dict) and tier.get("id") == "priority" for tier in service_tiers),
            context_window=window, effort_levels=efforts,
        )
        label = _label(row.get("displayName"), identifier)
        result[identifier] = _new_model(provider, identifier, label, extra, len(result) + 1)
    return result


async def _probe_claude() -> dict[str, ModelVersion]:
    from claude_agent_sdk import ClaudeSDKClient

    from .claude_code.hermetic import hermetic_client_options

    options = await asyncio.to_thread(hermetic_client_options, model="haiku")
    options.settings = '{"disableAllHooks":true}'
    client = ClaudeSDKClient(options=options)
    try:
        await client.connect()
        return claude_models(await client.get_server_info())
    finally:
        await client.disconnect()


async def _probe_codex() -> dict[str, ModelVersion]:
    import orjson

    from twicc.blocking_waits import CODEX_WAITS

    from .codex.bin import codex_binary_path, make_codex_config
    from .codex.hermetic import process_overrides
    from .codex.interactive_catalog import ensure_catalog
    from .codex.sdk_wrappers import TwiccAsyncCodex
    from .hermetic import hermetic_cwd

    # Make the client see the same catalogue as interactive agents, including
    # TwiCC's removal of async question tools. This process never starts a turn.
    path = await CODEX_WAITS.run(ensure_catalog, codex_binary_path())
    cwd = await asyncio.to_thread(hermetic_cwd)
    config = await make_codex_config(cwd=str(cwd), config_overrides=process_overrides(path))
    client = TwiccAsyncCodex(config=config)
    try:
        await client._ensure_initialized()
        listing = await client._client.model_list(include_hidden=False)
    finally:
        await client.close()
    catalog = await CODEX_WAITS.run(lambda: orjson.loads(path.read_bytes()))
    return codex_models(listing.model_dump(mode="json", by_alias=True), catalog)


def registry_frame(provider: Provider) -> dict:
    return {
        "type": "provider_model_registry", "provider": provider.value,
        "model_registry": get_provider_helpers(provider).serialize_model_registry(include_ui_messages=True),
    }


async def _publish(provider: Provider, rows: dict[str, ModelVersion]) -> None:
    if rows == _models.get(provider, {}):
        return
    _models[provider] = rows
    if layer := get_channel_layer():
        await layer.group_send("updates", {"type": "broadcast", "data": registry_frame(provider)})


async def _discover(provider: Provider) -> None:
    try:
        async with asyncio.timeout(20):
            rows = await (_probe_claude() if provider == Provider.CLAUDE_CODE else _probe_codex())
        await _publish(provider, rows)
    except Exception:
        logger.debug("Could not discover %s models; keeping the last catalogue", provider.value, exc_info=True)


async def note_model_auth(provider: Provider, authenticated: bool) -> None:
    """Called only on auth transitions and explicit rechecks. The bundled registry covers bundled installs."""
    if selected_directory(provider.value) is None:
        return
    task = _tasks.get(provider)
    if not authenticated:
        if task and not task.done():
            task.cancel()
        await _publish(provider, {})
    elif not task or task.done() or task.cancelling():
        _tasks[provider] = asyncio.create_task(_discover(provider), name=f"discover-{provider.value}-models")
