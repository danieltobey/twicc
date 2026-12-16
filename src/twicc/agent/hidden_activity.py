"""Live counts for hidden TwiCC descendants, scoped to visible ancestors."""

from asgiref.sync import sync_to_async
from channels.layers import get_channel_layer
from collections.abc import Callable

from twicc.core.spawn_ancestors import get_spawn_ancestors
from twicc.pending_session_attributes import read_hidden_session_ids

Counts = tuple[int, int]
_EMPTY = (0, 0)
_sources: dict[str, tuple[tuple[str, ...], Counts]] = {}
_totals: dict[str, Counts] = {}


def _counts(activity: dict | None) -> Counts:
    return (activity["agent_count"], activity["tool_count"]) if activity else _EMPTY


def _payload(counts: Counts) -> dict | None:
    return dict(zip(("agent_count", "tool_count"), counts)) if counts != _EMPTY else None


def snapshot(infos, hidden_ids: set[str]) -> dict:
    """Build a reconnect view directly from the live process snapshot."""
    totals: dict[str, Counts] = {}
    for info in infos:
        if info.session_id not in hidden_ids or (counts := _counts(info.activity)) == _EMPTY:
            continue
        for ancestor in get_spawn_ancestors(info.session_id):
            previous = totals.get(ancestor, _EMPTY)
            totals[ancestor] = (previous[0] + counts[0], previous[1] + counts[1])
    if not totals:
        return {}
    hidden_ancestors = hidden_ids | read_hidden_session_ids(totals.keys() - hidden_ids)
    return {owner: _payload(counts) for owner, counts in totals.items() if owner not in hidden_ancestors}


async def update_hidden_activity(
    session_id: str, activity: dict | None, *, still_hidden: Callable[[], bool] | None = None,
) -> None:
    """Replace one hidden contribution and publish only changed ancestor totals."""
    counts = _counts(activity)
    # Another update can arrive during the ancestry read. Fetch the old
    # contribution again before calculating the delta.
    source = _sources.get(session_id)
    if counts == (source[1] if source is not None else _EMPTY):
        return
    ancestors = source[0] if source else await sync_to_async(get_spawn_ancestors)(session_id)
    if still_hidden is not None and not still_hidden():
        return
    source = _sources.get(session_id)
    previous = source[1] if source else _EMPTY
    if counts == previous or not ancestors:
        return
    if counts == _EMPTY:
        _sources.pop(session_id, None)
    else:
        _sources[session_id] = (ancestors, counts)
    agent_delta, tool_delta = counts[0] - previous[0], counts[1] - previous[1]
    for owner in ancestors:
        agents, tools = _totals.get(owner, _EMPTY)
        total = (agents + agent_delta, tools + tool_delta)
        if total == _EMPTY:
            _totals.pop(owner, None)
        else:
            _totals[owner] = total
    hidden = await sync_to_async(read_hidden_session_ids)(ancestors)
    for owner in ancestors:
        if owner not in hidden:
            await publish_hidden_activity(owner)


async def publish_hidden_activity(ancestor: str, *, only_when_active: bool = False) -> None:
    """Send only the aggregate for this visible ancestor."""
    layer = get_channel_layer()
    activity = _payload(_totals.get(ancestor, _EMPTY))
    if layer is not None and (activity is not None or not only_when_active):
        await layer.group_send("updates", {"type": "broadcast", "data": {
            "type": "process_hidden_activity", "session_id": ancestor,
            "activity": activity,
        }})
