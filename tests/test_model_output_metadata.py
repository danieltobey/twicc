"""Model output remains discoverable before the client loads message bodies."""

from datetime import UTC, datetime
from queue import Empty, Queue

import orjson
import pytest

from tests.live_sync_helpers import drain_live_sync
from twicc.core.enums import ModelOutput, Provider
from twicc.core.models import Project, Session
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


@pytest.mark.django_db
@pytest.mark.parametrize("provider", [Provider.CLAUDE_CODE, Provider.CODEX])
def test_model_output_flags_survive_live_and_background_compute(provider, tmp_path):
    if provider == Provider.CLAUDE_CODE:
        compute = ClaudeCodeSessionCompute()
        records = [
            claude_message({"type": "thinking", "thinking": "Consider the issue"}, None),
            claude_message({"type": "text", "text": "Checking the file"}, None),
            claude_message({"type": "tool_use", "name": "Read", "id": "tool-1", "input": {}}, "tool_use"),
            claude_message({"type": "text", "text": "Done"}, "end_turn"),
        ]
        expected = [ModelOutput.THINKING, ModelOutput.TEXT, ModelOutput.TOOL | ModelOutput.INTERMEDIATE,
                    ModelOutput.TEXT | ModelOutput.FINAL]
    else:
        compute = CodexSessionCompute()
        records = [codex_message("commentary"), codex_message("final_answer")]
        expected = [ModelOutput.TEXT | ModelOutput.INTERMEDIATE, ModelOutput.TEXT | ModelOutput.FINAL]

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
