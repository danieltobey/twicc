"""The popover reads provider-scoped weekly quota history."""

from datetime import UTC, datetime, timedelta

import pytest

from twicc.core.enums import Provider
from twicc.core.models import UsageSnapshot
from twicc.usage_task import _build_reference_snapshots


NOW = datetime(2026, 12, 16, 20, tzinfo=UTC)


def _reading(provider, minutes_ago, weekly, reset):
    return UsageSnapshot.objects.create(
        provider=provider.value,
        fetched_at=NOW - timedelta(minutes=minutes_ago),
        five_hour_utilization=42,
        five_hour_resets_at=NOW + timedelta(hours=2),
        seven_day_utilization=weekly,
        seven_day_resets_at=reset,
        raw_response={},
    )


@pytest.mark.django_db
@pytest.mark.parametrize("provider, other", [
    (Provider.CLAUDE_CODE, Provider.CODEX),
    (Provider.CODEX, Provider.CLAUDE_CODE),
])
def test_weekly_popover_uses_its_own_lookbacks_and_utilization(provider, other):
    reset = NOW + timedelta(days=4)
    _reading(provider, 1440, 25, reset)
    _reading(provider, 720, 27, reset)
    _reading(provider, 360, 29, reset)
    _reading(provider, 120, 30, reset)
    _reading(provider, 30, None, reset)
    _reading(other, 29, 2, reset)
    _reading(provider, 28, 99, reset - timedelta(days=7))
    short = _reading(provider, 25, 32, reset)
    snapshot = _reading(provider, 0, 34, reset)

    refs = _build_reference_snapshots(snapshot)
    assert [refs[key]["seven_day_utilization"] for key in (
        "one_day", "six_hours", "seven_day_two_hours", "seven_day_thirty_min",
    )] == [25, 29, 30, 32]
    assert refs["seven_day_thirty_min"]["fetched_at"] == short.fetched_at.isoformat()
    assert refs["thirty_min"]["five_hour_utilization"] == 42

    cli = _build_reference_snapshots(snapshot, for_cli=True)
    assert cli["one_day"]["seven_day_utilization"] == 25
    assert cli["twelve_hour"]["seven_day_utilization"] == 27
    assert "one_hour" in cli
    assert not cli.keys() & {"two_hours", "six_hours", "seven_day_two_hours", "seven_day_thirty_min"}


@pytest.mark.django_db
def test_weekly_lookbacks_cross_only_one_reset_and_use_same_period_when_sparse():
    provider = Provider.CODEX
    start = NOW - timedelta(minutes=15)
    reset = start + timedelta(days=7)
    _reading(provider, 120, 40, start - timedelta(days=7))  # Already expired.
    previous = _reading(provider, 100, 92, start)
    end = _reading(provider, 35, 95, start)
    _reading(provider, 18, None, start)
    short = _reading(provider, 6, 1, reset)
    snapshot = _reading(provider, 0, 2, reset)

    refs = _build_reference_snapshots(snapshot)
    assert refs["cross_sd_two_hours"] == {
        "prev_ref": {"fetched_at": previous.fetched_at.isoformat(), "seven_day_utilization": 92},
        "prev_end": {"fetched_at": end.fetched_at.isoformat(), "seven_day_utilization": 95},
    }
    assert "cross_sd_thirty_min" not in refs
    assert refs["seven_day_thirty_min"] == {"fetched_at": short.fetched_at.isoformat(), "seven_day_utilization": 1}


@pytest.mark.django_db
def test_current_and_future_readings_cannot_fill_missing_weekly_history():
    reset = NOW + timedelta(days=4)
    provider = Provider.CLAUDE_CODE
    snapshot = _reading(provider, 0, 2, reset)
    _reading(provider, -10, 3, reset)

    refs = _build_reference_snapshots(snapshot) or {}
    assert not refs.keys() & {"one_day", "six_hours", "seven_day_two_hours", "seven_day_thirty_min"}
