"""The session list's latest-message preview: the plain text, the live slice and the full compute."""

from queue import Queue

import orjson
import pytest

from twicc.core.enums import ItemKind, Provider
from twicc.core.models import Session, SessionType
from twicc.providers.latest_message import (
    LATEST_MESSAGE_PREVIEW_MAX, LatestMessage, LatestMessageTracker, plain_preview,
)
from twicc.providers.live_sync import LiveSyncLimits

from tests.test_live_search_messages import TS, compute_for, run_slice

# Each test reads the slice result: the module's markers (django_db, frozen time) are needed here too.
from tests.test_live_search_messages import pytestmark  # noqa: F401


# --- Plain text -------------------------------------------------------------------------------


def test_plain_preview_drops_markdown_and_collapses_whitespace():
    text = (
        "# Title\n\nSee **the** [docs](https://x.test/a) and `code`.\n"
        "- one\n- two\n\n```python\nprint(1)\n```\n> quoted _part_ in snake_case"
    )
    assert plain_preview(text) == "Title See the docs and code. one two print(1) quoted part in snake_case"


def test_plain_preview_cuts_long_text_to_the_limit():
    preview = plain_preview("word " * 200)
    assert len(preview) == LATEST_MESSAGE_PREVIEW_MAX
    assert preview.endswith("…")
    assert plain_preview("short") == "short"


# --- The full pass tracker --------------------------------------------------------------------


class _Helpers:
    """Search text = the record's ``text`` key: enough to drive the tracker."""

    @staticmethod
    def extract_indexable_text_from_parsed(parsed):
        return parsed.get("text", "")


def test_tracker_keeps_the_latest_message_with_text_past_its_window():
    tracker = LatestMessageTracker(_Helpers())
    tracker.add(ItemKind.USER_MESSAGE, {"text": "first"})
    tracker.add(ItemKind.ASSISTANT_MESSAGE, {"text": "the answer"})
    tracker.add(ItemKind.SYSTEM, {"text": "never counted"})
    # More text-less messages than the window keeps (images alone).
    for _ in range(LatestMessageTracker.KEEP + 3):
        tracker.add(ItemKind.USER_MESSAGE, {})
    assert tracker.result() == LatestMessage("the answer", "assistant")
    tracker.add(ItemKind.USER_MESSAGE, {"text": "last"})
    assert tracker.result() == LatestMessage("last", "user")


def test_tracker_without_messages_has_no_result():
    tracker = LatestMessageTracker(_Helpers())
    tracker.add(ItemKind.SYSTEM, {"text": "x"})
    assert tracker.result() is None


# --- Live slice and full compute ---------------------------------------------------------------

EXPECTED = {
    # The last Claude user line is an image alone: the message before it counts.
    Provider.CLAUDE_CODE: ("And the index?", "user"),
    Provider.CODEX: ("Looking at it", "assistant"),
}


def _stored(session):
    return tuple(Session.objects.filter(pk=session.pk).values_list(
        "latest_message_preview", "latest_message_role").get())


@pytest.mark.parametrize("provider", list(Provider))
def test_routed_previews_use_the_body_and_sender_role_live_and_in_backfill(tmp_path, provider):
    session, _ = run_slice(tmp_path, provider)
    path = tmp_path / "search-session.jsonl"
    compute = compute_for(provider)
    child = ':: message from your spawned session `worker` ("**Research**")'
    parent = ':: message from your parent session `parent`'
    cases = [
        ([child + '\r\n\r\n', 'Fixed **the** [bug](https://example.test).'], ('Fixed the bug.', 'subagent')),
        ([parent + '\n\nPlease verify.'], ('Please verify.', 'agent')),
        ([parent], ('parent', 'agent')),
        (['> ' + child + '\n\nQuoted example'], (':: message from your spawned session worker ("Research") Quoted example', 'user')),
        (['    ' + child], (':: message from your spawned session worker ("Research")', 'user')),
        (['```text\n' + child + '\n```'], (':: message from your spawned session worker ("Research")', 'user')),
        ([child], ('Research', 'subagent')),
    ]
    for index, (parts, expected) in enumerate(cases):
        blocks = [{"type": "text", "text": text} for text in parts]
        msg_id = f"route-{index}"
        if provider == Provider.CLAUDE_CODE:
            record = {"type": "user", "uuid": msg_id, "timestamp": TS,
                      "message": {"role": "user", "content": blocks if index == 0 else parts[0]}}
        else:
            record = {"type": "event_msg", "timestamp": TS, "payload": {"type": "item_completed", "turn_id": msg_id,
                      "item": {"type": "UserMessage", "id": msg_id, "content": blocks}}}
        with path.open("ab") as stream:
            stream.write(orjson.dumps(record) + b"\n")
        compute.sync_session_slice(session.id, path, limits=LiveSyncLimits())
        assert _stored(session) == expected
        assert session.items.order_by("-line_num").first().kind == ItemKind.USER_MESSAGE

    Session.objects.filter(pk=session.pk).update(latest_message_preview=None, latest_message_role=None)
    done = Queue()
    compute.compute_session_metadata(session.id, done, "latest-message-sender-test")
    messages = [orjson.loads(done.get()) for _ in range(done.qsize())]
    event = next(entry for entry in messages if entry["type"] == "session_complete")
    assert compute.apply_session_complete(event).outcome == "applied"
    assert _stored(session) == ('Research', 'subagent')


@pytest.mark.parametrize("provider", list(Provider))
def test_live_slice_stores_the_latest_message(tmp_path, provider):
    session, _ = run_slice(tmp_path, provider)
    assert _stored(session) == EXPECTED[provider]


def test_a_slice_without_a_message_keeps_the_preview(tmp_path):
    session, _ = run_slice(tmp_path, Provider.CLAUDE_CODE)
    path = tmp_path / "search-session.jsonl"
    tool_use = {"type": "assistant", "uuid": "a9", "timestamp": TS, "message": {
        "id": "msg-a9", "role": "assistant", "model": "claude-sonnet-4-5",
        "content": [{"type": "tool_use", "id": "t9", "name": "Bash", "input": {"command": "ls"}}]}}
    with path.open("ab") as file:
        file.write(orjson.dumps(tool_use) + b"\n")
    compute_for(Provider.CLAUDE_CODE).sync_session_slice(session.id, path, limits=LiveSyncLimits())
    assert _stored(session) == EXPECTED[Provider.CLAUDE_CODE]


def test_subagents_have_no_preview(tmp_path):
    session, _ = run_slice(tmp_path, Provider.CLAUDE_CODE, SessionType.SUBAGENT)
    assert _stored(session) == (None, None)


@pytest.mark.parametrize("provider", list(Provider))
def test_full_compute_finds_the_same_latest_message(tmp_path, provider):
    session, _ = run_slice(tmp_path, provider)
    Session.objects.filter(pk=session.pk).update(latest_message_preview=None, latest_message_role=None, latest_message_at=None)
    compute = compute_for(provider)
    queue = Queue()
    compute.compute_session_metadata(session.id, queue, "latest-message-test")
    messages = [orjson.loads(queue.get()) for _ in range(queue.qsize())]
    msg = next(m for m in messages if m["type"] == "session_complete")
    assert compute.apply_session_complete(msg).outcome == "applied"
    assert _stored(session) == EXPECTED[provider]
    session.refresh_from_db()
    assert session.latest_message_at.isoformat() == '2026-10-04T12:00:00+00:00'

@pytest.mark.parametrize('provider', list(Provider))
def test_message_time_ignores_later_tool_events_and_updates_on_new_user_message(tmp_path, provider):
    session, _ = run_slice(tmp_path, provider)
    path = tmp_path / 'search-session.jsonl'
    newer = '2026-10-04T12:05:00Z'
    later_tool = '2026-10-04T12:06:00Z'
    if provider == Provider.CLAUDE_CODE:
        message = {'type': 'user', 'uuid': 'u-later', 'timestamp': newer,
                   'message': {'role': 'user', 'content': 'A follow-up'}}
        tool = {'type': 'assistant', 'uuid': 'a-later', 'timestamp': later_tool,
                'message': {'id': 'tool-later', 'role': 'assistant', 'model': 'claude-sonnet-4-5',
                            'content': [{'type': 'tool_use', 'id': 'tool', 'name': 'Bash', 'input': {'command': 'ls'}}]}}
    else:
        message = {'type': 'event_msg', 'timestamp': newer, 'payload': {'type': 'item_completed', 'turn_id': 'later',
                   'item': {'type': 'UserMessage', 'id': 'u-later', 'content': [{'type': 'text', 'text': 'A follow-up'}]}}}
        tool = {'type': 'response_item', 'timestamp': later_tool, 'payload': {'type': 'function_call',
                'call_id': 'tool', 'name': 'shell', 'arguments': '{}'}}
    with path.open('ab') as stream:
        stream.write(orjson.dumps(message) + b'\n' + orjson.dumps(tool) + b'\n')
    compute_for(provider).sync_session_slice(session.id, path, limits=LiveSyncLimits())
    session.refresh_from_db()
    assert session.latest_message_at.isoformat() == '2026-10-04T12:05:00+00:00'
