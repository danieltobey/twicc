"""Cross-provider handoffs use indexed text, never a source credential or a real agent."""

import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import orjson
import pytest
from django.test import RequestFactory

from tests.content_storage_helpers import content_row_factory
from tests.db_write_helpers import run_with_direct_writes
from twicc import asgi
from twicc.agent import AgentState, auto_resume, session_move_gate
from twicc.agent.exceptions import SendDeliveryError
from twicc.agent.states import AgentInfo
from twicc.core.enums import ItemKind, Provider
from twicc.core.models import Project, Session, SessionItem
from twicc.core.services import continuation, session_creation
from twicc.providers.state import ProviderDisabledError

pytestmark = pytest.mark.django_db(transaction=True)
RETRY = {"phase": "scheduled", "anchor_event_id": 1, "due_at": "2040-01-01T00:00:00Z", "attempt": 1}


@pytest.fixture
def source(tmp_path, monkeypatch):
    project = Project.objects.create(id="survey", directory=str(tmp_path))
    source = Session.objects.create(pk="source", project=project, provider=Provider.CLAUDE_CODE,
                                    cwd=str(tmp_path), file_path="source.jsonl", last_line=5)
    monkeypatch.setattr(auto_resume, "_service", auto_resume._Service())
    monkeypatch.setattr(auto_resume, "_broadcast", AsyncMock())
    monkeypatch.setattr(auto_resume, "_find_live_agent", lambda sid: None)

    def only_target(provider):
        if provider == source.provider:
            raise ProviderDisabledError(provider)

    for module in (continuation, asgi, session_creation):
        monkeypatch.setattr(module, "ensure_provider_running", only_target)
    return source


@pytest.fixture
def launch(monkeypatch):
    manager = SimpleNamespace(create_session=AsyncMock(return_value="canonical"))
    registry = SimpleNamespace(get=lambda provider: manager, get_agent_info=lambda sid: auto_resume._find_live_agent(sid))
    monkeypatch.setattr(asgi, "get_agent_manager_registry", lambda: registry)
    monkeypatch.setattr("twicc.agent.registry.get_agent_manager_registry", lambda: registry)
    for name in ("set_pending_title", "set_pending_agent_settings", "set_pending_session_attributes"):
        monkeypatch.setattr(session_creation, name, lambda *args, **kwargs: None)
    return manager.create_session


def preview(source, status=200):
    response = asyncio.run(continuation.preview(RequestFactory().get("/"), source.project_id, source.id))
    assert response.status_code == status, response.content
    return orjson.loads(response.content)


def frame(source, **extra):
    data = preview(source)
    return {"project_id": source.project_id, "provider": data["target_provider"], "session_id": str(uuid4()),
            "request_id": str(uuid4()), "text": "My reviewed version", "layout": {},
            "continuation": {"token": data["token"], "source_session_id": source.id, "pause_retry": True},
            **extra}


async def send_async(content, sender=None):
    consumer = asgi.WSConsumer()
    consumer._browser_sender = sender
    consumer.send_json = AsyncMock()
    await consumer._run_send_message(content["session_id"], content, ())
    return consumer.send_json.await_args.args[0]


def send(content):
    return run_with_direct_writes(lambda: send_async(content))


def row(source, line, data, kind=ItemKind.USER_MESSAGE, level=1):
    return SessionItem.objects.create(session=source, line_num=line, kind=kind, display_level=level,
                                      content=orjson.dumps(data).decode())


def claude(role, body):
    return {"type": role, "message": {"role": role, "content": body}}


def codex(kind, content):
    return {"type": "event_msg", "payload": {"type": "item_completed",
                                             "item": {"type": kind, "content": content}}}


@pytest.mark.parametrize("provider", [Provider.CODEX, Provider.CLAUDE_CODE])
def test_review_and_dispatch_without_source_access(source, provider, launch):
    source.provider = provider
    source.auto_resume = RETRY
    source.save()
    if provider == Provider.CODEX:
        question = codex("UserMessage", [{"type": "text", "text": "Review depths"},
                                         {"type": "image", "url": "PRIVATE"}])
        answer = codex("AgentMessage", [{"type": "Text", "text": "Ready"},
                                        {"type": "Reasoning", "text": "PRIVATE"}])
    else:
        question = claude("user", "<twicc:context>PRIVATE</twicc:context>\n\nReview depths")
        answer = claude("assistant", [{"type": "text", "text": "Ready"},
                                       {"type": "thinking", "thinking": "PRIVATE"},
                                       {"type": "tool_use", "input": {"data": "PRIVATE"}}])
    question["twicc_attachments"] = {"entries": [{"path": "PRIVATE"}]}
    row(source, 1, question)
    row(source, 2, answer, ItemKind.ASSISTANT_MESSAGE)
    row(source, 3, claude("user", "PRIVATE"), level=3)
    row(source, 4, claude("user", [{"type": "tool_result", "content": "PRIVATE"}]))
    row(source, 5, {"type": "function_call_output", "output": "PRIVATE"}, ItemKind.TOOL_USE)
    data = preview(source)
    assert data["target_provider"] != source.provider
    assert data["has_history"] and data["omitted"] and data["source_line"] == 5
    assert "Review depths" in data["text"] and "Assistant (line 2)\nReady" in data["text"]
    assert "PRIVATE" not in str(data)
    assert data["retry_due_at"] == RETRY["due_at"]
    source.refresh_from_db()
    assert source.auto_resume == RETRY
    launch.assert_not_awaited()
    content = frame(source)
    assert send(content)["type"] == "send_ack"
    source.refresh_from_db()
    assert source.auto_resume is None
    assert launch.await_args.args == (content["session_id"], source.project_id, source.cwd, "My reviewed version")
    assert not launch.await_args.kwargs["images"] and not launch.await_args.kwargs["documents"]
    assert session_move_gate.browser_send_state(content["session_id"], content["request_id"]) == "accepted"
    assert send(content)["type"] == "send_ack"
    launch.assert_awaited_once()


def test_bounded_history_prioritizes_last_request_and_handles_gaps(source):
    assert preview(source)["has_history"] is False
    row(source, 1, claude("user", "Latest request"))
    row(source, 2, claude("assistant", "x" * 15000), ItemKind.ASSISTANT_MESSAGE)
    row(source, 3, claude("user", "<twicc-resume>PRIVATE</twicc-resume>"))
    row(source, 4, claude("user", "<twicc:attachments>PRIVATE</twicc:attachments>"))
    row(source, 5, claude("user", "PRIVATE" * 45000))
    result = preview(source)
    assert result["omitted"] and "Latest request" in result["text"]
    assert "PRIVATE" not in result["text"] and "[truncated]" in result["text"]
    assert len(result["text"]) <= 12_000


def test_current_storage_only_and_no_private_or_injected_context(source, content_row_factory):
    message = row(source, 1, claude("user", "PRIVATE old text"))
    message.current_content = content_row_factory(orjson.dumps(claude("user", "Current request")).decode(),
                                                  compressed=True, provider="claude_code")
    message.save(update_fields=["current_content"])
    row(source, 2, {**claude("assistant", "PRIVATE"), "isSidechain": True}, ItemKind.ASSISTANT_MESSAGE)
    row(source, 3, {**claude("user", "PRIVATE"), "isCompactSummary": True})
    row(source, 4, claude("user", ":: message from your spawned session PRIVATE"))
    row(source, 5, claude("assistant", [{"type": "redacted_thinking", "data": "PRIVATE"}]),
        ItemKind.ASSISTANT_MESSAGE)
    result = preview(source)
    assert "Current request" in result["text"] and "PRIVATE" not in result["text"]


@pytest.mark.parametrize("change,code", [
    ({"hidden": True}, "unavailable"), ({"last_line": 6}, "stale"),
    ({"auto_resume": RETRY}, "stale"), ({"auto_resume": {"phase": "in_flight"}}, "busy"),
    ({"cwd": "/not-the-reviewed-directory"}, "directory"),
])
def test_changed_source_cannot_launch(source, change, code, launch):
    content = frame(source)
    Session.objects.filter(pk=source.id).update(**change)
    assert send(content)["code"] == "continuation_" + code
    launch.assert_not_awaited()


def test_hidden_unavailable_and_replaced_folder(source, tmp_path, launch):
    content = frame(source)
    tmp_path.rename(tmp_path.with_name("old"))
    tmp_path.mkdir()
    assert send(content)["code"] == "continuation_stale"
    for change in ({"hidden": True}, {"hidden": False, "unavailable_reason": "missing"}):
        Session.objects.filter(pk=source.id).update(**change)
        assert "text" not in preview(source, 404)
    launch.assert_not_awaited()


def test_active_agent_or_existing_target_is_never_taken_over(source, launch, monkeypatch):
    content = frame(source)
    monkeypatch.setattr(auto_resume, "_find_live_agent", lambda sid: SimpleNamespace(state=AgentState.ASSISTANT_TURN))
    assert send(content)["code"] == "continuation_busy"
    agent = AgentInfo(source.id, source.project_id, source.provider, AgentState.USER_TURN, None, 0, 0, 0,
                      background_work_in_progress={"shells": 1})
    monkeypatch.setattr(auto_resume, "_find_live_agent", lambda sid: agent)
    assert send(content)["code"] == "continuation_busy"
    assert send({**content, "session_id": source.id})["code"] == "continuation_invalid"
    assert send({**content, "images": [{}]})["code"] == "continuation_invalid"
    assert send({**content, "text": "  /goal hidden"})["code"] == "continuation_invalid"
    launch.assert_not_awaited()


@pytest.mark.parametrize("code,restored", [("agent_start_failed", True), ("send_uncertain", False)])
def test_positive_confirmation_and_recovery(source, launch, code, restored):
    source.auto_resume = RETRY
    source.save()
    content = frame(source)
    content["continuation"]["pause_retry"] = False
    assert send(content)["code"] == "continuation_retry_confirmation"
    launch.assert_not_awaited()
    source.refresh_from_db()
    assert source.auto_resume == RETRY
    content["continuation"]["pause_retry"] = True

    async def fail(*args, **kwargs):
        assert (await Session.objects.aget(pk=source.id)).auto_resume is None
        raise SendDeliveryError("failed", code=code)

    launch.side_effect = fail
    assert send(content)["code"] == code
    source.refresh_from_db()
    assert source.auto_resume == (RETRY if restored else None)
    assert auto_resume._service.series.get(source.id) == source.auto_resume
    assert not auto_resume._paused_continuations


def test_projectless_continuation_joins_only_the_reviewed_folder(source, launch, monkeypatch, fresh_data_dir):
    from pathlib import Path

    from twicc.projectless import projectless_root
    from twicc.projects import ensure_projectless_project_sync

    folder = Path(projectless_root()) / "original"
    folder.mkdir(parents=True)
    source.project = ensure_projectless_project_sync()
    source.cwd = source.projectless_folder = str(folder)
    source.save()
    project_trust = AsyncMock()
    monkeypatch.setattr(session_creation, "ensure_folder_projected", project_trust)
    content = frame(source)
    assert send({**content, "projectless_folder": str(folder.parent / "other")})["code"] == "continuation_directory"
    project_trust.assert_not_awaited()
    assert send(content)["type"] == "send_ack"
    project_trust.assert_awaited_once_with(str(folder), Provider.CODEX)
    assert launch.await_args.args[2] == str(folder)


def test_quota_timer_already_checking_usage_cannot_resume_after_send(source, launch, monkeypatch, settings):
    settings.AUTO_RESUME = True
    source.auto_resume = {**RETRY, "category": auto_resume.LIMIT}
    source.save()
    content = frame(source)
    service = auto_resume._service
    service.series[source.id] = source.auto_resume
    checking, fetched = asyncio.Event(), asyncio.Event()
    resume = AsyncMock()

    async def usage(provider):
        checking.set()
        await fetched.wait()

    async def deliver(*args, **kwargs):
        fetched.set()
        await asyncio.sleep(0)
        assert source.id not in service.series
        return "canonical"

    monkeypatch.setattr(auto_resume, "_fresh_usage", usage)
    monkeypatch.setattr(auto_resume, "_send_resume", resume)
    launch.side_effect = deliver

    async def race():
        timer = asyncio.create_task(service.fire(source.id, RETRY["anchor_event_id"]))
        await asyncio.wait_for(checking.wait(), 2)
        assert (await send_async(content))["type"] == "send_ack"
        await asyncio.wait_for(timer, 2)

    run_with_direct_writes(race)
    resume.assert_not_awaited()
    source.refresh_from_db()
    assert source.auto_resume is None


def test_timer_already_in_send_lane_blocks_continuation(source, launch):
    content = frame(source)

    async def race():
        async with session_move_gate.send_admission(source.id, origin="auto_resume"):
            return await send_async(content)

    assert run_with_direct_writes(race)["code"] == "continuation_busy"
    launch.assert_not_awaited()


def test_last_moment_retry_change_is_not_cancelled(source, launch, monkeypatch):
    source.auto_resume = RETRY
    source.save()
    content = frame(source)
    changed = {**RETRY, "due_at": "2041-01-01T00:00:00Z"}
    pause = auto_resume.pause_for_continuation

    async def timer_postponed(session_id, expected):
        await Session.objects.filter(pk=session_id).aupdate(auto_resume=changed)
        return await pause(session_id, expected)

    monkeypatch.setattr(auto_resume, "pause_for_continuation", timer_postponed)
    assert send(content)["code"] == "continuation_stale"
    launch.assert_not_awaited()
    source.refresh_from_db()
    assert source.auto_resume == changed


def test_source_change_during_target_preparation_refuses_before_dispatch(source, launch, monkeypatch):
    content = frame(source)

    def prepare(**kwargs):
        Session.objects.filter(pk=source.id).update(hidden=True)
        return ""

    monkeypatch.setattr(session_creation, "compose_addendum", prepare)
    assert send(content)["code"] == "continuation_unavailable"
    launch.assert_not_awaited()


def test_draft_receipt_survives_canonical_rekey_and_only_replies_to_same_browser(source, launch):
    content = frame(source)
    owner = uuid4().hex
    draft, request = content["session_id"], content["request_id"]

    async def check(sender, send_id=request):
        consumer = asgi.WSConsumer()
        consumer._browser_sender = sender
        consumer.send_json = AsyncMock()
        await consumer.receive_json({"type": "check_continuation_send", "request_id": "check",
                                     "session_id": draft, "send_id": send_id})
        reply = consumer.send_json.await_args.args[0]
        assert reply["type"] == "continuation_send_status" and reply["request_id"] == "check"
        return reply

    async def deliver(*args, **kwargs):
        assert (await check(owner))["state"] == "pending"
        return "canonical"

    async def scenario():
        launch.side_effect = deliver
        rejected = {**content, "text": "/goal wrong", "request_id": "bad"}
        await send_async(rejected, owner)
        refusal = await check(owner, "bad")
        assert refusal["state"] == "rejected" and refusal["code"] == "continuation_invalid"
        assert (await send_async(content, owner))["canonical_session_id"] == "canonical"
        assert (await send_async(content, owner))["canonical_session_id"] == "canonical"
        launch.assert_awaited_once()
        for sender in (None, uuid4().hex):
            reply = await check(sender)
            assert reply["state"] == "untracked" and not reply["canonical_session_id"]
        receipt = await check(owner)
        assert receipt["state"] == "accepted" and receipt["canonical_session_id"] == "canonical"
        assert session_move_gate.resume_browser_sends(owner, None, None) == [
            {"session_id": draft, "request_id": request, "state": "accepted", "canonical_session_id": "canonical"},
        ]

    run_with_direct_writes(scenario)


def test_explicit_retry_cancellation_while_launching_wins_over_restoration(source, launch):
    source.auto_resume = RETRY
    source.save()

    async def cancel_then_fail(*args, **kwargs):
        await auto_resume.cancel_and_clear(source.id)
        raise SendDeliveryError("failed", code="agent_start_failed")

    launch.side_effect = cancel_then_fail
    assert send(frame(source))["code"] == "agent_start_failed"
    source.refresh_from_db()
    assert source.auto_resume is None
    assert source.id not in auto_resume._service.series


def test_only_opposite_running_provider_and_verified_review_can_launch(source, launch, monkeypatch):
    content = frame(source)
    invalid = {**content["continuation"], "token": "stale"}
    assert send({**content, "continuation": invalid})["code"] == "continuation_stale"
    monkeypatch.setattr(asgi, "ensure_provider_running", lambda provider: None)
    assert send({**content, "provider": source.provider})["code"] == "continuation_stale"

    def disabled(provider):
        raise ProviderDisabledError(provider)

    monkeypatch.setattr(continuation, "ensure_provider_running", disabled)
    assert preview(source, 404)["code"] == "continuation_unavailable"
    monkeypatch.setattr(asgi, "ensure_provider_running", disabled)
    assert send(content)["code"] == "provider_disabled"
    launch.assert_not_awaited()
