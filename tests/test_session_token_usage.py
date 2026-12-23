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
                                     token_total=100, reasoning_token_total=20, token_total_complete=True,
                                     token_window={'boundary': 1, 'total': 100})
    job = ReplaceCodexHistoryJob(Provider.CODEX, session.id, [], 0, 0, 0, None)
    _begin_replace_codex_history(job)
    session.refresh_from_db()
    assert session.token_total is None
    assert session.reasoning_token_total is None
    assert session.token_total_complete is False
    assert session.token_window is None


@pytest.mark.django_db
def test_raw_initial_sync_append_invalidates_cached_total():
    from twicc.providers.db_writer import UpdateSessionPayload, _apply_update_session_payload
    project = Project.objects.create(id='raw-token-test')
    session = Session.objects.create(id='raw-token-session', provider=Provider.CLAUDE_CODE, project=project,
                                     token_total=100, token_total_complete=True, compute_version=1,
                                     token_window={'boundary': 1, 'total': 100})
    payload = UpdateSessionPayload(Provider.CLAUDE_CODE, session, [(1, '{}')], 3, 1, 1.0, True, False)
    _apply_update_session_payload(payload)
    session.refresh_from_db()
    assert session.token_total is None
    assert session.token_total_complete is False
    assert session.token_window is None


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


def codex_content_sample(identifier, start_ms, end_ms, count, *, ordinal=None):
    record = {'timestamp': '2026-12-20T12:00:00Z', 'type': 'event_msg', 'payload': {
        'type': 'item_completed', 'item': {'type': 'AgentMessage', 'id': identifier,
            'content': [{'type': 'Text', 'text': 'Example'}]},
        'started_at_ms': start_ms, 'completed_at_ms': end_ms, 'content_token_count': count}}
    if ordinal is not None:
        record['ordinal'] = ordinal
    return record


@pytest.mark.django_db
def test_codex_content_rate_live_late_and_background_recompute(tmp_path):
    from datetime import UTC, datetime
    from twicc.core.serializers import serialize_session
    project = Project.objects.create(id='codex-rate-test')
    session = Session.objects.create(id='codex-rate-session', project=project, provider=Provider.CODEX)
    path = tmp_path / 'rate.jsonl'
    base = 1797768000000
    first = codex_content_sample('m1', base, base + 3181, 158)
    path.write_bytes(orjson.dumps(first) + b'\n')
    compute = CodexSessionCompute()
    drain_live_sync(compute, session, path)
    assert session.output_token_rate == pytest.approx(158000 / 3181)
    assert session.output_token_rate_at == datetime.fromtimestamp((base + 3181) / 1000, UTC)
    row = serialize_session(session)
    assert row['output_token_rate'] == pytest.approx(158000 / 3181)
    assert row['output_token_rate_at'] == session.output_token_rate_at.isoformat()
    late = codex_content_sample('older', base - 2000, base - 500, 100)
    latest = codex_content_sample('m2', base + 4000, base + 5601, 65)
    invalid = codex_content_sample('bad', base + 9000, base + 11000, None)
    with path.open('ab') as out:
        for record in (first, late, latest, invalid):
            out.write(orjson.dumps(record) + b'\n')
    drain_live_sync(CodexSessionCompute(), session, path)
    assert session.output_token_rate == pytest.approx(65000 / 1601)
    assert session.output_token_rate_at == datetime.fromtimestamp((base + 5601) / 1000, UTC)
    session.output_token_rate = None
    session.output_token_rate_at = None
    session.save(update_fields=['output_token_rate', 'output_token_rate_at'])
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
    assert session.output_token_rate == pytest.approx(65000 / 1601)
    assert session.output_token_rate_at == datetime.fromtimestamp((base + 5601) / 1000, UTC)


def test_codex_content_rate_rejects_unreliable_telemetry():
    from twicc.core.models import SessionItem
    compute = CodexSessionCompute()
    item = SessionItem(session_id='rate-unit', line_num=1)
    base = 1797768000000
    for count, start, finish in [(19, base, base + 2000), (20, base, base + 999),
                                  (None, base, base + 2000), (True, base, base + 2000),
                                  (100, True, base + 2000), (100, base + 2000, base),
                                  (100, 0, base), (100, base, 10**30)]:
        assert compute.output_rate_sample(item, codex_content_sample('x', start, finish, count)) is None
    not_message = codex_content_sample('x', base, base + 2000, 100)
    not_message['payload']['item']['type'] = 'CommandExecution'
    assert compute.output_rate_sample(item, not_message) is None


@pytest.mark.django_db
def test_codex_content_rate_excludes_copied_fork_history(tmp_path):
    project = Project.objects.create(id='codex-rate-fork')
    session = Session.objects.create(id='codex-rate-child', project=project, provider=Provider.CODEX)
    base = 1797768000000
    meta = {'type': 'session_meta', 'timestamp': '2026-12-20T12:00:00Z', 'ordinal': 0,
            'payload': {'id': session.id, 'forked_from_id': 'parent', 'subagent_history_start_ordinal': 10}}
    copied = codex_content_sample('copy', base + 10000, base + 13000, 150, ordinal=5)
    own = codex_content_sample('own', base, base + 1601, 65, ordinal=10)
    path = tmp_path / 'fork-rate.jsonl'
    path.write_bytes(b''.join(orjson.dumps(record) + b'\n' for record in (meta, copied, own)))
    drain_live_sync(CodexSessionCompute(), session, path)
    assert session.output_token_rate == pytest.approx(65000 / 1601)
    session.output_token_rate = None
    session.output_token_rate_at = None
    session.save(update_fields=['output_token_rate', 'output_token_rate_at'])
    queue = Queue()
    compute = CodexSessionCompute()
    compute.compute_session_metadata(session.id, queue, run_id=0)
    while True:
        try:
            update = orjson.loads(queue.get_nowait())
        except Empty:
            break
        if update.get('type') == 'session_complete':
            compute.apply_session_complete(update)
    session.refresh_from_db()
    assert session.output_token_rate == pytest.approx(65000 / 1601)


@pytest.mark.django_db
def test_codex_late_background_compute_cannot_overwrite_newer_rate(tmp_path):
    from datetime import UTC, datetime
    project = Project.objects.create(id='codex-rate-race')
    session = Session.objects.create(id='codex-rate-race-session', project=project, provider=Provider.CODEX)
    base = 1797768000000
    path = tmp_path / 'race.jsonl'
    path.write_bytes(orjson.dumps(codex_content_sample('m', base, base + 2000, 100)) + b'\n')
    compute = CodexSessionCompute()
    drain_live_sync(compute, session, path)
    session.output_token_rate = None
    session.output_token_rate_at = None
    session.save(update_fields=['output_token_rate', 'output_token_rate_at'])
    queue = Queue()
    compute.compute_session_metadata(session.id, queue, run_id=0)
    future = datetime.fromtimestamp((base + 5000) / 1000, UTC)
    Session.objects.filter(id=session.id).update(output_token_rate=99, output_token_rate_at=future)
    while True:
        try:
            update = orjson.loads(queue.get_nowait())
        except Empty:
            break
        if update.get('type') == 'session_complete':
            compute.apply_session_complete(update)
    session.refresh_from_db()
    assert session.output_token_rate == 99
    assert session.output_token_rate_at == future


@pytest.mark.django_db
def test_codex_history_replacement_fences_old_rate_backfill(tmp_path):
    from twicc.providers.codex.rollout_migration import ReplaceCodexHistoryJob, _begin_replace_codex_history
    project = Project.objects.create(id='codex-rate-replace')
    session = Session.objects.create(id='codex-rate-replace-session', project=project, provider=Provider.CODEX)
    base = 1797768000000
    path = tmp_path / 'replace.jsonl'
    path.write_bytes(orjson.dumps(codex_content_sample('m', base, base + 2000, 100)) + b'\n')
    compute = CodexSessionCompute()
    drain_live_sync(compute, session, path)
    queue = Queue()
    compute.compute_session_metadata(session.id, queue, run_id=0)
    _begin_replace_codex_history(ReplaceCodexHistoryJob(Provider.CODEX, session.id, [], 0, 0, 0, None))
    while True:
        try:
            update = orjson.loads(queue.get_nowait())
        except Empty:
            break
        if update.get('type') == 'session_complete':
            compute.apply_session_complete(update)
    session.refresh_from_db()
    assert session.output_token_rate is None
    assert session.output_token_rate_at is None


@pytest.mark.django_db(transaction=True)
def test_codex_content_rate_is_sent_in_watcher_session_update(tmp_path, monkeypatch):
    import asyncio
    from types import SimpleNamespace
    from unittest.mock import AsyncMock
    from watchfiles import Change
    from tests.db_write_helpers import run_with_writer
    from twicc import search
    from twicc.core.models import SessionType
    from twicc.providers.codex.sessions_watcher import CodexSessionsWatcher
    from twicc.providers.sessions_watcher import ParsedSessionFile

    monkeypatch.setattr(search, 'is_initialized', lambda: False)
    project = Project.objects.create(id='codex-rate-watcher', directory=str(tmp_path))
    watcher = CodexSessionsWatcher()
    session = Session.objects.create(id='codex-rate-watcher-session', project=project, provider=Provider.CODEX,
                                     user_message_count=1, compute_version=watcher.get_compute().compute_version)
    path = tmp_path / 'rollout.jsonl'
    base = 1797768000000
    path.write_bytes(orjson.dumps(codex_content_sample('m', base, base + 1100, 46)) + b'\n')
    parsed = ParsedSessionFile(project.id, session.id, SessionType.SESSION, str(path))
    sent = []
    async def group_send(group, envelope):
        sent.append(envelope['data'])
    async def scenario():
        channel = SimpleNamespace(group_send=AsyncMock(side_effect=group_send))
        await watcher._process_parsed_session_change(path, parsed, Change.modified, channel)
    run_with_writer(scenario)
    frames = [frame for frame in sent if frame['type'] == 'session_updated']
    assert len(frames) == 1
    assert frames[0]['session']['output_token_rate'] == pytest.approx(46000 / 1100)
    assert frames[0]['session']['output_token_rate_at'] is not None
