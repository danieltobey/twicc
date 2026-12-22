"""Model output remains discoverable before the client loads message bodies."""

from datetime import UTC, datetime
from queue import Empty, Queue

import orjson
import pytest
from django.db import connection
from django.db.migrations.executor import MigrationExecutor

from tests.live_sync_helpers import drain_live_sync
from twicc.core.enums import ModelOutput, Provider
from twicc.core.models import Project, Session, SessionItem
from twicc.core.serializers import serialize_session_items_metadata
from twicc.providers.claude_code.compute import ClaudeCodeSessionCompute
from twicc.providers.codex.compute import CodexSessionCompute


TIMESTAMP = datetime(2026, 10, 8, tzinfo=UTC).isoformat()
pytestmark = [
    pytest.mark.usefixtures("frozen_now"),
    pytest.mark.frozen_now_at(datetime(2026, 10, 9, tzinfo=UTC)),
]


def claude_message(block, stop_reason):
    return {
        "timestamp": TIMESTAMP, "type": "assistant", "uuid": block["type"],
        "message": {"id": "msg_" + block["type"], "content": [block], "stop_reason": stop_reason},
    }


def codex_message(phase):
    return {
        "timestamp": TIMESTAMP, "type": "event_msg",
        "payload": {
            "type": "item_completed", "turn_id": "turn-1",
            "item": {
                "type": "AgentMessage", "id": phase, "phase": phase,
                "content": [{"type": "Text", "text": phase}],
            },
        },
    }


def agent_exchange(provider, index, text):
    if provider == Provider.CLAUDE_CODE:
        return {"timestamp": TIMESTAMP, "type": "user", "uuid": f"user-{index}",
                "message": {"role": "user", "content": [{"type": "text", "text": text}]}}
    return {"timestamp": TIMESTAMP, "type": "event_msg", "payload": {"type": "item_completed",
            "item": {"type": "UserMessage", "id": f"user-{index}", "content": [{"type": "text", "text": text}]}}}


@pytest.mark.django_db
@pytest.mark.parametrize("provider", [Provider.CLAUDE_CODE, Provider.CODEX])
def test_model_output_flags_survive_live_and_background_compute(provider, tmp_path):
    if provider == Provider.CLAUDE_CODE:
        compute = ClaudeCodeSessionCompute()
        tools = claude_message({"type": "tool_use", "name": "Read", "id": "tool-0", "input": {}}, "tool_use")
        tools["message"]["content"].extend(
            {"type": "tool_use", "name": "Read", "id": f"tool-{index}", "input": {}}
            for index in range(1, 40)
        )
        records = [
            claude_message({"type": "thinking", "thinking": "Consider the issue"}, None),
            claude_message({"type": "text", "text": "Checking the file"}, None),
            tools,
            claude_message({"type": "text", "text": "Done"}, "end_turn"),
        ]
        expected = [
            2 + 32,
            1 + 32,
            4 + 8 + 32 + 39 * 2**29,
            1 + 16 + 32,
        ]
    else:
        compute = CodexSessionCompute()
        records = [codex_message("commentary"), codex_message("final_answer")]
        expected = [ModelOutput.TEXT | ModelOutput.INTERMEDIATE, ModelOutput.TEXT | ModelOutput.FINAL]

    header = ':: message from your spawned session `worker` ("**Research**")'
    records.extend(agent_exchange(provider, index, text) for index, text in enumerate([
        header + '\n\nReport.',
        ':: message from your parent session `parent`\n\nPlease verify.',
        '> ' + header + '\n\nThis is a quotation.',
        '```text\n' + header + '\n```',
        'Ordinary human prompt.',
    ]))
    expected.extend([ModelOutput.AGENT_MESSAGE, ModelOutput.AGENT_MESSAGE, 0, 0, 0])

    project = Project.objects.create(id="test-model-output")
    session = Session.objects.create(id="model-output", provider=provider, project=project)
    path = tmp_path / "model-output.jsonl"
    path.write_bytes(b"".join(orjson.dumps(record) + b"\n" for record in records))
    drain_live_sync(compute, session, path)

    def output_metadata():
        return [row["model_output"] for row in serialize_session_items_metadata(session.items.all())]

    assert output_metadata() == expected
    # Older installations have the transcript but no populated output flags yet.
    session.items.update(model_output=0)
    queue = Queue()
    compute.compute_session_metadata(session.id, queue, run_id=0)
    while True:
        try:
            update = orjson.loads(queue.get_nowait())
        except Empty:
            break
        if update.get("type") == "session_complete":
            compute.apply_session_complete(update)
    assert output_metadata() == expected


@pytest.mark.django_db(transaction=True)
def test_widening_model_output_keeps_the_existing_sqlite_table_and_rows():
    current = ("core", "0200_sessionitem_model_output_counts")
    previous = ("core", "0199_sessionitem_model_output")
    project = Project.objects.create(id="test-model-output-migration")
    session = Session.objects.create(id="model-output-migration", project=project)
    item = SessionItem.objects.create(session=session, line_num=1, model_output=ModelOutput.TOOL)

    def stored_table():
        with connection.cursor() as cursor:
            cursor.execute("SELECT rootpage, sql FROM sqlite_schema WHERE name = 'core_sessionitem'")
            return cursor.fetchone()

    latest = MigrationExecutor(connection).loader.graph.leaf_nodes()
    try:
        MigrationExecutor(connection).migrate([current])
        before = stored_table()
        MigrationExecutor(connection).migrate([previous])
        MigrationExecutor(connection).migrate([current])
        assert stored_table() == before
    finally:
        MigrationExecutor(connection).migrate(latest)
    item.refresh_from_db()
    assert item.model_output == ModelOutput.TOOL
    packed = (ModelOutput.TOOL | ModelOutput.INTERMEDIATE).with_counts(0, 40)
    SessionItem.objects.filter(pk=item.pk).update(model_output=packed)
    item.refresh_from_db()
    assert item.model_output == packed
    packed_and_agent = (ModelOutput.AGENT_MESSAGE | ModelOutput.TEXT | ModelOutput.THINKING | ModelOutput.TOOL
                        | ModelOutput.INTERMEDIATE | ModelOutput.FINAL).with_counts(2**23, 2**23)
    assert packed_and_agent == 2**53 - 1
    SessionItem.objects.filter(pk=item.pk).update(model_output=packed_and_agent)
    [metadata] = serialize_session_items_metadata(SessionItem.objects.filter(pk=item.pk))
    assert orjson.loads(orjson.dumps(metadata))["model_output"] == packed_and_agent


@pytest.mark.django_db
@pytest.mark.parametrize("provider", [Provider.CLAUDE_CODE, Provider.CODEX])
def test_commentary_updates_preview_without_announcing_a_reply(provider, tmp_path):
    if provider == Provider.CLAUDE_CODE:
        compute = ClaudeCodeSessionCompute()
        progress = [
            claude_message({"type": "text", "text": "Checking"}, None),
            claude_message({"type": "text", "text": "Still checking"}, "tool_use"),
        ]
        final = claude_message({"type": "text", "text": "Done"}, "end_turn")
        for i, record in enumerate([*progress, final]):
            record["uuid"] = record["message"]["id"] = f"message-{i}"
    else:
        compute = CodexSessionCompute()
        progress = [codex_message("commentary")]
        final = codex_message("final_answer")
    session = Session.objects.create(id="quiet", provider=provider, project=Project.objects.create(id="quiet"))
    path = tmp_path / "quiet.jsonl"

    def append(record):
        with path.open("ab") as stream:
            stream.write(orjson.dumps(record) + b"\n")
        drain_live_sync(compute, session, path)

    for record in progress:
        append(record)
        assert session.latest_message_preview
        assert session.latest_message_role == "commentary"
        assert session.latest_message_at is not None
        assert session.last_new_content_at is None

    queue = Queue()
    compute.compute_session_metadata(session.id, queue, run_id=0)
    messages = [orjson.loads(queue.get_nowait()) for _ in range(queue.qsize())]
    done = next(message for message in messages if message["type"] == "session_complete")
    assert compute.apply_session_complete(done).outcome == "applied"
    session.refresh_from_db()
    assert session.latest_message_role == "commentary"
    assert session.last_new_content_at is None

    append(final)
    assert session.latest_message_role == "assistant"
    assert session.last_new_content_at == session.latest_message_at
