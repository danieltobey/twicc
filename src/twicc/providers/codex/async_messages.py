"""User-directed Codex async messages, distinct from structured question widgets."""

import orjson

from .canonical import agent_message_text, completed_item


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
