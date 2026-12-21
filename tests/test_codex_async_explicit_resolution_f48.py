"""Explicit async resolutions survive transcript refresh and stay session scoped."""

import asyncio
from datetime import UTC, datetime
from queue import Empty, Queue
from unittest.mock import AsyncMock, Mock

import orjson
import pytest
from django.db.migrations.recorder import MigrationRecorder
from django.test import AsyncClient

from tests.live_sync_helpers import drain_live_sync
from tests.test_codex_async_messages_f48 import call, delivery, user_reply
from twicc.core.enums import Provider
from twicc.core.models import CodexAsyncMessageResolution, Project, Session
from twicc.providers.codex.async_messages import (
    AsyncMessageNotEligible, list_open_async_messages, resolve_async_message,
)
from twicc.providers.codex.compute import CodexSessionCompute

pytestmark = pytest.mark.django_db(transaction=True)


def setup_chat(tmp_path, *, hidden=False):
    MigrationRecorder.Migration.objects.filter(app='core', name='0202_sessionitem_async_message').update(
        applied=datetime(2026, 12, 19, tzinfo=UTC))
    project = Project.objects.create(id='explicit-resolution-project')
    session = Session.objects.create(id='explicit-resolution-chat', project=project, provider=Provider.CODEX,
                                     hidden=hidden, file_path='explicit-resolution.jsonl')
    other = Session.objects.create(id='other-chat', project=project, provider=Provider.CODEX, file_path='other.jsonl')
    old = call('old', 'Old question')
    old['timestamp'] = '2026-12-18T12:00:00Z'
    undated = call('undated', 'Old unknown')
    undated.pop('timestamp')
    records = [call('a', 'Same question'), delivery('a', 'Same question'), call('b', 'Same question'),
               call('c', 'Unrelated update'), user_reply('Yes, that is correct.'), old, undated]
    path = tmp_path / 'rollout.jsonl'
    path.write_bytes(b''.join(orjson.dumps(row) + b'\n' for row in records))
    compute = CodexSessionCompute()
    drain_live_sync(compute, session, path)
    return project, session, other, compute


def test_explicit_resolution_keeps_other_ids_and_survives_reload_and_recompute(tmp_path, monkeypatch):
    from twicc.providers import db_writer

    project, session, other, compute = setup_chat(tmp_path)
    monkeypatch.setattr(db_writer, '_db_write_lock', asyncio.Lock())
    monkeypatch.setattr(db_writer, '_db_writer_stop_event', asyncio.Event())
    send = AsyncMock()
    monkeypatch.setattr('channels.layers.get_channel_layer', lambda: Mock(group_send=send))

    async def run():
        assert [row['id'] for row in await list_open_async_messages(session.id)] == ['a', 'b', 'c']
        assert await resolve_async_message(session.id, 'a') == {'resolved': True, 'changed': True, 'id': 'a'}
        assert await resolve_async_message(session.id, 'a') == {'resolved': True, 'changed': False, 'id': 'a'}
        assert [row['id'] for row in await list_open_async_messages(session.id)] == ['b', 'c']
        for chat_id, identifier in [(other.id, 'a'), (session.id, 'old'), (session.id, 'undated'),
                                    (session.id, 'missing')]:
            with pytest.raises(AsyncMessageNotEligible):
                await resolve_async_message(chat_id, identifier)
        response = await AsyncClient().get(f'/api/projects/{project.id}/sessions/{session.id}/async-messages/')
        return {row['id']: row for row in response.json()['messages']}

    messages = asyncio.run(run())
    assert messages['a']['resolved'] and not messages['b']['resolved'] and not messages['c']['resolved']
    assert messages['a']['text'] == messages['b']['text'] == 'Same question'
    send.assert_awaited_once_with('updates', {'type': 'broadcast', 'data': {
        'type': 'codex_async_message_resolved', 'session_id': session.id, 'call_id': 'a'}})
    assert CodexAsyncMessageResolution.objects.filter(session=session).count() == 1
    session.items.update(async_message_id=None, async_message_source=None, async_message_reply_to=None)
    assert asyncio.run(resolve_async_message(session.id, 'a'))['changed'] is False
    queue = Queue()
    compute.compute_session_metadata(session.id, queue, run_id=0)
    while True:
        try:
            update = orjson.loads(queue.get_nowait())
        except Empty:
            break
        if update.get('type') == 'session_complete':
            compute.apply_session_complete(update)
    assert [row['id'] for row in asyncio.run(list_open_async_messages(session.id))] == ['b', 'c']
    assert session.items.count() == 7


def test_hidden_resolution_does_not_broadcast_and_failure_does_not_undo_commit(tmp_path, monkeypatch):
    from twicc.providers import db_writer

    _, session, _, _ = setup_chat(tmp_path, hidden=True)
    monkeypatch.setattr(db_writer, '_db_write_lock', asyncio.Lock())
    monkeypatch.setattr(db_writer, '_db_writer_stop_event', asyncio.Event())
    send = AsyncMock(side_effect=RuntimeError('channel unavailable'))
    monkeypatch.setattr('channels.layers.get_channel_layer', lambda: Mock(group_send=send))
    assert asyncio.run(resolve_async_message(session.id, 'a'))['changed']
    send.assert_not_awaited()
    session.hidden = False
    session.save(update_fields=['hidden'])
    assert asyncio.run(resolve_async_message(session.id, 'b'))['changed']
    send.assert_awaited_once()
    assert set(CodexAsyncMessageResolution.objects.filter(session=session).values_list('call_id', flat=True)) == {'a', 'b'}
    assert [row['id'] for row in asyncio.run(list_open_async_messages(session.id))] == ['c']


def test_replaced_source_between_preflight_and_write_is_not_resolved(tmp_path):
    from twicc.providers.codex.async_messages import _record_resolution, _resolution_candidate

    _, session, _, _ = setup_chat(tmp_path)
    candidate = _resolution_candidate(session.id, 'a')
    session.items.filter(line_num=1).update(current_content=None, content=orjson.dumps(call('different', 'Changed')).decode())
    with pytest.raises(AsyncMessageNotEligible):
        _record_resolution(session.id, 'a', candidate)
    assert not CodexAsyncMessageResolution.objects.filter(session=session).exists()


def test_previously_targeted_reply_is_already_resolved_without_duplicate_event(tmp_path, monkeypatch):
    from twicc.core.models import SessionItem
    from twicc.providers import db_writer

    _, session, _, _ = setup_chat(tmp_path)
    SessionItem.objects.create(session=session, line_num=8, content='{}', async_message_reply_to='b')
    monkeypatch.setattr(db_writer, '_db_write_lock', asyncio.Lock())
    monkeypatch.setattr(db_writer, '_db_writer_stop_event', asyncio.Event())
    send = AsyncMock()
    monkeypatch.setattr('channels.layers.get_channel_layer', lambda: Mock(group_send=send))
    assert asyncio.run(resolve_async_message(session.id, 'b')) == {'resolved': True, 'changed': False, 'id': 'b'}
    send.assert_not_awaited()
    assert CodexAsyncMessageResolution.objects.filter(session=session, call_id='b').exists()
