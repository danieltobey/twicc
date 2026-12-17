"""Live counts for hidden TwiCC children, scoped to visible direct parents."""

from asgiref.sync import sync_to_async
from channels.layers import get_channel_layer
from collections.abc import Callable

from twicc.core.spawn_ancestors import get_spawn_parent
from twicc.pending_session_attributes import read_hidden_session_ids

Counts = tuple[int, int]
_EMPTY = (0, 0)
_sources: dict[str, tuple[str, Counts]] = {}
_totals: dict[str, Counts] = {}


def _counts(activity: dict | None) -> Counts:
    if not activity:
        return _EMPTY
    return (int(activity["agent"] is not None), activity.get("own_tools", activity)["tool_count"])


def _payload(counts: Counts) -> dict | None:
    return dict(zip(("agent_count", "tool_count"), counts)) if counts != _EMPTY else None


def snapshot(infos, hidden_ids: set[str]) -> dict:
    """Build a reconnect view directly from the live process snapshot."""
    totals: dict[str, Counts] = {}
    for info in infos:
        if info.session_id not in hidden_ids or (counts := _counts(info.activity)) == _EMPTY:
            continue
        if parent := get_spawn_parent(info.session_id):
            previous = totals.get(parent, _EMPTY)
            totals[parent] = (previous[0] + counts[0], previous[1] + counts[1])
    if not totals:
        return {}
    hidden_parents = hidden_ids | read_hidden_session_ids(totals.keys() - hidden_ids)
    return {parent: _payload(counts) for parent, counts in totals.items() if parent not in hidden_parents}


async def update_hidden_activity(
    session_id: str, activity: dict | None, *, still_hidden: Callable[[], bool] | None = None,
) -> None:
    """Replace one hidden contribution and publish its direct parent's changed totals."""
    counts = _counts(activity)
    # Another update can arrive during the ancestry read. Fetch the old
    # contribution again before calculating the delta.
    source = _sources.get(session_id)
    if counts == (source[1] if source is not None else _EMPTY):
        return
    parent = source[0] if source else await sync_to_async(get_spawn_parent)(session_id)
    if still_hidden is not None and not still_hidden():
        return
    source = _sources.get(session_id)
    previous = source[1] if source else _EMPTY
    if counts == previous or not parent:
        return
    if counts == _EMPTY:
        _sources.pop(session_id, None)
    else:
        _sources[session_id] = (parent, counts)
    agent_delta, tool_delta = counts[0] - previous[0], counts[1] - previous[1]
    agents, tools = _totals.get(parent, _EMPTY)
    total = (agents + agent_delta, tools + tool_delta)
    if total == _EMPTY:
        _totals.pop(parent, None)
    else:
        _totals[parent] = total
    if not await sync_to_async(read_hidden_session_ids)((parent,)):
        await publish_hidden_activity(parent)


async def publish_hidden_activity(parent: str, *, only_when_active: bool = False) -> None:
    """Send only the aggregate for this visible parent."""
    layer = get_channel_layer()
    activity = _payload(_totals.get(parent, _EMPTY))
    if layer is not None and (activity is not None or not only_when_active):
        await layer.group_send("updates", {"type": "broadcast", "data": {
            "type": "process_hidden_activity", "session_id": parent,
            "activity": activity,
        }})
