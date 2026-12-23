"""Private provider-reported token facts, live and historical."""
from queue import Empty, Queue

import orjson
import pytest

from tests.live_sync_helpers import drain_live_sync
from twicc.core.enums import Provider
from twicc.core.models import Project, Session
from twicc.core.serializers import serialize_session_item, serialize_session_items_metadata
from twicc.providers.claude_code.compute import ClaudeCodeSessionCompute
from twicc.providers.codex.compute import CodexSessionCompute


def _claude(role, identifier, *, message_id=None, usage=None):
    message = {'role': role, 'content': [{'type': 'text', 'text': identifier}]}
    if message_id:
        message.update(id=message_id, model='claude-sonnet-4-6', usage=usage)
    return {'type': role, 'uuid': identifier, 'timestamp': '2026-12-23T00:00:00Z', 'message': message}


def _usage(input_tokens=10, output_tokens=5):
    return {'input_tokens': input_tokens, 'output_tokens': output_tokens,
            'cache_read_input_tokens': 20, 'cache_creation_input_tokens': 3}


def _codex_user(text):
    return {'type': 'event_msg', 'payload': {'type': 'item_completed', 'item': {
        'type': 'UserMessage', 'id': text, 'content': [{'type': 'text', 'text': text}]}}}


def _codex_assistant(text, count=None):
    payload = {'type': 'item_completed', 'item': {'type': 'AgentMessage', 'id': text,
               'content': [{'type': 'Text', 'text': text}]}}
    if count is not None:
        payload['content_token_count'] = count
    return {'type': 'event_msg', 'payload': payload}


def _codex_usage(total, input_tokens=30, output_tokens=5):
    return {'type': 'event_msg', 'payload': {'type': 'token_count', 'info': {
        'total_token_usage': {'total_tokens': total}, 'last_token_usage': {
            'input_tokens': input_tokens, 'cached_input_tokens': 20, 'output_tokens': output_tokens,
            'reasoning_output_tokens': 2, 'total_tokens': input_tokens + output_tokens}}}}


def _append(path, records):
    with path.open('ab') as out:
        for record in records:
            out.write(orjson.dumps(record) + b'\n')


def _recompute(compute, session):
    queue = Queue()
    compute.compute_session_metadata(session.id, queue, run_id=0)
    while True:
        try:
            row = orjson.loads(queue.get_nowait())
        except Empty:
            break
        if row.get('type') == 'session_complete':
            compute.apply_session_complete(row)
    session.refresh_from_db()


@pytest.mark.django_db
def test_claude_split_messages_restart_and_historical_recompute(tmp_path):
    project = Project.objects.create(id='message-tokens-claude')
    session = Session.objects.create(id='message-token-claude', provider=Provider.CLAUDE_CODE, project=project)
    path = tmp_path / 'claude.jsonl'
    path.touch()
    _append(path, [_claude('user', 'prompt'), _claude('assistant', 'one', message_id='msg1', usage=_usage())])
    drain_live_sync(ClaudeCodeSessionCompute(), session, path)
    first = session.items.get(line_num=2)
    assert first.token_usage == {'message': {'kind': 'api_call', 'id': 'msg1', 'total': 38},
        'since_user': {'total': 38, 'status': 'partial', 'reported_through_line': 2}}
    _append(path, [_claude('assistant', 'split', message_id='msg1', usage=_usage()),
                   _claude('assistant', 'next', message_id='msg2', usage=_usage(20, 5))])
    drain_live_sync(ClaudeCodeSessionCompute(), session, path)
    assert session.items.get(line_num=3).token_usage['message'] is None
    assert session.items.get(line_num=4).token_usage['since_user']['total'] == 86
    before = list(session.items.order_by('line_num').values_list('token_usage', flat=True))
    _recompute(ClaudeCodeSessionCompute(), session)
    assert list(session.items.order_by('line_num').values_list('token_usage', flat=True)) == before
    assert session.token_window['total'] == 86


@pytest.mark.django_db
def test_codex_counts_reports_and_message_content_without_guessing(tmp_path):
    project = Project.objects.create(id='message-tokens-codex')
    session = Session.objects.create(id='message-token-codex', provider=Provider.CODEX, project=project)
    path = tmp_path / 'codex.jsonl'
    path.touch()
    _append(path, [_codex_user('prompt'), _codex_assistant('early', 7), _codex_usage(35),
                   _codex_usage(35), _codex_assistant('late', 4)])
    drain_live_sync(CodexSessionCompute(), session, path)
    early = session.items.get(line_num=2).token_usage
    assert early == {'message': {'kind': 'message_output', 'total': 7},
                     'since_user': {'total': 35, 'status': 'partial', 'reported_through_line': 3}}
    late = session.items.get(line_num=5).token_usage
    assert late == {'message': {'kind': 'message_output', 'total': 4},
                    'since_user': {'total': 35, 'status': 'partial', 'reported_through_line': 3}}
    _append(path, [_codex_user('next'), _codex_assistant('unknown')])
    drain_live_sync(CodexSessionCompute(), session, path)
    assert session.items.get(line_num=7).token_usage is None
    before = list(session.items.order_by('line_num').values_list('token_usage', flat=True))
    _recompute(CodexSessionCompute(), session)
    assert list(session.items.order_by('line_num').values_list('token_usage', flat=True)) == before


@pytest.mark.django_db
def test_late_codex_usage_updates_prior_visible_row_and_recomputes(tmp_path):
    project = Project.objects.create(id='message-tokens-late')
    session = Session.objects.create(id='message-token-late', provider=Provider.CODEX, project=project)
    path = tmp_path / 'late.jsonl'
    path.touch()
    _append(path, [_codex_user('prompt'), _codex_assistant('answer', 8)])
    drain_live_sync(CodexSessionCompute(), session, path)
    assert session.items.get(line_num=2).token_usage['since_user'] is None
    _append(path, [_codex_usage(35)])
    updates = drain_live_sync(CodexSessionCompute(), session, path)
    assert 2 in updates.modified_line_nums
    assert session.items.get(line_num=2).token_usage['since_user'] == {
        'total': 35, 'status': 'partial', 'reported_through_line': 3}
    before = list(session.items.order_by('line_num').values_list('token_usage', flat=True))
    _recompute(CodexSessionCompute(), session)
    assert list(session.items.order_by('line_num').values_list('token_usage', flat=True)) == before


@pytest.mark.django_db
def test_token_metadata_is_opt_in_for_owner():
    project = Project.objects.create(id='message-tokens-privacy')
    session = Session.objects.create(id='message-token-privacy', provider=Provider.CODEX, project=project)
    item = session.items.create(line_num=1, content='{}', token_usage={'message': {'kind': 'message_output', 'total': 9}})
    assert 'token_usage' not in serialize_session_item(item)
    assert serialize_session_item(item, include_token_usage=True)['token_usage'] == item.token_usage
    assert 'token_usage' not in serialize_session_items_metadata(session.items.all())[0]
    assert serialize_session_items_metadata(session.items.all(), include_token_usage=True)[0]['token_usage'] == item.token_usage


@pytest.mark.django_db
def test_late_usage_recompute_across_batch_boundary(tmp_path):
    project = Project.objects.create(id='message-tokens-batch')
    session = Session.objects.create(id='message-token-batch', provider=Provider.CODEX, project=project)
    path = tmp_path / 'batch.jsonl'
    path.touch()
    _append(path, [_codex_user('prompt'), _codex_assistant('answer', 8)]
            + [{'type': 'event_msg', 'payload': {'type': 'unrelated'}} for _ in range(510)]
            + [_codex_usage(35)])
    drain_live_sync(CodexSessionCompute(), session, path)
    assert session.items.get(line_num=2).token_usage['since_user']['total'] == 35
    _recompute(CodexSessionCompute(), session)
    assert session.items.get(line_num=2).token_usage['since_user'] == {
        'total': 35, 'status': 'partial', 'reported_through_line': 513}


@pytest.mark.django_db
def test_fork_copied_history_does_not_start_or_contribute_window(tmp_path):
    project = Project.objects.create(id='message-tokens-fork')
    session = Session.objects.create(id='message-token-fork', provider=Provider.CODEX, project=project)
    meta = {'type': 'session_meta', 'ordinal': 0, 'payload': {
        'id': session.id, 'forked_from_id': 'parent', 'subagent_history_start_ordinal': 10}}
    def at(record, ordinal):
        return {**record, 'ordinal': ordinal}
    path = tmp_path / 'fork.jsonl'
    path.touch()
    _append(path, [meta, at(_codex_user('copied'), 5), at(_codex_usage(35), 6),
                   at(_codex_assistant('copied answer', 5), 7), at(_codex_user('own'), 10),
                   at(_codex_usage(35), 11), at(_codex_assistant('own answer', 6), 12),
                   at(_codex_usage(70), 13)])
    drain_live_sync(CodexSessionCompute(), session, path)
    assert session.items.get(line_num=4).token_usage is None
    assert session.items.get(line_num=7).token_usage == {
        'message': {'kind': 'message_output', 'total': 6},
        'since_user': {'total': 35, 'status': 'partial', 'reported_through_line': 8}}
    before = list(session.items.order_by('line_num').values_list('token_usage', flat=True))
    _recompute(CodexSessionCompute(), session)
    assert list(session.items.order_by('line_num').values_list('token_usage', flat=True)) == before


@pytest.mark.django_db
def test_incomplete_usage_is_not_presented_as_a_complete_call(tmp_path):
    project = Project.objects.create(id='message-tokens-missing')
    session = Session.objects.create(id='message-token-missing', provider=Provider.CLAUDE_CODE, project=project)
    path = tmp_path / 'missing.jsonl'
    path.touch()
    _append(path, [_claude('user', 'prompt'), _claude('assistant', 'answer', message_id='missing',
            usage={'input_tokens': 10, 'output_tokens': 2})])
    drain_live_sync(ClaudeCodeSessionCompute(), session, path)
    assert session.items.get(line_num=2).token_usage is None
    _recompute(ClaudeCodeSessionCompute(), session)
    assert session.items.get(line_num=2).token_usage is None


@pytest.mark.django_db
def test_new_user_boundary_prevents_late_report_patching_earlier_message(tmp_path):
    project = Project.objects.create(id='message-tokens-steer')
    session = Session.objects.create(id='message-token-steer', provider=Provider.CODEX, project=project)
    path = tmp_path / 'steer.jsonl'
    path.touch()
    _append(path, [_codex_user('first'), _codex_assistant('old', 6), _codex_user('steer'),
                   _codex_usage(35), _codex_assistant('new', 4)])
    drain_live_sync(CodexSessionCompute(), session, path)
    assert session.items.get(line_num=2).token_usage['since_user'] is None
    assert session.items.get(line_num=5).token_usage['since_user'] == {
        'total': 35, 'status': 'partial', 'reported_through_line': 4}
    before = list(session.items.order_by('line_num').values_list('token_usage', flat=True))
    _recompute(CodexSessionCompute(), session)
    assert list(session.items.order_by('line_num').values_list('token_usage', flat=True)) == before


@pytest.mark.django_db
def test_old_history_cursor_remains_unknown_until_boundary_or_backfill(tmp_path):
    project = Project.objects.create(id='message-tokens-old')
    session = Session.objects.create(id='message-token-old', provider=Provider.CLAUDE_CODE, project=project)
    path = tmp_path / 'old.jsonl'
    path.touch()
    _append(path, [_claude('user', 'old prompt')])
    drain_live_sync(ClaudeCodeSessionCompute(), session, path)
    # An upgraded historical session has no window checkpoint until backfill.
    Session.objects.filter(pk=session.pk).update(token_window=None)
    _append(path, [_claude('assistant', 'reply', message_id='one', usage=_usage())])
    drain_live_sync(ClaudeCodeSessionCompute(), session, path)
    assert session.items.get(line_num=2).token_usage['since_user'] is None
    _recompute(ClaudeCodeSessionCompute(), session)
    assert session.items.get(line_num=2).token_usage['since_user']['total'] == 38


@pytest.mark.django_db
@pytest.mark.parametrize('prefix', [
    {'type': 'thinking', 'thinking': 'considering'},
    {'type': 'tool_use', 'id': 'tool-1', 'name': 'Bash', 'input': {'command': 'true'}},
])
def test_claude_call_anchors_first_text_after_nontext_prefix(tmp_path, prefix):
    project = Project.objects.create(id='message-tokens-prefix')
    session = Session.objects.create(id='message-token-prefix', provider=Provider.CLAUDE_CODE, project=project)
    path = tmp_path / 'prefix.jsonl'
    path.touch()
    first = _claude('assistant', 'prefix', message_id='same', usage=_usage())
    first['message']['content'] = [prefix]
    _append(path, [_claude('user', 'prompt'), first])
    drain_live_sync(ClaudeCodeSessionCompute(), session, path)
    _append(path, [_claude('assistant', 'text', message_id='same', usage=_usage())])
    drain_live_sync(ClaudeCodeSessionCompute(), session, path)
    assert session.items.get(line_num=3).token_usage['message'] == {'kind': 'api_call', 'id': 'same', 'total': 38}
    _append(path, [_claude('assistant', 'duplicate', message_id='same', usage=_usage())])
    drain_live_sync(ClaudeCodeSessionCompute(), session, path)
    assert session.items.get(line_num=4).token_usage['message'] is None
    before = list(session.items.order_by('line_num').values_list('token_usage', flat=True))
    _recompute(ClaudeCodeSessionCompute(), session)
    assert list(session.items.order_by('line_num').values_list('token_usage', flat=True)) == before


@pytest.mark.django_db
@pytest.mark.parametrize('sequence', [
    [35, 70, 35, 105],
    [35, None, 35],
])
def test_codex_duplicate_or_missing_cumulative_is_not_counted_twice(tmp_path, sequence):
    project = Project.objects.create(id='message-tokens-replay')
    session = Session.objects.create(id='message-token-replay', provider=Provider.CODEX, project=project)
    path = tmp_path / 'replay.jsonl'
    path.touch()
    _append(path, [_codex_user('prompt'), _codex_assistant('reply', 8)])
    drain_live_sync(CodexSessionCompute(), session, path)
    for number in sequence:
        record = _codex_usage(35 if number is None else number)
        if number is None:
            record['payload']['info']['total_token_usage'] = {}
        _append(path, [record])
        drain_live_sync(CodexSessionCompute(), session, path)
    expected = 105 if len(sequence) == 4 else 35
    assert session.items.get(line_num=2).token_usage['since_user']['total'] == expected
    _recompute(CodexSessionCompute(), session)
    assert session.items.get(line_num=2).token_usage['since_user']['total'] == expected


@pytest.mark.django_db
def test_claude_prefix_usage_survives_when_text_omits_usage(tmp_path):
    project = Project.objects.create(id='message-tokens-prefix-missing')
    session = Session.objects.create(id='message-token-prefix-missing', provider=Provider.CLAUDE_CODE, project=project)
    path = tmp_path / 'prefix.jsonl'
    path.touch()
    prefix = _claude('assistant', 'prefix', message_id='same', usage=_usage())
    prefix['message']['content'] = [{'type': 'thinking', 'thinking': 'reasoning'}]
    text = _claude('assistant', 'answer', message_id='same', usage=_usage())
    del text['message']['usage']
    _append(path, [_claude('user', 'prompt'), prefix])
    drain_live_sync(ClaudeCodeSessionCompute(), session, path)
    _append(path, [text])
    drain_live_sync(ClaudeCodeSessionCompute(), session, path)
    assert session.items.get(line_num=3).token_usage['message'] == {'kind': 'api_call', 'id': 'same', 'total': 38}
    _recompute(ClaudeCodeSessionCompute(), session)
    assert session.items.get(line_num=3).token_usage['message']['total'] == 38


@pytest.mark.django_db
def test_claude_null_cache_usage_does_not_abort_ingestion(tmp_path):
    project = Project.objects.create(id='message-tokens-null-cache')
    session = Session.objects.create(id='message-token-null-cache', provider=Provider.CLAUDE_CODE, project=project)
    path = tmp_path / 'null-cache.jsonl'
    path.touch()
    counters = {**_usage(), 'cache_read_input_tokens': None, 'cache_creation_input_tokens': None}
    _append(path, [_claude('user', 'prompt'), _claude('assistant', 'answer', message_id='one', usage=counters)])
    drain_live_sync(ClaudeCodeSessionCompute(), session, path)
    assert session.items.get(line_num=2).token_usage is None
    _recompute(ClaudeCodeSessionCompute(), session)
    assert session.items.get(line_num=2).token_usage is None


@pytest.mark.django_db
def test_codex_incomplete_snapshot_can_be_completed_later(tmp_path):
    project = Project.objects.create(id='message-tokens-completed')
    session = Session.objects.create(id='message-token-completed', provider=Provider.CODEX, project=project)
    path = tmp_path / 'completed.jsonl'
    path.touch()
    _append(path, [_codex_user('prompt'), _codex_assistant('answer', 8), _codex_usage(35)])
    drain_live_sync(CodexSessionCompute(), session, path)
    incomplete = _codex_usage(70)
    incomplete['payload']['info']['last_token_usage'] = None
    _append(path, [incomplete])
    drain_live_sync(CodexSessionCompute(), session, path)
    assert session.items.get(line_num=2).token_usage['since_user']['total'] == 35
    _append(path, [_codex_usage(70)])
    drain_live_sync(CodexSessionCompute(), session, path)
    assert session.items.get(line_num=2).token_usage['since_user']['total'] == 70
    _recompute(CodexSessionCompute(), session)
    assert session.items.get(line_num=2).token_usage['since_user']['total'] == 70
