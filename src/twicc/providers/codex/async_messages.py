"""User-directed Codex async messages, distinct from structured question widgets."""

import asyncio
import logging
import orjson
import re

from .canonical import agent_message_text, completed_item, user_message_text

logger = logging.getLogger(__name__)
_resolution_tasks: set[asyncio.Task] = set()


_STRUCTURED_ANSWERS = re.compile(r'\A(:{3,}) Answers to your questions\n\n.*?\n\n\1\n\n', re.DOTALL)
_TARGETED_REPLY = re.compile(
    r'\AReplying to your asynchronous message \(([^)\n]+)\):\n\n(?:> [^\n]*\n)+\n(.*)\Z',
    re.DOTALL,
)


def async_message_reply(record: dict) -> str | None:
    """Recognize an actual user reply in the exact F48 envelope, not quoted text alone."""
    item = completed_item(record)
    if not item or item.get('type') != 'UserMessage':
        return None
    from .async_questions import classify_user_text

    if classify_user_text(record) != 'human':
        return None
    text = user_message_text(record)
    if not text:
        return None
    text = text.replace('\r\n', '\n').replace('\r', '\n')
    wrapper = _STRUCTURED_ANSWERS.match(text)
    if wrapper:
        text = text[wrapper.end():]
    match = _TARGETED_REPLY.fullmatch(text)
    if not match or not match.group(1).strip() or not match.group(2).strip():
        return None
    return match.group(1)


def async_message(record: dict) -> tuple[str, str, str] | None:
    """Return (call id, source, text) for a valid user-directed message."""
    if record.get('type') == 'response_item':
        payload = record.get('payload')
        if not isinstance(payload, dict) or payload.get('type') != 'function_call' or payload.get('name') != 'send_message_to_user_async':
            return None
        identifier, arguments = payload.get('call_id'), payload.get('arguments')
        if not isinstance(arguments, str):
            return None
        try:
            arguments = orjson.loads(arguments)
        except orjson.JSONDecodeError:
            return None
        text = arguments.get('message') if isinstance(arguments, dict) else None
        source = 'call'
    else:
        item = completed_item(record)
        if not item or item.get('type') != 'AgentMessage' or item.get('delivery') != 'async':
            return None
        identifier = item.get('id')
        text = agent_message_text(record)
        source = 'delivery'
    if not isinstance(identifier, str) or not identifier.strip() or not isinstance(text, str) or not text.strip():
        return None
    return identifier, source, text


class AsyncMessageNotEligible(Exception):
    """The call ID does not identify an eligible message in this Codex chat."""


def _message_rows(session_id: str, identifier: str | None = None):
    from twicc.core.content_storage.readers import effective_current, load_current
    from twicc.core.models import SessionItem

    query = SessionItem.objects.filter(session_id=session_id, async_message_id__isnull=False)
    if identifier is not None:
        query = query.filter(async_message_id=identifier)
    rows = list(query.order_by('line_num').defer('content'))
    load_current(rows)
    for row in rows:
        try:
            parsed = orjson.loads(effective_current(row))
        except orjson.JSONDecodeError:
            continue
        value = async_message(parsed) if isinstance(parsed, dict) else None
        if value is not None:
            yield row, value


def read_async_messages(session_id: str) -> list[dict]:
    """Read sparse transcript messages and both kinds of durable resolution."""
    from django.db import transaction
    from django.db.migrations.recorder import MigrationRecorder
    from twicc.core.models import CodexAsyncMessageResolution, SessionItem

    with transaction.atomic():
        cutoff = (MigrationRecorder.Migration.objects.filter(app='core', name='0202_sessionitem_async_message')
                  .values_list('applied', flat=True).first())
        messages = {}
        for row, (identifier, source, text) in _message_rows(session_id):
            previous = messages.get(identifier)
            if previous is None:
                messages[identifier] = {
                    'id': identifier, 'text': text, 'line_num': row.line_num, 'source': source,
                    'pin_eligible': bool(cutoff and row.timestamp and row.timestamp > cutoff), 'resolved': False,
                }
            elif source == 'delivery' and previous['source'] != 'delivery':
                previous.update(text=text, source=source)
        if messages:
            replies = (SessionItem.objects.filter(session_id=session_id, async_message_reply_to__isnull=False)
                       .values_list('line_num', 'async_message_reply_to'))
            for line_num, identifier in replies:
                message = messages.get(identifier)
                if message and line_num > message['line_num']:
                    message['resolved'] = True
            resolved_ids = CodexAsyncMessageResolution.objects.filter(session_id=session_id).values_list('call_id', flat=True)
            for identifier in resolved_ids:
                if identifier in messages:
                    messages[identifier]['resolved'] = True
        return list(messages.values())


async def list_open_async_messages(session_id: str) -> list[dict]:
    """List only eligible unresolved messages for the specified Codex session."""
    from asgiref.sync import sync_to_async
    from twicc.core.enums import Provider
    from twicc.core.models import Session

    if not await Session.objects.filter(pk=session_id, provider=Provider.CODEX).aexists():
        raise AsyncMessageNotEligible('Codex session not found')
    messages = await sync_to_async(read_async_messages)(session_id)
    return [{key: row[key] for key in ('id', 'text', 'line_num', 'source')}
            for row in messages if row['pin_eligible'] and not row['resolved']]


def _resolution_candidate(session_id: str, call_id: str):
    """Decode the candidate outside the shared write lock."""
    from django.db.migrations.recorder import MigrationRecorder
    from twicc.core.content_storage.readers import effective_current, load_current
    from twicc.core.enums import Provider
    from twicc.core.models import CodexAsyncMessageResolution, Session, SessionItem

    if not Session.objects.filter(pk=session_id, provider=Provider.CODEX).exists():
        raise AsyncMessageNotEligible('Codex session not found')
    if CodexAsyncMessageResolution.objects.filter(session_id=session_id, call_id=call_id).exists():
        return None
    cutoff = (MigrationRecorder.Migration.objects.filter(app='core', name='0202_sessionitem_async_message')
              .values_list('applied', flat=True).first())
    rows = (SessionItem.objects.filter(session_id=session_id, async_message_id=call_id)
            .order_by('line_num').defer('content').iterator(chunk_size=64))
    for row in rows:
        load_current([row])
        try:
            parsed = orjson.loads(effective_current(row))
        except orjson.JSONDecodeError:
            continue
        value = async_message(parsed) if isinstance(parsed, dict) else None
        if value is None:
            continue
        if value[0] != call_id or not cutoff or not row.timestamp or row.timestamp <= cutoff:
            raise AsyncMessageNotEligible('Async message is not eligible')
        legacy_content = effective_current(row) if row.current_content_id is None else None
        return row.pk, row.line_num, row.timestamp, cutoff, row.current_content_id, legacy_content
    raise AsyncMessageNotEligible('Async message not found')


def _record_resolution(session_id: str, call_id: str, candidate) -> bool:
    """Revalidate the candidate and insert under the caller's write lock."""
    from django.db import transaction
    from django.db.migrations.recorder import MigrationRecorder
    from twicc.core.enums import Provider
    from twicc.core.models import CodexAsyncMessageResolution, Session, SessionItem

    with transaction.atomic():
        if not Session.objects.filter(pk=session_id, provider=Provider.CODEX).exists():
            raise AsyncMessageNotEligible('Codex session not found')
        if CodexAsyncMessageResolution.objects.filter(session_id=session_id, call_id=call_id).exists():
            return False
        if candidate is None:
            raise AsyncMessageNotEligible('Async message is no longer available')
        pk, line_num, timestamp, cutoff, content_id, legacy_content = candidate
        current_cutoff = (MigrationRecorder.Migration.objects.filter(app='core', name='0202_sessionitem_async_message')
                          .values_list('applied', flat=True).first())
        first = (SessionItem.objects.filter(session_id=session_id, async_message_id=call_id)
                 .order_by('line_num').values_list('pk', 'line_num', 'timestamp', 'current_content_id').first())
        if current_cutoff != cutoff or first != (pk, line_num, timestamp, content_id):
            raise AsyncMessageNotEligible('Async message changed while resolving')
        if content_id is None and not SessionItem.objects.filter(pk=pk, content=legacy_content).exists():
            raise AsyncMessageNotEligible('Async message changed while resolving')
        already_answered = SessionItem.objects.filter(session_id=session_id, async_message_reply_to=call_id,
                                                       line_num__gt=line_num).exists()
        _, created = CodexAsyncMessageResolution.objects.get_or_create(session_id=session_id, call_id=call_id)
        return created and not already_answered


async def resolve_async_message(session_id: str, call_id: str) -> dict:
    """Explicitly resolve one eligible call ID without sending or editing chat text."""
    if not isinstance(session_id, str) or not session_id or not isinstance(call_id, str) or not call_id.strip():
        raise AsyncMessageNotEligible('Invalid session or call ID')
    task = asyncio.create_task(_resolve_and_publish(session_id, call_id))
    _resolution_tasks.add(task)
    task.add_done_callback(_resolution_tasks.discard)
    return await asyncio.shield(task)


async def _resolve_and_publish(session_id: str, call_id: str) -> dict:
    from asgiref.sync import sync_to_async
    from channels.layers import get_channel_layer
    from twicc.pending_session_attributes import read_session_visibility_flags
    from twicc.providers.db_writer import run_under_db_write_lock

    candidate = await sync_to_async(_resolution_candidate)(session_id, call_id)
    changed = await run_under_db_write_lock(lambda: sync_to_async(_record_resolution)(session_id, call_id, candidate))
    if changed:
        try:
            if not (await sync_to_async(read_session_visibility_flags)(session_id)).hidden:
                channel_layer = get_channel_layer()
                await channel_layer.group_send('updates', {
                    'type': 'broadcast',
                    'data': {'type': 'codex_async_message_resolved', 'session_id': session_id, 'call_id': call_id},
                })
        except Exception:
            # The committed resolution remains authoritative on the next read.
            logger.warning('Could not broadcast async message resolution', exc_info=True)
    return {'resolved': True, 'changed': changed, 'id': call_id}
