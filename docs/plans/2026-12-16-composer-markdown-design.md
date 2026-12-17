# Markdown editing in the chat composer

Status **Approved by Daniel 2026-12-16. Implemented with Milkdown 7.25.0.**

## Goal

Write a Markdown message either as source or in an editable formatted view. Make common formatting available from the composer on desktop and phone. Both views edit the same Markdown draft and use the same Send action.

## Proposed behavior

1. Put a discrete **Raw** / **Formatted** switch and a compact formatting toolbar on the expanded composer. One mode is displayed at a time, and both are directly editable. Keep the switch and frequently used actions visible on a narrow screen. Place the remaining actions in a **More formatting** menu when space runs out. The switch and toolbar have keyboard focus, accessible names, localized labels, and visible state. The collapsed composer continues to show its compact summary.
2. **Raw** shows the editable Markdown source, including every marker. **Formatted** behaves like a conventional rich chat editor. It displays styled headings, emphasis, bullets, numbers, quotes, links, and code while the user types and selects text. Supported Markdown markers stay hidden under the caret. Unfinished and unsupported syntax can appear verbatim. Raw gives direct access to every marker. Both modes support normal selection, caret movement, cut, copy, paste, undo and redo.
3. In either mode, the toolbar applies **bold**, **italic**, **heading** (levels 1–3), **bulleted list**, **numbered list**, **quote**, **inline code**, **code block** and **link**. Bullets and numbering have separate actions. In Raw, inline commands insert or remove Markdown markers around the selection, or place the caret between a marker pair. In Formatted, inline commands style the selection or subsequent typing. Block commands apply to the current block or selected blocks. An action can be undone in one step. Link editing uses existing dialog conventions with label and destination fields. Cancel restores the selection. Links are editable text while composing. Opening a destination requires an explicit action outside the editor.
4. A mode switch preserves the exact Markdown string and the attachment list. Keep the caret or selection on the same text when the two views can map it unambiguously. If either endpoint is inside invisible syntax, place it at the nearest editable edge of that element. Preserve focus intent and Undo across the switch. Wait for active text composition, such as a mobile word suggestion, to finish before switching. Preserve the original source of blocks the user did not edit, including indentation, hard breaks, provider commands, and TwiCC’s custom blocks. Edited blocks may use equivalent Markdown spelling.
5. The same composer serves regular chats, new chats, and the Home composer. Continue using the existing per-session Markdown draft and attachment records. A mode switch neither writes the draft nor changes attachments. Reload, draft restoration, failed send, queue/interrupt send, pending questions, composer collapse, and moving a Home draft into a chat use their existing data paths. The existing send pipeline continues to apply its current trimming and provider-specific behavior to the Markdown string.
6. Both views keep the current command, message history and file pickers, snippets, code comments, dropped session links, paste and attachment handling. Enter keeps the existing hardware/touch settings and Queue Send / Interrupt Send behavior. When Enter is set to insert a new line, it can continue a Formatted list with the next item. Shift+Enter inserts a new line within the current item. Ctrl/⌘+Enter keeps its existing send behavior. Enter used by an active input method or a picker retains the current guard and precedence. PageUp history and End-to-latest-reply still use the editor’s source selection. Tab moves focus out of the composer. The proposal adds no formatting chords initially.
7. Paste from the clipboard’s plain-text representation in both modes, preserving line breaks. Ignore clipboard HTML and keep the existing file attachment handling and order. In Raw, pasted Markdown enters the source as supplied by the clipboard. In Formatted, pasting styled content yields plain text. Copy and Cut provide Markdown text for the selected content. The editor does not load external images or run embedded markup while composing. Keep the existing command-picker and attachment semantics.
8. The composer grows and scrolls within its existing footer-height limits, including when the on-screen keyboard or questions panel is open. The toolbar can be reached by touch and keyboard without opening the keyboard when the field was unfocused. A formatting or view change preserves the transcript reading position and the existing bottom-follow behavior.

| Setting | Initial value | Storage |
| --- | --- | --- |
| Composer Markdown view | Raw | Remember the last explicit Raw or Formatted choice on that device across chats and reloads. The choice does not travel with the draft. |

## Repository findings

- `components/message/MessageInput.vue` is used by the session and Home composer. It owns one Markdown string, the picker logic, keyboard handling, and the send pipeline. It currently reads the underlying Web Awesome textarea for selection, insertion, focus and height. The main integration work is replacing those direct reads with a common editor interface. [Composer](../../frontend/src/components/message/MessageInput.vue) · [Home](../../frontend/src/components/home/modules/ComposerModule.vue)
- Draft text is saved through the existing per-session store and IndexedDB. Attachments are staged independently and the Send path snapshots their refs. Draft hydration, deliberate peer appends, failed sends, and pending Codex answers already have separate paths that the editor should continue using. [Data store](../../frontend/src/stores/data.js) · [Attachments](../../frontend/src/utils/composerAttachments.js) · [Async questions](2026-10-05-codex-async-questions-composer-spec.md)
- TwiCC already ships CodeMirror 6 and its Markdown parser. The file editor has examples of editor setup, selection and theme handling. Its save, search and code-comment behavior is specific to files. TwiCC’s chat renderer uses a separate Markdown parser, syntax highlighting and application-specific extensions, including colon blocks and details. [Dependencies](../../frontend/package.json) · [File editor](../../frontend/src/components/editor/CodeEditor.vue) · [Markdown renderer](../../frontend/src/utils/markdown.js)

## Editor choice

| Option | Benefits | Costs |
| --- | --- | --- |
| **Keep the Raw textarea and use Milkdown for Formatted** (recommended) | ProseMirror supplies styled editing and structural list and quote commands. Milkdown targets Markdown, supports Vue, and has built-in source preservation. The current Raw input can keep its keyboard and caret behavior. | Adds a dependency and a second editor surface. Cross-mode selection and Undo need integration. Markdown features outside the editor’s presets need explicit preservation and testing. |
| **Use one CodeMirror buffer with styled views** | Keeps exact Markdown, source positions and a single undo history. Reuses existing dependencies. | Decorations can style text and hide ranges. Matching a regular rich editor would require TwiCC to define and maintain behavior for typing at styled boundaries, selecting over hidden markers, and list editing. Revealing active Markdown syntax would fail the proposed Formatted behavior. |
| **Use Tiptap or ProseMirror with a separate Markdown layer** | Provides established rich editing and structural commands. | Tiptap describes its bidirectional Markdown extension as an early release. Building on ProseMirror directly adds schema, parser, serializer and source-preservation work. |

Discourse chat provides a working example of the product behavior. The user switches between Markdown and a rich editor where formatting is applied visibly as they type. Its persistent formatting toolbar works in both modes. [Discourse chat composer](https://meta.discourse.org/t/bringing-the-rich-text-editor-and-other-improvements-to-chat/415332)

CodeMirror decorations change the presentation of a source range. Hidden characters still exist in the editor’s text, and CodeMirror’s atomic ranges can make the cursor skip them. That approach leaves TwiCC responsible for the rich editing behaviors in the table. ProseMirror models the formatting and document structure directly, and Milkdown builds its Markdown editor around that model. [CodeMirror decorations](https://codemirror.net/examples/decoration/) · [ProseMirror guide](https://prosemirror.net/docs/guide/) · [Milkdown Vue integration](https://milkdown.dev/docs/recipes/vue) · [Tiptap Markdown](https://tiptap.dev/docs/editor/markdown)

Milkdown’s opt-in `preserveSource` is present in the published 7.25.0 package. With it enabled, an unedited document can retain its original source and changed blocks are normally written individually. The serializer may rewrite a neighboring block when its meaning would otherwise change, and can fall back to rewriting the entire document. Treat the option as a starting point to verify against TwiCC’s prompts. [Milkdown release](https://github.com/Milkdown/milkdown/releases/tag/v7.25.0) · [Source preservation details](https://milkdown.dev/docs/api/core#markdown-source)

## Proposed implementation

- Keep the existing Markdown draft and Send path as the authority. Use the current textarea for Raw and load a minimal Milkdown setup for Formatted on first use. Give both editor surfaces a small common interface for selection, insertion, focus and composition, with one stable popup anchor. Keep provider-specific pickers and send behavior at the composer boundary.
- Enable source preservation. A mode switch alone never commits a parse/serialize result to the draft. Before committing a Formatted edit, verify that serialization preserved unchanged surrounding source. Represent unsupported TwiCC blocks as verbatim source where needed. If a draft cannot be edited safely in Formatted, leave its contents intact and present an actionable message with Raw available. Keep pending edits recoverable if a conversion fails after typing.
- Map selections using source spans of parsed blocks and their editable text; define the nearest-edge behavior for links and hidden markers. Route undo and redo through shared composer history across switches so an edit in either surface can be undone in the other. Preserve current draft hydration and peer appends without echoing them. On successful send, clear the composer under existing rules and clear the sent message’s undo history.
- Measure lazy load, first focus, and serialization in a long pasted prompt on desktop and Android. Keep work within the active composer and existing draft debounce. The compatibility check after approval must cover ordinary styled editing, IME, real picker actions, and exact preservation of custom blocks before choosing a package configuration.

## Verification

1. Paste a representative draft containing nested lists, blank lines, hard breaks, links, fences, tables, TwiCC colon and details blocks, task lists, emoji, and unfinished syntax. Switch repeatedly with carets and selections in both directions and confirm the source is identical. Edit a supported block in Formatted and verify unchanged surrounding source and provider payload against the original send path. Exercise a conversion that would otherwise rewrite the whole draft.
2. Apply every formatting action with selected text and with a caret. Verify distinct bullet and numbering actions, visible list structure while typing, caret movement through styled text, and the absence of supported markers when text is focused or selected. Test link boundaries and code containing backticks. Confirm selection mapping, one-step undo and redo across mode switches, and copying as Markdown. Paste clipboard HTML with a plain-text counterpart and verify the plain text is used. Paste a clipboard file and verify the attachment path.
3. Exercise Claude and Codex in a regular chat, Home and a new-session draft. Restore after reload and session switches. Verify peer appends while typing, pending Codex answers, staged and clipboard attachments, attachments-only Send, a failed dispatch, and a successful Queue and Interrupt send.
4. Exercise all existing picker and insertion paths and their focus rules. Verify hardware Enter and Shift+Enter, the Ctrl/⌘+Enter alternative, disabled shortcuts, IME composition, mobile Enter with each setting, and Escape/Tab around menus. Check touch selection and screen-reader names, including the toolbar’s overflow actions.
5. In Firefox and Chromium on desktop and a narrow Android browser/WebView, verify Raw and Formatted with the on-screen keyboard, pending requests, a long draft, and the collapsed composer. Check that the transcript holds its scroll position and that typing a single character does not invoke the transcript Markdown renderer. Record editor startup, typing and switch behavior on a long pasted draft before considering the work complete.

Isolated Chromium exercised real composer components for Claude on desktop and Codex at a touch viewport, including draft restore, selection and undo, all toolbar actions, plain-text and file paste, provider pickers, pending question answers, queue and interrupt send, and mode switching during simulated IME input. A Firefox smoke check covered rich rendering, selection, formatting commands and plain-text paste. Physical Android keyboard and WebView checks, the complete Home-to-chat draft handoff, and every snippet and drop source remain for acceptance testing.

## Decisions from Daniel

- ~~Q17~~ Use a discrete switch between Raw and Formatted. Formatted should work like a standard Markdown-capable chat editor.
- ~~Q18~~ Keep the proposed toolbar and default to Raw, remembering the choice on the device. Include distinct bullet and numbering actions.
- ~~Q19~~ Keep plain-text and file paste. Skip rich clipboard conversion.
- ~~Q20~~ Equivalent Markdown spelling is acceptable within edited blocks. Preserve untouched source.

## Open questions

| # | Decision | Suggestion |
| --: | --- | --- |
None.
