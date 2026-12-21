"""Live-only notifications from managed MCP completions, with no desktop access."""

import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import UUID

import pytest
from openai_codex.generated.v2_all import ItemCompletedNotification

from twicc.agent.desktop_activity import claude_action
from twicc.providers.claude_code.agent.agent import ClaudeCodeAgent
from twicc.providers.codex.agent.agent import CodexAgent
from twicc.providers.helpers import AgentSettings


@pytest.mark.parametrize(("name", "action"), [
    ("kwin-mcp__mouse_scroll", "scroll"), ("kwin_mcp__keyboard_key_up", "key"),
    ("kwin-mcp__touch_pinch", "touch"), ("kwin-mcp__focus_window", "focus"),
    ("kwin-mcp__window_set_geometry", "window"), ("kwin-mcp__clipboard_set", "clipboard"),
    ("kwin-mcp__invoke_ui_action", "interact"), ("firefox__click_by_uid", "click"),
    ("firefox__drag_by_uid_to_uid", "drag"), ("firefox__hover_by_uid", "move"),
    ("firefox__scroll_page", "scroll"), ("firefox__evaluate_script", None),
    ("firefox__screenshot_page", None), ("kwin-mcp__clipboard_get", None),
    ("kwin-mcp__window_geometry", None), ("other__mouse_click", None),
])
def test_allowlist(name, action):
    assert claude_action({"hook_event_name": "PostToolUse", "tool_name": "mcp__" + name}) == action


def _completion(**changes):
    return ItemCompletedNotification.model_validate({
        "threadId": "child", "turnId": "turn", "completedAtMs": 1,
        "item": {
            "type": "mcpToolCall", "server": "kwin-mcp", "tool": "keyboard_type",
            "id": "private-id", "arguments": {"text": "private"}, "status": "completed",
            "result": {"content": [{"text": "private"}]}, **changes,
        },
    })


@pytest.mark.asyncio
@pytest.mark.parametrize("provider", ["claude", "codex"])
async def test_live_delivery(provider, monkeypatch):
    layer = AsyncMock()
    monkeypatch.setattr("twicc.agent.base_agent.get_channel_layer", lambda: layer)
    args = ("chat", "project", "/tmp", AgentSettings())
    if provider == "claude":
        agent = ClaudeCodeAgent(*args, AsyncMock(), AsyncMock(), AsyncMock())
        data = {
            "hook_event_name": "PostToolUse", "agent_id": "child", "tool_name": "mcp__firefox__fill_form_by_uid",
            "tool_input": {"text": "private"}, "tool_response": {"result": "private"},
        }

        async def complete(call_id, **changes):
            await agent._post_tool_use({**data, **changes}, call_id, None)

        await complete("failure", hook_event_name="PostToolUseFailure")
        await complete("response-error", tool_response={"isError": True})
        await complete("shell", tool_name="Bash", tool_input={"command": "mcp__kwin-mcp__mouse_click"})
    else:
        agent = CodexAgent(*args, MagicMock(), None)

        agent._loop = asyncio.get_running_loop()

        async def complete(call_id, **changes):
            event = _completion(id=call_id, **changes)
            agent._queue_native_activity(SimpleNamespace(method="item/completed", payload=event))
            await asyncio.sleep(0)  # Run the SDK reader's thread-safe callback.

        agent._note_activity_event("child", "item/started", _completion())
        await complete("failure", status="failed")
        await complete("error", error={"message": "failed"})
        await complete("response-error", result={"content": [], "structuredContent": {"success": False}})
        await complete("shell", server="other")
    try:
        agent._hidden = True
        await complete("hidden")
        agent.set_hidden(False)
        await complete("hidden")
        await complete("private-id")
        await complete("private-id")
        await complete("next")
        await asyncio.gather(*agent._lane_tasks)
        calls = layer.group_send.await_args_list
        assert len(calls) == 2
        ids = set()
        for call in calls:
            group, envelope = call.args
            event_id = envelope["data"]["event_id"]
            ids.add(UUID(event_id))
            assert group == "updates"
            assert envelope == {"type": "broadcast", "data": {
                "type": "desktop_activity", "session_id": "chat", "action": "type", "event_id": event_id,
            }}
        assert len(ids) == 2
    finally:
        agent._request_lane_close()
