"""Prepare a local text-only handoff. Only the normal new-session path can send it."""

import asyncio
import os
import stat
from typing import NamedTuple

import orjson
from django.core.signing import Signer
from django.http import HttpResponseNotAllowed, JsonResponse

from twicc.agent import auto_resume, session_move_gate
from twicc.agent.exceptions import SendDeliveryError
from twicc.agent.states import AgentState
from twicc.context_injection import strip_context_blocks
from twicc.core.content_storage.codec import ContentIntegrityError
from twicc.core.content_storage.readers import current_read_size, effective_current, load_current
from twicc.core.enums import ItemDisplayLevel, ItemKind, ModelOutput, Provider
from twicc.core.models import Session, SessionItem, SessionType
from twicc.core.services.worktree_history import is_removed_checkout
from twicc.core.session_availability import session_unavailable_reason
from twicc.core.ui_messages import ui_message_text
from twicc.projectless import is_at_or_inside_root, is_projectless, session_folder_of
from twicc.providers.codex.canonical import agent_message_text, completed_item, user_message_text
from twicc.providers.message_text import clean_message_text
from twicc.providers.state import ProviderDisabledError, ensure_provider_running
from twicc.worktree_admission import try_admit_paths

_EXCERPT_LIMIT = 12_000
_HEADER = ("Continue the task from the conversation through source line {line}. "
           "The following excerpts are context. Files, attachments, tool logs and private reasoning "
           "are excluded. Some conversation may be omitted.\n\n")
_TARGETS = {Provider.CLAUDE_CODE: Provider.CODEX, Provider.CODEX: Provider.CLAUDE_CODE}
_ERRORS = {
    "unavailable": "The source chat or target provider is unavailable.",
    "stale": "The source chat or scheduled retry changed. Recheck the source before sending.",
    "busy": "The source chat is busy. Wait for it to stop and recheck the source.",
    "retry_confirmation": "Confirm pausing the scheduled retry before sending.",
    "directory": "The original working directory is missing or has changed.",
    "invalid": "Continue in a new chat with reviewed text only.",
}


def refused(reason: str) -> SendDeliveryError:
    return SendDeliveryError(ui_message_text(_ERRORS[reason], f"backend.continuation.{reason}"),
                             code=f"continuation_{reason}")


class Source(NamedTuple):
    session: Session
    target: Provider
    cwd: str
    canonical: str
    token: str


def _source(project_id: str, session_id: str) -> Source:
    session = (Session.objects.filter(pk=session_id, project_id=project_id, hidden=False,
                                      type=SessionType.SESSION, parent_session_id=None)
               .select_related("project").only(
                   "provider", "project__directory", "project__worktree_removed_at", "cwd",
                   "projectless_folder", "last_line", "history_epoch", "storage_incarnation",
                   "auto_resume", "unavailable_reason", "parent_session_id",
               ).first())
    if not session or session_unavailable_reason(session) is not None or session.provider not in _TARGETS:
        raise refused("unavailable")
    folder = is_projectless(project_id)
    cwd = session.projectless_folder if folder else session.project.directory
    if not cwd or not os.path.isabs(cwd) or session.project.worktree_removed_at or is_removed_checkout(None, cwd):
        raise refused("directory")
    try:
        canonical = os.path.realpath(cwd, strict=True)
        info = os.stat(canonical)
        if not stat.S_ISDIR(info.st_mode) or (session.cwd and not os.path.samefile(session.cwd, cwd)):
            raise refused("directory")
        if folder:
            if session_folder_of(cwd) != cwd or os.path.islink(cwd):
                raise refused("directory")
        elif is_at_or_inside_root(cwd) or is_at_or_inside_root(canonical):
            raise refused("directory")
    except (OSError, ValueError):
        raise refused("directory") from None
    # A stateless version check. No excerpts, provider credentials or launch settings in the token.
    stamp = [session.id, project_id, session.provider, session.storage_incarnation, session.history_epoch,
             session.last_line, cwd, canonical, info.st_dev, info.st_ino, session.auto_resume]
    token = Signer(salt="twicc.continuation").signature(orjson.dumps(stamp, option=orjson.OPT_SORT_KEYS))
    return Source(session, _TARGETS[session.provider], cwd, canonical, token)


def _text(provider: str, item: SessionItem) -> str:
    """Accept only the visible message shapes. Never stringify an unknown block."""
    try:
        record = orjson.loads(effective_current(item))
    except orjson.JSONDecodeError:
        return ""
    if not isinstance(record, dict):
        return ""
    user = item.kind == ItemKind.USER_MESSAGE
    if provider == Provider.CODEX:
        native = completed_item(record)
        if not native or native.get("delivery") == "async":
            return ""
        text = (user_message_text(record) if user else agent_message_text(record)) or ""
    else:
        role = "user" if user else "assistant"
        message = record.get("message")
        if (record.get("type") != role or not isinstance(message, dict) or message.get("role") != role
                or any(record.get(key) for key in ("isMeta", "isSidechain", "isCompactSummary", "parent_tool_use_id"))):
            return ""
        content = message.get("content")
        if isinstance(content, list):
            if user and any(isinstance(block, dict) and block.get("type") == "tool_result" for block in content):
                return ""
            text = "\n".join(block["text"] for block in content if isinstance(block, dict)
                             and block.get("type") == "text" and isinstance(block.get("text"), str))
        else:
            text = content if isinstance(content, str) else ""
    text = strip_context_blocks(text).strip()
    if text.startswith(("<twicc-resume>", "<task-notification>", ":: message from your ")):
        return ""
    if any(tag in text for tag in ("<twicc:attachments", "<twicc:instruction", "<twicc:context")):
        return ""
    return clean_message_text(text)


def _excerpts(session: Session) -> tuple[str, bool]:
    # Separate indexed tails keep the latest request even after many assistant messages.
    # Read metadata first so a transcript with large embedded attachments stays bounded.
    base = SessionItem.objects.filter(session_id=session.id, line_num__lte=session.last_line).only(
        "line_num", "kind", "display_level", "model_output", "current_content_id",
    ).annotate(byte_size=current_read_size()).order_by("-line_num")
    rows = []
    for kind in (ItemKind.USER_MESSAGE, ItemKind.ASSISTANT_MESSAGE):
        byte_budget = 512 * 1024
        for row in base.filter(kind=kind)[:24]:
            if (row.display_level == ItemDisplayLevel.ALWAYS and not row.model_output & ModelOutput.AGENT_MESSAGE
                    and row.byte_size <= min(256 * 1024, byte_budget)):
                rows.append(row)
                byte_budget -= row.byte_size
    try:
        load_current(rows)
    except ContentIntegrityError:
        return "", True
    messages = [(row, text) for row in rows if (text := _text(session.provider, row))]
    latest = next((row for row, _ in messages if row.kind == ItemKind.USER_MESSAGE), None)
    if not latest:
        return "", True
    # Allocate to the latest request first, then fill backwards and present in line order.
    messages.sort(key=lambda pair: (pair[0] is latest, pair[0].line_num), reverse=True)
    omitted = len(messages) < session.last_line
    header = _HEADER.format(line=session.last_line)
    remaining = _EXCERPT_LIMIT - len(header)
    excerpts = []
    for row, text in messages:
        role = "Latest user request" if row is latest else "User" if row.kind == ItemKind.USER_MESSAGE else "Assistant"
        prefix = f"{role} (line {row.line_num})\n"
        remaining -= len(prefix) + 2
        if remaining < 32:
            omitted = True
            break
        if len(text) > remaining:
            text = text[:remaining - 14] + " … [truncated]"
            omitted = True
        excerpts.append((row.line_num, prefix + text))
        remaining -= len(text)
    return header + "\n\n".join(body for _, body in sorted(excerpts)), omitted


def _check_idle(session: Session) -> None:
    from twicc.agent.registry import get_agent_manager_registry

    retry = session.auto_resume
    if retry is not None and (not isinstance(retry, dict) or retry.get("phase") != auto_resume.SCHEDULED
                              or not isinstance(retry.get("due_at"), str) or not retry["due_at"]):
        raise refused("busy")
    info = get_agent_manager_registry().get_agent_info(session.id)
    if info and (info.state != AgentState.USER_TURN or info.pending_requests or info.stopping
                 or info.active_tools or info.background_work_in_progress):
        raise refused("busy")


async def preview(request, project_id: str, session_id: str):
    if request.method != "GET":
        return HttpResponseNotAllowed(["GET"])
    try:
        source = await asyncio.to_thread(_source, project_id, session_id)
        try:
            ensure_provider_running(source.target)
        except ProviderDisabledError:
            raise refused("unavailable") from None
        session = source.session
        text, omitted = await asyncio.to_thread(_excerpts, session)
        result = JsonResponse({
            "project_id": project_id, "source_session_id": session_id, "source_provider": session.provider,
            "target_provider": source.target, "cwd": source.cwd, "source_line": session.last_line,
            "projectless_folder": session.projectless_folder if is_projectless(project_id) else None,
            "token": source.token, "text": text, "has_history": bool(text), "omitted": omitted,
            "retry_due_at": (session.auto_resume or {}).get("due_at"),
        })
        result["Cache-Control"] = "no-store"
        return result
    except SendDeliveryError as exc:
        return JsonResponse({"code": exc.code, "error": str(exc), "ui_message": exc.ui_message},
                            status=404 if exc.code == "continuation_unavailable" else 409)


async def dispatch(payload: dict, review: dict, admission):
    """Hold the source lane through target receipt, leaving the target browser ticket in place."""
    from twicc.core.services.session_creation import create_session_from_payload

    if not isinstance(review, dict):
        raise refused("invalid")
    source_id = review.get("source_session_id")
    if (not isinstance(source_id, str) or not source_id or source_id == payload["session_id"]
            or not isinstance(review.get("token"), str) or type(review.get("pause_retry", False)) is not bool
            or not isinstance(payload["text"], str) or not payload["text"].strip()
            or payload["text"].lstrip().startswith("/")):
        raise refused("invalid")

    async with session_move_gate.continuation_source(source_id) as admitted:
        if not admitted:
            raise refused("busy")
        source = await asyncio.to_thread(_source, payload["project_id"], source_id)
        session = source.session
        _check_idle(session)
        if source.target != payload["provider"] or review["token"] != source.token:
            raise refused("stale")
        if session.auto_resume and not review.get("pause_retry"):
            raise refused("retry_confirmation")
        folder = session.projectless_folder if is_projectless(payload["project_id"]) else None
        if payload["projectless_folder"] not in (None, folder):
            raise refused("directory")
        payload["projectless_folder"] = folder
        lease = try_admit_paths(source.canonical, canonical=True, subtree=False)
        if lease is None:
            raise refused("directory")
        paused = False

        async def before_start(cwd):
            nonlocal paused
            current = await asyncio.to_thread(_source, payload["project_id"], source_id)
            if cwd != source.cwd or current.token != source.token:
                raise refused("stale")
            _check_idle(current.session)
            if session.auto_resume:
                paused = await auto_resume.pause_for_continuation(source_id, session.auto_resume)
                if not paused:
                    raise refused("stale")

        with lease:
            result = None
            try:
                result = await create_session_from_payload(payload, admission=admission,
                                                          validated_attachment_refs=(), before_start=before_start)
                return result
            finally:
                if paused:
                    restore = bool(result and not result.success and result.errors
                                   and result.errors[0].code != "send_uncertain")
                    await auto_resume.finish_continuation(source_id, session.auto_resume, session.last_line,
                                                          restore=restore)
