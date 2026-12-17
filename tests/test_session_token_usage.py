"""Token totals use provider accounting without rescanning on list reads."""
from queue import Empty, Queue

import orjson
import pytest

from tests.live_sync_helpers import drain_live_sync
from twicc.core.enums import Provider
from twicc.core.models import Project, Session
from twicc.providers.claude_code.compute import ClaudeCodeSessionCompute
from twicc.providers.codex.compute import CodexSessionCompute


@pytest.mark.django_db
@pytest.mark.parametrize('provider', [Provider.CLAUDE_CODE, Provider.CODEX])
def test_usage_live_and_recompute(provider, tmp_path):
    timestamp = '2026-10-08T00:00:00Z'
    if provider == Provider.CLAUDE_CODE:
        compute = ClaudeCodeSessionCompute()
        message = {'timestamp': timestamp, 'type': 'assistant', 'uuid': 'a', 'message': {
            'id': 'm1', 'model': 'claude-sonnet-4-6', 'content': [{'type': 'text', 'text': 'x'}],
            'usage': {'input_tokens': 10, 'output_tokens': 5, 'cache_read_input_tokens': 20,
                      'cache_creation_input_tokens': 3}}}
        records = [message, {**message, 'uuid': 'b'}]
        expected, reasoning = 38, None
    else:
        compute = CodexSessionCompute()
        message = {'timestamp': timestamp, 'type': 'event_msg', 'payload': {'type': 'token_count', 'info': {
            'total_token_usage': {'total_tokens': 35}, 'last_token_usage': {
                'input_tokens': 30, 'cached_input_tokens': 20, 'output_tokens': 5,
                'reasoning_output_tokens': 2, 'total_tokens': 35}}}}
        records = [message, message]
        expected, reasoning = 35, 2
    project = Project.objects.create(id='token-test')
    session = Session.objects.create(id='token-session', provider=provider, project=project)
    path = tmp_path / 'usage.jsonl'
    path.write_bytes(b''.join(orjson.dumps(r) + b'\n' for r in records))
    drain_live_sync(compute, session, path)
    session.refresh_from_db()
    assert (session.token_total, session.reasoning_token_total) == (expected, reasoning)
    from twicc.core.serializers import serialize_session
    snapshot = serialize_session(session)
    assert snapshot['token_total'] == expected
    assert snapshot['reasoning_token_total'] == reasoning

    # A new compute instance must seed deduplication from persisted history.
    with path.open('ab') as out:
        out.write(orjson.dumps(message) + b'\n')
    compute = ClaudeCodeSessionCompute() if provider == Provider.CLAUDE_CODE else CodexSessionCompute()
    drain_live_sync(compute, session, path)
    assert (session.token_total, session.reasoning_token_total) == (expected, reasoning)
    if provider == Provider.CLAUDE_CODE:
        fresh = {**message, 'uuid': 'c', 'message': {**message['message'], 'id': 'm2'}}
    else:
        fresh = {**message, 'payload': {**message['payload'], 'info': {
            **message['payload']['info'], 'total_token_usage': {'total_tokens': 70}}}}
    with path.open('ab') as out:
        out.write(orjson.dumps(fresh) + b'\n')
    drain_live_sync(compute, session, path)
    expected *= 2
    if reasoning is not None:
        reasoning *= 2
    assert (session.token_total, session.reasoning_token_total) == (expected, reasoning)
    session.token_total = None
    session.reasoning_token_total = None
    session.save(update_fields=['token_total', 'reasoning_token_total'])
    queue = Queue()
    compute.compute_session_metadata(session.id, queue, run_id=0)
    while True:
        try:
            update = orjson.loads(queue.get_nowait())
        except Empty:
            break
        if update.get('type') == 'session_complete':
            compute.apply_session_complete(update)
    session.refresh_from_db()
    assert (session.token_total, session.reasoning_token_total) == (expected, reasoning)


def test_claude_stream_rate_uses_message_interval(monkeypatch):
    import asyncio
    from unittest.mock import AsyncMock
    from claude_agent_sdk import StreamEvent
    from tests.test_claude_completion import make_agent, feed
    from twicc.providers.claude_code.agent import agent as agent_module
    from twicc.providers import db_writer

    real_time = agent_module.time
    class Clock:
        def __init__(self):
            self.readings = iter([10.0, 12.0])
        def monotonic(self):
            return next(self.readings)
        def __getattr__(self, name):
            return getattr(real_time, name)
    monkeypatch.setattr(agent_module, 'time', Clock())
    written = []
    async def lock(factory):
        # Capture the actual ORM write without touching persistent state.
        await factory()
    class Query:
        def update(self, **values):
            written.append(values)
    monkeypatch.setattr(Session.objects, 'filter', lambda **kwargs: Query())
    monkeypatch.setattr(db_writer, 'run_under_db_write_lock', lock)
    broadcast = AsyncMock()
    monkeypatch.setattr(db_writer, 'broadcast_session_updated', broadcast)
    agent = make_agent()
    events = [
        {'type': 'message_start', 'message': {'id': 'm', 'type': 'message', 'role': 'assistant'}},
        {'type': 'message_delta', 'usage': {'output_tokens': 100}},
        {'type': 'message_stop'},
    ]
    asyncio.run(feed(agent, [StreamEvent(uuid=str(i), session_id=agent.session_id, event=e)
                             for i, e in enumerate(events)]))
    assert len(written) == 1
    assert written[0]['output_token_rate'] == 50.0
    assert written[0]['output_token_rate_at'].tzinfo is not None
    broadcast.assert_awaited_once_with(agent.session_id)


@pytest.mark.django_db
def test_empty_live_baseline_stays_unknown_until_usage(tmp_path):
    project = Project.objects.create(id='empty-token-test')
    session = Session.objects.create(id='empty-token-session', provider=Provider.CLAUDE_CODE, project=project)
    path = tmp_path / 'usage.jsonl'
    user = {'type': 'user', 'timestamp': '2026-10-08T00:00:00Z', 'uuid': 'u',
            'message': {'role': 'user', 'content': 'Hello'}}
    path.write_bytes(orjson.dumps(user) + b'\n')
    compute = ClaudeCodeSessionCompute()
    drain_live_sync(compute, session, path)
    assert session.token_total is None
    assert session.token_total_complete is True
    assistant = {'type': 'assistant', 'timestamp': '2026-10-08T00:00:01Z', 'uuid': 'a',
                 'message': {'id': 'm', 'model': 'claude-sonnet-4-6',
                             'content': [{'type': 'text', 'text': 'Hi'}],
                             'usage': {'input_tokens': 10, 'output_tokens': 5}}}
    with path.open('ab') as out:
        out.write(orjson.dumps(assistant) + b'\n')
    drain_live_sync(ClaudeCodeSessionCompute(), session, path)
    assert session.token_total == 15


@pytest.mark.django_db
def test_codex_replaced_history_discards_old_totals():
    from twicc.providers.codex.rollout_migration import ReplaceCodexHistoryJob, _begin_replace_codex_history
    project = Project.objects.create(id='replaced-token-test')
    session = Session.objects.create(id='replaced-token-session', provider=Provider.CODEX, project=project,
                                     token_total=100, reasoning_token_total=20, token_total_complete=True)
    job = ReplaceCodexHistoryJob(Provider.CODEX, session.id, [], 0, 0, 0, None)
    _begin_replace_codex_history(job)
    session.refresh_from_db()
    assert session.token_total is None
    assert session.reasoning_token_total is None
    assert session.token_total_complete is False


@pytest.mark.django_db
def test_raw_initial_sync_append_invalidates_cached_total():
    from twicc.providers.db_writer import UpdateSessionPayload, _apply_update_session_payload
    project = Project.objects.create(id='raw-token-test')
    session = Session.objects.create(id='raw-token-session', provider=Provider.CLAUDE_CODE, project=project,
                                     token_total=100, token_total_complete=True, compute_version=1)
    payload = UpdateSessionPayload(Provider.CLAUDE_CODE, session, [(1, '{}')], 3, 1, 1.0, True, False)
    _apply_update_session_payload(payload)
    session.refresh_from_db()
    assert session.token_total is None
    assert session.token_total_complete is False


@pytest.mark.django_db
def test_codex_fork_counts_only_own_usage_across_restart_and_recompute(tmp_path):
    timestamp = '2026-10-08T00:00:00Z'
    project = Project.objects.create(id='fork-token-test')
    session = Session.objects.create(id='fork-token-session', provider=Provider.CODEX, project=project)
    meta = {'type': 'session_meta', 'timestamp': timestamp, 'ordinal': 0, 'payload': {
        'id': session.id, 'forked_from_id': 'parent', 'subagent_history_start_ordinal': 10}}
    def usage(ordinal, cumulative, input_tokens, output_tokens, reasoning):
        return {'type': 'event_msg', 'timestamp': timestamp, 'ordinal': ordinal, 'payload': {
            'type': 'token_count', 'info': {'total_token_usage': {'total_tokens': cumulative},
                'last_token_usage': {'input_tokens': input_tokens, 'cached_input_tokens': 0,
                                     'output_tokens': output_tokens, 'reasoning_output_tokens': reasoning}}}}
    copied = usage(5, 50, 40, 10, 3)
    duplicate = usage(10, 50, 40, 10, 3)
    own = usage(11, 70, 15, 5, 4)
    path = tmp_path / 'fork.jsonl'
    path.write_bytes(b''.join(orjson.dumps(row) + b'\n' for row in [meta, copied]))
    drain_live_sync(CodexSessionCompute(), session, path)
    assert session.token_total is None
    with path.open('ab') as out:
        out.write(orjson.dumps(duplicate) + b'\n' + orjson.dumps(own) + b'\n')
    compute = CodexSessionCompute()
    drain_live_sync(compute, session, path)
    assert (session.token_total, session.reasoning_token_total) == (20, 4)
    session.token_total = None
    session.reasoning_token_total = None
    session.save(update_fields=['token_total', 'reasoning_token_total'])
    queue = Queue()
    compute.compute_session_metadata(session.id, queue, run_id=0)
    while True:
        try:
            update = orjson.loads(queue.get_nowait())
        except Empty:
            break
        if update.get('type') == 'session_complete':
            compute.apply_session_complete(update)
    session.refresh_from_db()
    assert (session.token_total, session.reasoning_token_total) == (20, 4)


def test_claude_result_discards_interrupted_rate_measurement(monkeypatch):
    import asyncio
    from unittest.mock import AsyncMock
    from claude_agent_sdk import StreamEvent
    from tests.test_claude_completion import make_agent, feed, result
    from twicc.providers.claude_code.agent import agent as agent_module
    from twicc.providers import db_writer

    real_time = agent_module.time
    class Clock:
        def __init__(self):
            self.readings = iter([10.0, 50.0])
        def monotonic(self):
            return next(self.readings)
        def __getattr__(self, name):
            return getattr(real_time, name)
    monkeypatch.setattr(agent_module, 'time', Clock())
    broadcast = AsyncMock()
    lock = AsyncMock()
    monkeypatch.setattr(db_writer, 'broadcast_session_updated', broadcast)
    monkeypatch.setattr(db_writer, 'run_under_db_write_lock', lock)
    agent = make_agent()
    events = [
        StreamEvent(uuid='start', session_id=agent.session_id, event={
            'type': 'message_start', 'message': {'id': 'm', 'type': 'message', 'role': 'assistant'}}),
        result(),
        StreamEvent(uuid='late-usage', session_id=agent.session_id,
                    event={'type': 'message_delta', 'usage': {'output_tokens': 200}}),
        StreamEvent(uuid='late-stop', session_id=agent.session_id, event={'type': 'message_stop'}),
    ]
    asyncio.run(feed(agent, events))
    lock.assert_not_awaited()
    broadcast.assert_not_awaited()
