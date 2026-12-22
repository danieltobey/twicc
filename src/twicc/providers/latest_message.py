"""The latest chat message of a session, as the one-line preview of the session list.

``Session.latest_message_preview`` / ``Session.latest_message_role``: the most recent user message or
assistant text of a main session, as plain text. Only the ``USER_MESSAGE`` and ``ASSISTANT_MESSAGE``
items count, read through the provider's search text (``extract_indexable_text_from_parsed``): tool
calls and results, thinking, system lines and compaction summaries are other kinds, and the
TwiCC-injected context blocks are removed at ingestion. A message without text (an image alone, a
Codex empty answer) does not count: the previous one stays.

Two writers, one rule: the live slice looks at its new items only (:func:`latest_message_of`), the
background compute keeps the last few candidates of its full pass (:class:`LatestMessageTracker`).
"""

from __future__ import annotations

import re
from collections import deque
from collections.abc import Iterable
from itertools import chain
from typing import NamedTuple

from twicc.cli._drop_request.sender_header import SENDER_HEADER_PREFIX, has_subagent_sender_header
from twicc.core.enums import ItemKind, ModelOutput

LATEST_MESSAGE_PREVIEW_MAX = 300

# Keyed by the plain value: an enum member hashes apart from its value, and a kind read back from
# the database is the plain string.
ROLE_BY_KIND = {str(ItemKind.USER_MESSAGE): "user", str(ItemKind.ASSISTANT_MESSAGE): "assistant"}

# Only the start of a message can reach the preview: the rest is never cleaned. Wide enough that
# Markdown syntax and blank lines at the start still leave a full preview.
_SOURCE_PREFIX = 4 * LATEST_MESSAGE_PREVIEW_MAX

_PLAIN_TEXT_PATTERNS = (
    (re.compile(r'^[ \t]*(```|~~~)[^\n]*$', re.MULTILINE), ''),  # Code fence lines (the code stays)
    (re.compile(r'!\[([^\]]*)\]\([^)]*\)'), r'\1'),  # Images: ![alt](url) -> alt
    (re.compile(r'\[([^\]]+)\]\([^)]*\)'), r'\1'),  # Links: [text](url) -> text
    (re.compile(r'<(https?://[^>\s]+)>'), r'\1'),  # Autolinks: <url> -> url
    (re.compile(r'^[ \t]*#{1,6}[ \t]+', re.MULTILINE), ''),  # Headers
    (re.compile(r'^[ \t]*>[ \t]?', re.MULTILINE), ''),  # Blockquotes
    (re.compile(r'^[ \t]*(?:[-*+]|\d+[.)])[ \t]+', re.MULTILINE), ''),  # List markers
    (re.compile(r'^[ \t]*(?:[-*_][ \t]*){3,}$', re.MULTILINE), ''),  # Horizontal rules
    (re.compile(r'\*\*(.+?)\*\*'), r'\1'),  # Bold
    (re.compile(r'__(.+?)__'), r'\1'),
    (re.compile(r'(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])'), r'\1'),  # Italic, not a 2 * 3 product
    (re.compile(r'(?<!\w)_(?!\s)(.+?)(?<!\s)_(?!\w)'), r'\1'),  # Italic, not snake_case
    (re.compile(r'~~(.+?)~~'), r'\1'),  # Strikethrough
    (re.compile(r'`([^`\n]+)`'), r'\1'),  # Inline code
)

_WHITESPACE = re.compile(r'\s+')


class LatestMessage(NamedTuple):
    preview: str
    role: str


def plain_preview(text: str) -> str:
    """``text`` (Markdown) as one line of plain text, at most :data:`LATEST_MESSAGE_PREVIEW_MAX` characters.

    Markdown syntax and code fences are removed, links keep their text, every run of whitespace
    (line breaks included) becomes one space, and a longer text is cut with "…".
    """
    text = text[:_SOURCE_PREFIX]
    for pattern, replacement in _PLAIN_TEXT_PATTERNS:
        text = pattern.sub(replacement, text)
    text = _WHITESPACE.sub(' ', text).strip()
    if len(text) > LATEST_MESSAGE_PREVIEW_MAX:
        return text[:LATEST_MESSAGE_PREVIEW_MAX - 1].rstrip() + '…'
    return text


def _subagent_message_of(parsed: dict) -> LatestMessage | None:
    """Read the exact first line before the provider's search cleanup strips indentation."""
    if parsed.get('type') == 'user':
        message = parsed.get('message')
        if not isinstance(message, dict):
            return None
        separator = '\n'  # Claude's text blocks render separately.
    elif parsed.get('type') == 'event_msg':
        from twicc.providers.codex.canonical import completed_item

        message = completed_item(parsed)
        if not message or message.get('type') != 'UserMessage':
            return None
        separator = ''  # Codex joins canonical text blocks without a separator.
    else:
        return None

    content = message.get('content')
    if isinstance(content, str):
        text = content
    elif isinstance(content, list):
        parts = (block['text'] for block in content if isinstance(block, dict) and block.get('type') == 'text'
                 and isinstance(block.get('text'), str) and block['text'])
        first = next(parts, '')
        if not first or not (first.startswith(SENDER_HEADER_PREFIX) or (not separator and SENDER_HEADER_PREFIX.startswith(first))):
            return None
        text = separator.join(chain((first,), parts))
    else:
        return None

    if not has_subagent_sender_header(text):
        return None
    header, _, body = text.partition('\n')
    role = 'subagent' if header.startswith(':: message from your spawned session ') else 'agent'
    from twicc.providers.message_text import clean_message_text

    preview = plain_preview(clean_message_text(body))
    if not preview:
        # Attachment-only sends carry the routing header but have no message body.
        _, sender, suffix = header.rstrip('\r').split('`', 2)
        title = suffix.removeprefix(' ("**').removesuffix('**")')
        preview = plain_preview(re.sub(r'\\([\\`*_\[\]])', r'\1', title)) or plain_preview(sender)
    return LatestMessage(preview, role) if preview else None


_PROGRESS = int(ModelOutput.INTERMEDIATE | ModelOutput.TOOL)
_FINAL = int(ModelOutput.FINAL)


def is_commentary(model_output: int, parsed: dict) -> bool:
    """Use F40 metadata before publishing an unread timestamp or a finished-reply preview.

    Claude can send text with a null stop reason before a separate tool block.
    Older records without the field keep their original reply behavior.
    """
    if model_output & _FINAL:
        return False
    if model_output & _PROGRESS:
        return True
    if parsed.get("type") == "assistant":
        message = parsed.get("message")
        return isinstance(message, dict) and "stop_reason" in message and message["stop_reason"] is None
    return False


def message_of(helpers, kind, parsed, model_output=0) -> LatestMessage | None:
    """The preview of one item, or None when it is not a chat message with text."""
    role = ROLE_BY_KIND.get(str(kind))
    if role is None or not isinstance(parsed, dict):
        return None
    if role == 'user' and (routed := _subagent_message_of(parsed)) is not None:
        return routed
    if role == 'assistant' and is_commentary(model_output, parsed):
        role = 'commentary'
    text = helpers.extract_indexable_text_from_parsed(parsed)
    preview = plain_preview(text) if text else ''
    return LatestMessage(preview, role) if preview else None


def latest_message_of(helpers, records: Iterable[tuple]) -> LatestMessage | None:
    """The latest message among ``records`` (``(kind, parsed, model_output)`` in line order), or None.

    Read from the end: only the items after the latest message with text are looked at.
    """
    for record in reversed(tuple(records)):
        message = message_of(helpers, *record)
        if message is not None:
            return message
    return None


class LatestMessageTracker:
    """The latest message of a full pass over a session, without reading the text of every message.

    Keeps the last :attr:`KEEP` candidates (chat messages, text not read yet); :meth:`result` reads
    them from the end. When all of them are text-less (images alone), the text of each candidate
    leaving the window has been read on its way out, so the result is exact all the same.
    """

    KEEP = 8

    def __init__(self, helpers):
        self._helpers = helpers
        self._candidates: deque = deque()
        self._evicted: LatestMessage | None = None

    def add(self, kind, parsed, model_output=0) -> None:
        if str(kind) not in ROLE_BY_KIND:
            return
        if len(self._candidates) == self.KEEP:
            # Read on its way out: it stays the answer only if every later candidate is text-less.
            self._evicted = message_of(self._helpers, *self._candidates.popleft()) or self._evicted
        self._candidates.append((kind, parsed, model_output))

    def result(self) -> LatestMessage | None:
        return latest_message_of(self._helpers, self._candidates) or self._evicted
