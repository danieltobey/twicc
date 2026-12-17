"""Bounded display state derived from the managed agent's live provider events."""

from datetime import UTC, datetime
from itertools import islice
from typing import NamedTuple

PREVIEW_LIMIT = 480
PREVIEW_LINES = 6
_TEXT_BLOCK_TYPES = frozenset({"text", "Text", "inputText", "outputText", "input_text", "output_text"})


def preview(value: object) -> str | None:
    if not isinstance(value, str) or not value:
        return None
    prefix = value[:PREVIEW_LIMIT]
    lines = prefix.split("\n", PREVIEW_LINES)
    if len(value) > PREVIEW_LIMIT or len(lines) > PREVIEW_LINES:
        return "\n".join(lines[:PREVIEW_LINES]).rstrip() + "…"
    return prefix


def text_parts(content) -> str | None:
    """Join only text blocks, stopping once the preview is full."""
    if isinstance(content, str):
        return preview(content)
    if not isinstance(content, list):
        return None
    result = ""
    for part in content:
        if isinstance(part, dict):
            text = part.get("text") if part.get("type") in _TEXT_BLOCK_TYPES else None
        else:
            text = getattr(getattr(part, "root", part), "text", None)
        if isinstance(text, str) and text:
            result += ("\n" if result else "") + text[:PREVIEW_LIMIT + 1]
            if len(result) > PREVIEW_LIMIT:
                break
    return preview(result)


def summarize_input(data: dict) -> str | None:
    if command := data.get("command") or data.get("cmd"):
        return preview(command)
    fields = []
    for key, value in islice(data.items(), 8):
        if isinstance(value, (str, int, float, bool)):
            fields.append(f"{key}: {str(value)[:PREVIEW_LIMIT + 1]}")
        elif isinstance(value, (list, dict)) and value:
            fields.append(str(key))
    return preview("\n".join(fields))


class AgentActivity(NamedTuple):
    id: str
    name: str | None = None
    model: str | None = None
    effort: str | None = None
    preview: str | None = None


class ToolActivity(NamedTuple):
    id: str
    name: str
    input: str | None = None
    response: str | None = None


class LiveActivity:
    """Keep the current tools, most recent completion and opening text per agent."""

    def __init__(self, root_id: str):
        self.root_id = root_id
        self.agents: dict[str, AgentActivity] = {}
        self.message_ids: dict[str, str] = {}
        self.tools: dict[tuple[str, str], ToolActivity] = {}
        self.completed_tool: dict | None = None
        self.completed_key: tuple[str, str] | None = None
        self.own_completed_tool: dict | None = None
        self.own_completed_key: tuple[str, str] | None = None
        self._full_messages: set[str] = set()
        self._full_outputs: set[tuple[str, str]] = set()

    def note_agent(self, owner: str, *, name=None, model=None, effort=None) -> None:
        old = self.agents.get(owner, AgentActivity(owner))
        self.agents[owner] = old._replace(
            name=preview(name) or old.name, model=preview(model) or old.model, effort=preview(effort) or old.effort,
        )

    def set_root_settings(self, model: str | None, effort: str | None) -> None:
        old = self.agents.get(self.root_id, AgentActivity(self.root_id))
        self.agents[self.root_id] = old._replace(model=preview(model), effort=preview(effort))

    def note_message(self, owner: str, message_id: str, text: str, *, delta: bool = False) -> bool:
        if not isinstance(text, str) or not text[:PREVIEW_LIMIT].strip() and not delta:
            return False
        old = self.agents.get(owner, AgentActivity(owner))
        if delta and self.message_ids.get(owner) == message_id and old.preview:
            if owner in self._full_messages:
                return False
            text = old.preview + text[:PREVIEW_LIMIT + 1]
        if len(text) > PREVIEW_LIMIT or text.count("\n", 0, PREVIEW_LIMIT) >= PREVIEW_LINES:
            self._full_messages.add(owner)
        else:
            self._full_messages.discard(owner)
        value = preview(text)
        if value is None:
            return False
        self.message_ids[owner] = message_id
        self.agents[owner] = old._replace(preview=value)
        return value != old.preview

    def clear_agent(self, owner: str) -> None:
        self.agents.pop(owner, None)
        self.message_ids.pop(owner, None)
        self._full_messages.discard(owner)
        self.clear_tools(owner)

    def clear_tools(self, owner: str, *, keep: frozenset[str] | set[str] = frozenset()) -> None:
        for key in tuple(self.tools):
            if key[0] == owner and key[1] not in keep:
                self.discard_tool(*key)

    def discard_tool(self, owner: str, identifier: str) -> None:
        self.tools.pop((owner, identifier), None)
        self._full_outputs.discard((owner, identifier))

    def clear_completions(self) -> None:
        self.completed_tool = self.own_completed_tool = None
        self.completed_key = self.own_completed_key = None

    def tool(self, owner: str, identifier: str, name: str, data: dict) -> bool:
        key = (owner, identifier)
        if key == self.completed_key or key == self.own_completed_key:
            return False
        old = self.tools.get(key)
        row = ToolActivity(
            identifier if owner == self.root_id else f"{owner}:{identifier}", name,
            summarize_input(data) or (old.input if old else None), old.response if old else None,
        )
        if row == old:
            return False
        self.tools[key] = row
        return True

    def tool_output(self, owner: str, identifier: str, text: str) -> bool:
        key = (owner, identifier)
        row = self.tools.get(key)
        if row is None or not isinstance(text, str) or not text:
            return False
        previous = row.response or ""
        if key in self._full_outputs:
            return False
        result = previous + text[:PREVIEW_LIMIT + 1]
        if len(result) > PREVIEW_LIMIT or result.count("\n", 0, PREVIEW_LIMIT) >= PREVIEW_LINES:
            self._full_outputs.add(key)
        self.tools[key] = row._replace(response=preview(result))
        return True

    def complete_tool(self, owner: str, identifier: str, response: str | None, *, at: float | None = None) -> bool:
        key = (owner, identifier)
        row = self.tools.pop(key, None)
        self._full_outputs.discard(key)
        if row is None:
            # The final SDK message can enrich a completion first seen in a hook.
            changed = False
            if key == self.completed_key and self.completed_tool and response and self.completed_tool["response"] != response:
                self.completed_tool = {**self.completed_tool, "response": response}
                changed = True
            if key == self.own_completed_key and self.own_completed_tool and response and self.own_completed_tool["response"] != response:
                self.own_completed_tool = {**self.own_completed_tool, "response": response}
                changed = True
            return changed
        completed_at = (datetime.now(UTC) if at is None else datetime.fromtimestamp(at, UTC)).isoformat()
        completed = {
            **row._asdict(), "response": response or row.response,
            "completed_at": completed_at,
        }
        if self.completed_tool is None or completed_at >= self.completed_tool["completed_at"]:
            self.completed_tool = completed
            self.completed_key = key
        if owner == self.root_id and (self.own_completed_tool is None or completed_at >= self.own_completed_tool["completed_at"]):
            self.own_completed_tool = completed
            self.own_completed_key = key
        return True
