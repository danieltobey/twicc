"""The SDK model string must be one the CLI accepts on a live model switch.

The CLI refuses ``set_model('haiku[1m]')``: the ``haiku`` setting switches
models in plan mode and "has no 1M form". The model's full name with the
suffix (``claude-haiku-5-5[1m]``) is accepted, at start and on a live switch.
Other latest aliases keep their ``[1m]`` form (``sonnet[1m]`` is accepted).
"""

import pytest

from twicc.core.enums import Provider
from twicc.providers.helpers import AgentSettings, get_provider_helpers

ONE_M = 1_000_000
STANDARD = 200_000


@pytest.fixture
def helpers():
    return get_provider_helpers(Provider.CLAUDE_CODE)


def test_haiku_with_1m_goes_out_under_its_full_name(helpers):
    haiku = helpers.find_model("haiku")
    assert haiku is not None and haiku.latest and haiku.provider_extra.supports_1m

    assert helpers.resolve_sdk_model("haiku", ONE_M) == f"{haiku.full_name}[1m]"


def test_haiku_without_1m_keeps_its_alias(helpers):
    assert helpers.resolve_sdk_model("haiku", STANDARD) == "haiku"


@pytest.mark.parametrize("alias", ["sonnet", "opus"])
def test_other_latest_aliases_keep_their_1m_form(helpers, alias):
    assert helpers.resolve_sdk_model(alias, ONE_M) == f"{alias}[1m]"


@pytest.mark.parametrize("family", ["opus", "sonnet"])
def test_claude_56_registry_preserves_pinned_55(helpers, family):
    registry = {row["selected_model"]: row for row in helpers.serialize_model_registry()}
    latest = registry[family]
    previous = registry[f"{family}-5.5"]

    assert latest["latest"] and latest["enabled"]
    assert latest["version"] == "5.6"
    assert latest["full_name"] == f"claude-{family}-5-6"
    assert latest["release_date"] == "2026-12-21"
    assert latest["weight"] > previous["weight"]
    assert latest["provider_extra"] == {
        "supports_1m": True,
        "supports_effort_xhigh": True,
        "supports_effort_max": True,
        "supports_fast": False,
        "supports_permission_auto": True,
        "supports_highres_images": True,
        "supports_thinking_disabled": False,
    }

    assert not previous["latest"] and previous["enabled"]
    assert previous["version"] == "5.5"
    assert previous["provider_extra"]["supports_fast"] is (family == "opus")
    assert helpers.resolve_sdk_model(f"{family}-5.5", STANDARD) == f"claude-{family}-5-5"
    assert helpers.resolve_sdk_model(f"{family}-5.5", ONE_M) == f"claude-{family}-5-5[1m]"


@pytest.mark.parametrize("family", ["opus", "sonnet"])
def test_claude_56_settings_force_thinking_and_clear_fast(helpers, family):
    settings = AgentSettings(
        selected_model=family, context_max=ONE_M, effort="max", thinking_enabled=False,
        fast_mode=True, permission_mode="auto",
    )
    assert helpers.enforce_agent_settings_consistency(settings) == settings._replace(
        thinking_enabled=True, fast_mode=False,
    )
