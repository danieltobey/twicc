"""Session-token-only Codex pin tools. Deliberately outside the CLI and batch registry."""

import jsonschema
import orjson
from mcp import types as mcp_types

from twicc.mcp.dispatch import UnknownToolError, schema_validator
from twicc.mcp.identity import external_caller


LIST = "list_open_async_messages"
RESOLVE = "resolve_async_message"

TOOLS = {
    LIST: mcp_types.Tool(
        name=LIST, title="List open asynchronous messages",
        description=(
            "List unresolved send_message_to_user_async questions and updates in your own Codex chat. "
            "Each message has an exact call ID (id), text, line_num and source. Match the user's ordinary "
            "reply to a specific message before calling resolve_async_message. Leave ambiguous replies open."
        ),
        input_schema={"type": "object", "properties": {}, "additionalProperties": False},
        annotations=mcp_types.ToolAnnotations(read_only_hint=True, open_world_hint=False),
    ),
    RESOLVE: mcp_types.Tool(
        name=RESOLVE, title="Resolve an asynchronous message",
        description=(
            "Clear one pin in your own Codex chat across browsers only after a clear ordinary user answer. "
            "Use the exact id from list_open_async_messages. Never infer an answer from silence or delivery. "
            "This preserves the transcript, sends no reply, grants no approval and leaves the turn unchanged. "
            "Repeating the same resolution is harmless."
        ),
        input_schema={
            "type": "object", "additionalProperties": False, "required": ["call_id"],
            "properties": {"call_id": {
                "type": "string", "minLength": 1, "pattern": r"^\S+$",
                "description": "Exact id returned by list_open_async_messages for this chat.",
            }},
        },
        annotations=mcp_types.ToolAnnotations(
            read_only_hint=False, destructive_hint=False, idempotent_hint=True, open_world_hint=False,
        ),
    ),
}


async def dispatch(name: str, arguments: dict, session_id: str | None) -> dict:
    if not session_id or external_caller.get() is not None:
        raise UnknownToolError(name)
    validator = schema_validator(name, orjson.dumps(TOOLS[name].input_schema))
    if not validator.is_valid(arguments) or (name == RESOLVE and not arguments["call_id"].isprintable()):
        raise jsonschema.ValidationError("Use only the parameters in this session tool's schema.")

    from twicc.providers.codex.async_messages import (
        AsyncMessageNotEligible, list_open_async_messages, resolve_async_message,
    )

    try:
        if name == LIST:
            result = {"messages": await list_open_async_messages(session_id)}
        else:
            result = await resolve_async_message(session_id, arguments["call_id"])
    except AsyncMessageNotEligible:
        return {"exit_code": 3, "result": None, "error": "No eligible asynchronous message or Codex chat."}
    return {"exit_code": 0, "result": result, "error": None}
