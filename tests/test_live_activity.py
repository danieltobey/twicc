from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from claude_agent_sdk import AssistantMessage, TextBlock, ToolResultBlock, UserMessage

from twicc.agent import hidden_activity
from twicc.agent.live_activity import LiveActivity, PREVIEW_LIMIT
from twicc.agent.states import AgentState, serialize_agent_info
from twicc.providers.claude_code.agent.agent import ClaudeCodeAgent
from twicc.providers.codex.agent.agent import CodexAgent
from twicc.providers.helpers import AgentSettings


def _claude():
    agent = ClaudeCodeAgent("root", "project", "/tmp", AgentSettings(selected_model="sonnet", effort="high"),
                            AsyncMock(), AsyncMock(), AsyncMock())
    agent._schedule_activity_refresh = lambda: None
    agent._schedule_background_work_refresh = lambda: None
    agent._set_state(AgentState.ASSISTANT_TURN)
    return agent


def _codex():
    agent = CodexAgent("root", "project", "/tmp", AgentSettings(selected_model="gpt", effort="high"),
                       AsyncMock(), AsyncMock(), work_dirs=[])
    agent._schedule_activity_refresh = lambda: None
    agent._schedule_background_work_refresh = lambda: None
    agent._set_state(AgentState.ASSISTANT_TURN)
    agent._actual_root_active = True
    return agent


def _activity(agent):
    return serialize_agent_info(agent.get_info()).get("activity")


def test_stream_previews_preserve_a_natural_ellipsis_and_bound_long_responses():
    activity = LiveActivity("root")
    activity.note_message("root", "message", "Let me see…", delta=True)
    activity.note_message("root", "message", " here it is", delta=True)
    assert activity.agents["root"].preview == "Let me see… here it is"
    activity.tool("root", "tool", "Bash", {"command": "printf hello"})
    activity.tool_output("root", "tool", "output…")
    activity.tool_output("root", "tool", " plus " + "x" * 10_000)
    row = activity.tools["root", "tool"]
    assert row.response.startswith("output… plus ")
    assert len(row.response) == PREVIEW_LIMIT + 1
    assert not activity.tool_output("root", "tool", "more")


@pytest.mark.asyncio
async def test_claude_native_agent_background_shell_and_tool_result():
    from claude_agent_sdk import SystemMessage

    agent = _claude()
    agent._note_activity_tool("launch", "Agent", {"subagent_type": "Explore", "effort": "low"})
    await agent._update_live_tasks(SystemMessage("task_started", {
        "task_id": "child", "task_type": "local_agent", "tool_use_id": "launch", "description": "Check code",
    }))
    child = AssistantMessage(content=[TextBlock(text="I found the call site.")], model="haiku",
                             parent_tool_use_id="launch", message_id="child-msg")
    agent._note_activity_message(child)
    agent._note_activity_tool("bash", "Bash", {"command": "sleep 20"})
    await agent._update_live_tasks(SystemMessage("task_started", {
        "task_id": "shell", "task_type": "local_bash", "tool_use_id": "bash", "is_backgrounded": True,
    }))
    live = _activity(agent)
    assert live["agent_count"] == 2
    assert live["agents"] == [dict(id="child", name="Explore", model="haiku", effort="low",
                                    preview="I found the call site.")]
    assert live["tool_count"] == 1
    assert live["tools"][0]["input"] == "sleep 20"

    agent._note_activity_tool("read", "Read", {"file_path": "notes.md"})
    agent._note_activity_message(UserMessage(content=[ToolResultBlock(tool_use_id="read", content=[
        {"type": "text", "text": "notes contents"},
    ])]))
    live = _activity(agent)
    assert live["tool_count"] == 1
    assert live["completed_tool"]["response"] == "notes contents"
    agent._set_state(AgentState.USER_TURN)
    live = _activity(agent)
    assert live["agent"] is None
    assert live["tool_count"] == 1
    assert live["completed_tool"] is None
    agent._set_state(AgentState.DEAD)
    assert _activity(agent) is None


def test_codex_native_status_streaming_and_final_response():
    agent = _codex()
    agent._note_sub_agent_activity(SimpleNamespace(
        kind="started", agent_thread_id="child", agent_path="/root/review", model="gpt-mini", reasoning_effort="low",
    ))
    agent._note_activity_event("child", "item/agentMessage/delta", SimpleNamespace(item_id="msg", delta="Reviewing."))
    agent._note_activity_event("root", "item/started", SimpleNamespace(
        item=SimpleNamespace(id="command", type="commandExecution", command="printf hello"),
    ))
    agent._note_activity_event("root", "item/commandExecution/outputDelta",
                               SimpleNamespace(item_id="command", delta="hel"))
    live = _activity(agent)
    assert live["agent_count"] == 2
    assert live["agent"]["model"] == "gpt"
    assert live["agents"][0]["preview"] == "Reviewing."
    assert live["tools"][0]["response"] == "hel"

    agent._note_activity_event("child", "thread/status/changed", SimpleNamespace(
        status=SimpleNamespace(type="active", active_flags=["waitingOnUserInput"]),
    ))
    agent._note_activity_event("root", "item/completed", SimpleNamespace(
        item=SimpleNamespace(id="command", type="commandExecution", command="printf hello", aggregated_output="hello"),
    ))
    live = _activity(agent)
    assert live["agent_count"] == 1
    assert live["agents"] == []
    assert live["tool_count"] == 0
    assert live["completed_tool"]["response"] == "hello"

    agent._set_state(AgentState.USER_TURN)
    agent.agent_settings = AgentSettings()
    agent._set_state(AgentState.ASSISTANT_TURN)
    assert _activity(agent)["agent"]["effort"] is None
    assert _activity(agent)["completed_tool"] is None


@pytest.mark.asyncio
async def test_hidden_child_totals_reach_only_visible_ancestors_without_duplicates(monkeypatch):
    monkeypatch.setattr(hidden_activity, "_sources", {})
    monkeypatch.setattr(hidden_activity, "_totals", {})
    chains = {"child": ("private-parent", "root"), "sibling": ("root",)}
    monkeypatch.setattr(hidden_activity, "get_spawn_ancestors", chains.__getitem__)
    monkeypatch.setattr(hidden_activity, "read_hidden_session_ids", lambda owners: set(owners) & {"private-parent"})
    layer = SimpleNamespace(group_send=AsyncMock())
    monkeypatch.setattr(hidden_activity, "get_channel_layer", lambda: layer)
    row = {"agent_count": 2, "tool_count": 1, "secret": "hidden command"}

    await hidden_activity.update_hidden_activity("child", row)
    await hidden_activity.update_hidden_activity("child", row)
    await hidden_activity.update_hidden_activity("sibling", row)
    await hidden_activity.update_hidden_activity("child", None)
    await hidden_activity.update_hidden_activity("sibling", None)

    assert [call.args[1]["data"] for call in layer.group_send.await_args_list] == [
        {"type": "process_hidden_activity", "session_id": "root", "activity": counts}
        for counts in [{"agent_count": 2, "tool_count": 1}, {"agent_count": 4, "tool_count": 2},
                       {"agent_count": 2, "tool_count": 1}, None]
    ]
