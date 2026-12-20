"""User-directed async messages use stable ids across ingestion and reload."""
import asyncio
from queue import Empty, Queue

import orjson
import pytest
from django.test import AsyncClient

from tests.live_sync_helpers import drain_live_sync
from twicc.core.enums import ItemDisplayLevel, ItemKind, Provider
from twicc.core.models import Project, Session
from twicc.core.serializers import serialize_session_items_metadata
from twicc.providers.codex.compute import CodexSessionCompute


def call(identifier, text):
    return {'timestamp': '2026-12-20T12:00:00Z', 'type': 'response_item', 'payload': {
        'type': 'function_call', 'name': 'send_message_to_user_async', 'call_id': identifier,
        'arguments': orjson.dumps({'message': text}).decode()}}


def delivery(identifier, text):
    return {'timestamp': '2026-12-20T12:00:01Z', 'type': 'event_msg', 'payload': {
        'type': 'item_completed', 'item': {'type': 'AgentMessage', 'id': identifier,
        'delivery': 'async', 'phase': 'final_answer', 'content': [{'type': 'Text', 'text': text}]}}}


@pytest.mark.django_db(transaction=True)
def test_live_reload_and_indexed_hydration(tmp_path):
    project = Project.objects.create(id='async-messages-project')
    session = Session.objects.create(id='async-messages-session', project=project, provider=Provider.CODEX)
    records = [call('call_a', 'Question'), delivery('call_a', 'Canonical question'),
               call('call_b', 'Question'), delivery('call_c', 'Informational update')]
    path = tmp_path / 'rollout.jsonl'
    path.write_bytes(b''.join(orjson.dumps(row) + b'\n' for row in records))
    compute = CodexSessionCompute()
    drain_live_sync(compute, session, path)
    def verify():
        metadata = serialize_session_items_metadata(session.items.all())
        assert [(row['async_message_id'], row['async_message_source']) for row in metadata] == [
            ('call_a', 'call'), ('call_a', 'delivery'), ('call_b', 'call'), ('call_c', 'delivery')]
        assert all(row['kind'] == ItemKind.ASSISTANT_MESSAGE and row['display_level'] == ItemDisplayLevel.ALWAYS for row in metadata)
    verify()
    client = AsyncClient()
    response = asyncio.run(client.get(f'/api/projects/{project.id}/sessions/{session.id}/async-messages/'))
    assert response.status_code == 200
    assert response.json()['messages'] == [
        {'id': 'call_a', 'text': 'Canonical question', 'line_num': 1, 'source': 'delivery'},
        {'id': 'call_b', 'text': 'Question', 'line_num': 3, 'source': 'call'},
        {'id': 'call_c', 'text': 'Informational update', 'line_num': 4, 'source': 'delivery'},
    ]
    session.items.update(async_message_id=None, async_message_source=None)
    queue = Queue()
    compute.compute_session_metadata(session.id, queue, run_id=0)
    while True:
        try:
            update = orjson.loads(queue.get_nowait())
        except Empty:
            break
        if update.get('type') == 'session_complete':
            compute.apply_session_complete(update)
    verify()


def test_widget_only_and_malformed_do_not_become_async_message():
    from twicc.providers.codex.async_messages import async_message
    assert async_message({'type': 'event_msg', 'payload': {'type': 'item_completed', 'item': {
        'type': 'AgentMessage', 'id': 'widget', 'delivery': 'async', 'questions': [{'title': 'Pick'}]}}}) is None
    invalid = call('a', 'x')
    invalid['payload']['arguments'] = '{'
    assert async_message(invalid) is None
    multiple = delivery('a', 'First ')
    multiple['payload']['item']['content'].append({'type': 'Text', 'text': 'second'})
    assert async_message(multiple) == ('a', 'delivery', 'First second')


@pytest.mark.django_db(transaction=True)
def test_subagent_hydration_checks_parent(tmp_path):
    project = Project.objects.create(id='async-child-project')
    parent = Session.objects.create(id='async-parent', project=project, provider=Provider.CODEX, file_path='/parent')
    child = Session.objects.create(id='async-child', project=project, provider=Provider.CODEX,
                                   parent_session=parent, type='subagent', file_path='/child')
    path = tmp_path / 'child.jsonl'
    path.write_bytes(orjson.dumps(call('child-call', 'Child question')) + b'\n')
    drain_live_sync(CodexSessionCompute(), child, path)
    client = AsyncClient()
    url = f'/api/projects/{project.id}/sessions/{parent.id}/subagent/{child.id}/async-messages/'
    response = asyncio.run(client.get(url))
    assert response.status_code == 200
    assert response.json()['messages'][0]['id'] == 'child-call'
    assert asyncio.run(client.get(url.replace(parent.id, 'not-parent'))).status_code == 404


def test_native_async_sdk_item_neither_streams_nor_marks_final():
    from types import SimpleNamespace
    from openai_codex.generated.v2_all import (
        AgentMessageDeltaNotification, ItemStartedNotification, ItemCompletedNotification,
    )
    from tests.test_codex_stream_retirement import _agent

    agent = _agent()
    item = {'id': 'async-id', 'type': 'agentMessage', 'text': 'Update',
            'phase': 'final_answer', 'delivery': 'async'}
    base = {'threadId': agent.session_id, 'turnId': 'turn', 'item': item}
    started = ItemStartedNotification.model_validate({**base, 'startedAtMs': 1})
    completed = ItemCompletedNotification.model_validate({**base, 'completedAtMs': 2})
    delta = AgentMessageDeltaNotification.model_validate({
        'threadId': agent.session_id, 'turnId': 'turn', 'itemId': 'async-id', 'delta': 'Update'})
    async def run():
        for method, payload in [('item/started', started), ('item/agentMessage/delta', delta),
                                ('item/completed', completed)]:
            await agent._handle_stream_event(SimpleNamespace(method=method, payload=payload))
    asyncio.run(run())
    agent._broadcast_stream_event.assert_not_awaited()
    assert not agent._completion_finals
