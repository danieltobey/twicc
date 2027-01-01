from datetime import date
from decimal import Decimal
from unittest.mock import patch

from twicc.core.enums import Provider
from twicc.core.models import ModelPrice
from twicc.providers.helpers import get_provider_helpers


def test_cold_registry_uses_shipped_prices_without_loading_database():
    with (
        patch.object(ModelPrice, "_prices_by_model", None),
        patch.object(ModelPrice, "_ensure_price_cache", side_effect=AssertionError("unexpected database load")),
    ):
        for provider in (Provider.CLAUDE_CODE, Provider.CODEX):
            entries = get_provider_helpers(provider).serialize_model_registry()
            assert any(row["input_price_usd_per_million"]["standard"] is not None for row in entries)
            assert any(row["input_price_usd_per_million"]["cached"] is not None for row in entries)
            assert all(row["input_price_usd_per_million"]["fast"] is None for row in entries)


def test_cached_price_matches_exact_claude_version_and_effective_date():
    def row(rate, day=date.min):
        return ModelPrice(input_price=Decimal(rate), cache_read_price=Decimal(rate) / 10, effective_date=day)

    cache = {Provider.CLAUDE_CODE.value: {
        "anthropic/claude-opus-5": [row("12")],
        "anthropic/claude-opus-5.6": [row("10", date.max), row("7.5")],
    }}
    with patch.object(ModelPrice, "_prices_by_model", cache):
        entries = get_provider_helpers(Provider.CLAUDE_CODE).serialize_model_registry()
    rates = {entry["full_name"]: entry["input_price_usd_per_million"] for entry in entries}
    assert rates["claude-opus-5-6"] == {"standard": 7.5, "cached": 0.75, "fast": None}
    assert rates["claude-opus-5"]["standard"] == 12
