"""Incremental provider-reported message and prompt-window token facts."""
from twicc.core.enums import ItemDisplayLevel, ItemKind, Provider


def _number(value):
    return type(value) is int and 0 <= value <= 2**53


_COMPONENTS = ('new_input', 'cached_input', 'output', 'reasoning')


def _unknown_breakdown():
    return dict.fromkeys(_COMPONENTS)


def _merge_breakdown(previous, incoming):
    result = {}
    for key in _COMPONENTS:
        left, right = previous.get(key), incoming.get(key)
        total = left + right if _number(left) and _number(right) else None
        result[key] = total if _number(total) else None
    return result


def initial_token_window(*, known_start):
    return {'boundary': None, 'total': None, 'through': None, 'assistant': None,
            'codex_cursor': 0 if known_start else None, 'claude_count_ready': known_start}


def _claude_cache_writes(usage):
    cache = usage.get('cache_creation')
    if isinstance(cache, dict):
        split = (cache.get('ephemeral_5m_input_tokens'), cache.get('ephemeral_1h_input_tokens'))
        if all(_number(value) for value in split):
            return sum(split)
    flat = usage.get('cache_creation_input_tokens')
    return flat if _number(flat) else None


def _claude_total(parsed):
    message = parsed.get('message') if isinstance(parsed, dict) else None
    usage = message.get('usage') if isinstance(message, dict) else None
    if not isinstance(usage, dict):
        return None
    values = [usage.get('input_tokens'), usage.get('output_tokens'), usage.get('cache_read_input_tokens'),
              _claude_cache_writes(usage)]
    if not all(_number(value) for value in values):
        return None
    total = sum(values)
    return total if _number(total) and total > 0 else None


def _claude_breakdown(parsed):
    if _claude_total(parsed) is None:
        return None
    usage = parsed['message']['usage']
    writes = _claude_cache_writes(usage)
    return {'new_input': usage['input_tokens'] + writes, 'cached_input': usage['cache_read_input_tokens'],
            'output': usage['output_tokens'], 'reasoning': None}


def claude_call_total(message_id, parsed, window):
    total = _claude_total(parsed)
    if total is not None:
        return total
    previous = window.get('claude_call') if isinstance(window, dict) else None
    if isinstance(previous, dict) and previous.get('id') == message_id and _number(previous.get('total')):
        return previous['total']
    return None


def _claude_call_breakdown(message_id, parsed, window):
    current = _claude_breakdown(parsed)
    if current is not None:
        return current
    previous = window.get('claude_call') if isinstance(window, dict) else None
    if isinstance(previous, dict) and previous.get('id') == message_id:
        return previous.get('breakdown') or _unknown_breakdown()
    return _unknown_breakdown()


def _codex_report(parsed):
    if not isinstance(parsed, dict) or parsed.get('type') != 'event_msg':
        return None
    payload = parsed.get('payload')
    if not isinstance(payload, dict) or payload.get('type') != 'token_count':
        return None
    info = payload.get('info')
    total = info.get('total_token_usage') if isinstance(info, dict) else None
    cumulative = total.get('total_tokens') if isinstance(total, dict) else None
    if not _number(cumulative):
        return None
    usage = info.get('last_token_usage')
    if not isinstance(usage, dict):
        return cumulative, None, None
    inputs, output = usage.get('input_tokens'), usage.get('output_tokens')
    if not all(_number(value) for value in (inputs, output)):
        return cumulative, None, None
    count = inputs + output
    if 'total_tokens' in usage and (not _number(usage['total_tokens']) or usage['total_tokens'] != count):
        return cumulative, None, None
    cached = usage.get('cached_input_tokens')
    if cached is not None and (not _number(cached) or cached > inputs):
        return cumulative, None, None
    reasoning = usage.get('reasoning_output_tokens')
    if not _number(reasoning) or reasoning > output:
        reasoning = None
    breakdown = {'new_input': inputs - cached if cached is not None else None, 'cached_input': cached,
                 'output': output, 'reasoning': reasoning}
    return cumulative, count if _number(count) and count > 0 else None, breakdown


def fold_message_tokens(compute, item, parsed, window, *, allow_claude_call=True, allow_claude_count=True):
    """Return the next bounded window and an optional earlier-row update.

    Totals are reports in source-line order, not causal attribution. A report
    from an earlier in-flight call can arrive after a newer user message.
    """
    if window is None:
        window = initial_token_window(known_start=False)
    codex_report = _codex_report(parsed) if compute.provider == Provider.CODEX else None
    copied = False
    if compute.provider == Provider.CODEX and (item.kind in (ItemKind.USER_MESSAGE, ItemKind.ASSISTANT_MESSAGE)
                                                or codex_report is not None):
        from twicc.providers.codex.agent_runs import is_copied_history
        if item.session_id not in compute._fork_fields:
            compute._fork_fields[item.session_id] = compute._live_fork_fields(item.session_id)
        copied = is_copied_history(compute._fork_fields[item.session_id], parsed)

    visible_assistant = (item.kind == ItemKind.ASSISTANT_MESSAGE
                         and item.display_level != ItemDisplayLevel.DEBUG_ONLY and not copied)
    if item.kind == ItemKind.USER_MESSAGE and not copied:
        window = {**window, 'boundary': item.line_num, 'total': None, 'through': None,
                  'assistant': None, 'overflow': False, 'breakdown': dict.fromkeys(_COMPONENTS, 0)}
    breakdown = None
    if compute.provider == Provider.CODEX:
        delta = None
        if codex_report is not None:
            cumulative, count, reported_breakdown = codex_report
            previous = window.get('codex_cursor')
            if previous is None:
                window = {**window, 'codex_cursor': cumulative}
            elif cumulative > previous:
                # A later complete report may fill in an incomplete snapshot
                # at the same cumulative value. Copied history still advances
                # the baseline, even when its usage details are unavailable.
                if copied or (count is not None and count <= cumulative - previous):
                    window = {**window, 'codex_cursor': cumulative}
                if not copied and count is not None and count <= cumulative - previous:
                    delta = count
                    breakdown = reported_breakdown
    else:
        delta = (_claude_total(parsed) if item.message_id and allow_claude_count
                 and window.get('claude_count_ready') else None)
        if delta is not None:
            breakdown = _claude_breakdown(parsed)
        if item.message_id and (call_total := _claude_total(parsed)) is not None:
            window = {**window, 'claude_call': {'id': item.message_id, 'total': call_total,
                                                 'breakdown': _claude_breakdown(parsed)}}
    update = None
    counted_claude = compute.provider == Provider.CLAUDE_CODE and _number(delta) and delta > 0
    if window.get('boundary') is not None and not window.get('overflow') and _number(delta) and delta > 0:
        total = (window['total'] or 0) + delta
        previous_breakdown = window.get('breakdown')
        if not isinstance(previous_breakdown, dict):
            previous_breakdown = dict.fromkeys(_COMPONENTS, 0) if window['total'] is None else _unknown_breakdown()
        merged = _merge_breakdown(previous_breakdown, breakdown or _unknown_breakdown())
        window = {**window, 'total': total if _number(total) else None, 'through': item.line_num,
                  'overflow': not _number(total), 'breakdown': merged}
        if window['total'] is not None and not visible_assistant and window.get('assistant'):
            update = (window['assistant'], {'total': window['total'], 'status': 'partial',
                                            'reported_through_line': item.line_num, 'breakdown': merged})

    item.token_usage = {'_claude_counted': True} if counted_claude else None
    if not visible_assistant:
        return window, update
    message = None
    if compute.provider == Provider.CLAUDE_CODE:
        # Only the first recorded API-call usage owns the count. Other blocks
        # with the same native ID must not look like separate billable calls.
        if item.message_id and allow_claude_call and (call_total := claude_call_total(item.message_id, parsed, window)) is not None:
            message = {'kind': 'api_call', 'total': call_total, 'id': item.message_id,
                       'breakdown': _claude_call_breakdown(item.message_id, parsed, window)}
    elif compute.provider == Provider.CODEX:
        from twicc.providers.codex.canonical import completed_item
        completed = completed_item(parsed)
        payload = parsed.get('payload') if isinstance(parsed, dict) else None
        count = payload.get('content_token_count') if isinstance(payload, dict) else None
        if completed and completed.get('type') == 'AgentMessage' and _number(count):
            message = {'kind': 'message_output', 'total': count,
                       'breakdown': {'new_input': None, 'cached_input': None, 'output': count, 'reasoning': None}}
    since_user = None
    if window.get('boundary') is not None and window['total'] is not None:
        since_user = {'total': window['total'], 'status': 'partial',
                      'reported_through_line': window['through'],
                      'breakdown': window.get('breakdown') or _unknown_breakdown()}
    if message is not None or since_user is not None:
        item.token_usage = {'message': message, 'since_user': since_user}
        if counted_claude:
            item.token_usage['_claude_counted'] = True
    if window.get('boundary') is not None:
        window = {**window, 'assistant': item.line_num}
    return window, update
