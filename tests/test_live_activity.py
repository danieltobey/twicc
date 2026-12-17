from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from claude_agent_sdk import AssistantMessage, SystemMessage, TextBlock, ToolResultBlock, ToolUseBlock, UserMessage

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
async def test_claude_scopes_native_activity_to_the_direct_child():
    agent = _claude()
    agent._note_activity_tool("launch", "Agent", {})
    await agent._update_live_tasks(SystemMessage("task_started", {
        "task_id": "child", "task_type": "local_agent", "tool_use_id": "launch",
    }))

    def note_message(parent, *content):
        message = AssistantMessage(content=list(content), model="sonnet", parent_tool_use_id=parent)
        agent._note_shell_notice_stream(message)
        agent._note_activity_message(message)

    note_message("launch", ToolUseBlock("nested-launch", "Agent", {}), ToolUseBlock("child-shell", "Bash", {"command": "child"}))
    await agent._update_live_tasks(SystemMessage("task_started", {
        "task_id": "grandchild", "task_type": "local_agent", "tool_use_id": "nested-launch",
    }))
    note_message("nested-launch", ToolUseBlock("nested-shell", "Bash", {"command": "nested"}))
    for task, tool in [("direct-bg", "child-shell"), ("nested-bg", "nested-shell")]:
        await agent._update_live_tasks(SystemMessage("task_started", {
            "task_id": task, "task_type": "local_bash", "tool_use_id": tool, "is_backgrounded": True,
        }))

    agent._note_activity_tool("own-running", "Read", {"file_path": "root.txt"})
    agent._note_activity_tool("own-done", "Read", {})
    agent._complete_activity_tool("own-done", "root result")
    agent._note_activity_tool("child-done", "Read", {}, owner="child")
    agent._complete_activity_tool("child-done", "direct result", owner="child")
    agent._note_activity_tool("nested-done", "Read", {}, owner="grandchild")
    agent._complete_activity_tool("nested-done", "nested result", owner="grandchild")
    live = _activity(agent)
    assert [row["id"] for row in live["agents"]] == ["child"]
    assert live["agent_count"] == 2
    assert live["tool_count"] == 2
    assert {row["id"] for row in live["tools"]} == {"own-running", "child:child-shell"}
    assert live["completed_tool"]["response"] == "direct result"
    assert live["own_tools"]["tool_count"] == 1
    assert live["own_tools"]["completed_tool"]["response"] == "root result"


def test_codex_filters_native_grandchildren_and_retains_the_roots_completion():
    agent = _codex()
    agent._note_sub_agent_activity(SimpleNamespace(
        kind="started", agent_thread_id="child", agent_path="/root/review",
    ))

    def command(owner, identifier, method):
        agent._note_activity_event(owner, method, SimpleNamespace(
            item=SimpleNamespace(id=identifier, type="commandExecution", command=owner, aggregated_output=owner),
        ))

    command("root", "own-completed", "item/completed")
    command("child", "child-completed", "item/completed")
    command("grandchild", "nested-completed", "item/completed")
    command("root", "own-running", "item/started")
    command("child", "child-running", "item/started")
    command("grandchild", "nested-running", "item/started")
    live = _activity(agent)
    assert [row["id"] for row in live["agents"]] == ["child"]
    assert live["agent_count"] == 2
    assert live["tool_count"] == 2
    assert {row["id"] for row in live["tools"]} == {"own-running", "child:child-running"}
    assert live["completed_tool"]["id"] == "child:child-completed"
    assert live["own_tools"]["tool_count"] == 1
    assert live["own_tools"]["completed_tool"]["id"] == "own-completed"


@pytest.mark.asyncio
async def test_hidden_totals_reach_only_visible_direct_parents_without_details(monkeypatch):
    monkeypatch.setattr(hidden_activity, "_sources", {})
    monkeypatch.setattr(hidden_activity, "_totals", {})
    parents = {"grandchild": "private-child", "private-child": "root", "sibling": "root"}
    monkeypatch.setattr(hidden_activity, "get_spawn_parent", parents.__getitem__)
    monkeypatch.setattr(hidden_activity, "read_hidden_session_ids", lambda owners: set(owners) & {"private-child"})
    layer = SimpleNamespace(group_send=AsyncMock())
    monkeypatch.setattr(hidden_activity, "get_channel_layer", lambda: layer)
    row = {"agent": {"id": "hidden"}, "agent_count": 4, "tool_count": 3,
           "own_tools": {"tool_count": 1}, "secret": "hidden command"}
    infos = [SimpleNamespace(session_id=identifier, activity=row) for identifier in parents]
    assert hidden_activity.snapshot(infos, set(parents)) == {"root": {"agent_count": 2, "tool_count": 2}}

    await hidden_activity.update_hidden_activity("grandchild", row)
    await hidden_activity.update_hidden_activity("private-child", row)
    await hidden_activity.update_hidden_activity("private-child", row)
    await hidden_activity.update_hidden_activity("sibling", row)
    await hidden_activity.update_hidden_activity("private-child", None)
    await hidden_activity.update_hidden_activity("sibling", None)

    assert [call.args[1]["data"] for call in layer.group_send.await_args_list] == [
        {"type": "process_hidden_activity", "session_id": "root", "activity": counts}
        for counts in [{"agent_count": 1, "tool_count": 1}, {"agent_count": 2, "tool_count": 2},
                       {"agent_count": 1, "tool_count": 1}, None]
    ]
