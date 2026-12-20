"""User-directed Codex async messages, distinct from structured question widgets."""

import orjson
import re

from .canonical import agent_message_text, completed_item, user_message_text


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
