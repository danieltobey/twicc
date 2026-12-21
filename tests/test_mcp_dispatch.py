"""Preparation preserves caller checks and never invokes commands."""
from types import SimpleNamespace
import asyncio

import pytest
from mcp import types as mcp_types

from twicc.mcp.dispatch import prepare_tool
from twicc.mcp.tools import tools_by_name
from twicc.mcp import server


def test_prepare_copies_arguments():
    args = {"limit": 5}
    prepared = prepare_tool("sessions", args, registry=tools_by_name(), external=False)
    args["limit"] = 10
    assert prepared.arguments == {"limit": 5}


def test_invalid_call_never_submits(monkeypatch):
    called = []
    monkeypatch.setattr(server, "_run_invoke", lambda argv: called.append(argv))
    params = mcp_types.CallToolRequestParams(name="session", arguments={})
    result = asyncio.run(server._call_tool(SimpleNamespace(request=None), params))
    assert result.is_error
    assert called == []


def test_render_failure_does_not_mark_started(monkeypatch):
    prepared = prepare_tool("workspaces", {}, registry=tools_by_name(), external=False)
    def fail(*args):
        raise RuntimeError("render failed")
    monkeypatch.setattr(server, "render_argv", fail)
    started = []
    with pytest.raises(RuntimeError, match="render failed"):
        asyncio.run(server.execute_prepared(prepared, session_id=None, on_start=lambda: started.append(True)))
    assert started == []


@pytest.mark.asyncio
async def test_pin_tools_are_unavailable_without_a_session_or_from_external_mcp():
    from twicc.mcp.identity import ExternalCaller, external_caller

    ctx = SimpleNamespace(request=None)
    internal = await server._list_tools(ctx, None)
    external = await server._external_list(ctx, None)
    for name in ("list_open_async_messages", "resolve_async_message"):
        assert all(tool.name != name for tool in [*internal.tools, *external.tools])
        params = mcp_types.CallToolRequestParams(name=name, arguments={})
        assert (await server._call_tool(ctx, params)).is_error
        token = external_caller.set(ExternalCaller("test", "client"))
        try:
            assert (await server._call_tool_in_origin(ctx, params, "forged")).is_error
        finally:
            external_caller.reset(token)
