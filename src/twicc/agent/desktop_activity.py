"""Allowlisted live MCP completions. Never inspect arguments or interpret output text."""

_KWIN = {
    "mouse_click": "click", "mouse_button_down": "click", "mouse_button_up": "click",
    "mouse_drag": "drag", "mouse_move": "move", "mouse_scroll": "scroll",
    "keyboard_type": "type", "keyboard_type_unicode": "type",
    "keyboard_key": "key", "keyboard_key_down": "key", "keyboard_key_up": "key",
    "touch_multi_swipe": "touch", "touch_pinch": "touch", "touch_swipe": "touch", "touch_tap": "touch",
    "focus_window": "focus", "window_close": "window", "window_set_desktop": "window",
    "window_set_geometry": "window", "launch_app": "window",
    "clipboard_set": "clipboard", "invoke_ui_action": "interact",
}
_FIREFOX = {
    "click_by_uid": "click", "hover_by_uid": "move", "drag_by_uid_to_uid": "drag",
    "fill_by_uid": "type", "fill_form_by_uid": "type", "type_text": "type", "press_key": "key",
    "scroll": "scroll", "scroll_by_uid": "scroll", "scroll_page": "scroll",
    "select_page": "focus", "new_page": "window", "close_page": "window", "set_viewport_size": "window",
    "accept_dialog": "interact", "dismiss_dialog": "interact", "navigate_history": "interact",
    "navigate_page": "interact", "upload_file_by_uid": "interact",
}
_SERVERS = {"kwin-mcp": _KWIN, "kwin_mcp": _KWIN, "firefox": _FIREFOX}


def _failed(value) -> bool:
    return isinstance(value, dict) and (
        bool(value.get("isError") or value.get("is_error") or value.get("error"))
        or value.get("success") is False or value.get("ok") is False
        or value.get("status") in ("failed", "error", "cancelled", "canceled")
    )


def claude_action(data: dict) -> str | None:
    if data.get("hook_event_name") != "PostToolUse" or _failed(data):
        return None
    name = data.get("tool_name")
    if not isinstance(name, str) or not name.startswith("mcp__"):
        return None
    parts = name.split("__", 2)
    if len(parts) != 3:
        return None
    _, server, tool = parts
    action = _SERVERS.get(server, {}).get(tool)
    response = data.get("tool_response")
    if not action or _failed(response):
        return None
    if isinstance(response, dict) and _failed(response.get("structuredContent", response.get("structured_content"))):
        return None
    return action


def codex_action(item) -> str | None:
    if getattr(item, "type", None) != "mcpToolCall":
        return None
    status = getattr(item, "status", None)
    if getattr(status, "value", status) != "completed" or getattr(item, "error", None) is not None:
        return None
    result = getattr(item, "result", None)
    if result is None or _failed(getattr(result, "structured_content", None)):
        return None
    return _SERVERS.get(item.server, {}).get(item.tool)
