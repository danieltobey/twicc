# Markdown editing in the chat composer

Status **Draft, awaiting Daniel’s approval.** Requested 2026-12-16.

## Goal

Write a Markdown message either as source or in an editable formatted view. Make common formatting available from the composer on desktop and phone. Both views edit the same Markdown draft and use the same Send action.

## Proposed behavior

1. Put a **Raw** / **Formatted** switch and a compact formatting toolbar on the expanded composer. Keep the switch and frequently used actions visible on a narrow screen. Place the remaining actions in a **More formatting** menu when space runs out. The switch and toolbar have keyboard focus, accessible names, localized labels, and visible state. The collapsed composer continues to show its compact summary.
2. **Raw** shows the editable Markdown source, including every marker. **Formatted** styles the same editable text. Bold, italic, headings, lists, links, quotes and code read like their formatted equivalents. Show the source markers on the line or marked span being edited so they remain reachable with the keyboard and touch selection. Unfinished, ambiguous, and unsupported syntax remains visible and editable as source. Formatted mode supports ordinary selection, caret movement, cut, copy, paste, undo and redo throughout the draft.
3. In either view, the toolbar applies **bold**, **italic**, **heading** (levels 1–3), **bulleted list**, **numbered list**, **quote**, **inline code**, **code block** and **link**. The text actions wrap the selection or put the caret between markers when no text is selected. The block actions apply to the selection’s lines, or to the current line. Applying an active format removes its own markers where that format can be identified unambiguously. Every action changes only the affected range and undoes in one step. Link editing uses existing dialog conventions with label and destination fields. Cancel restores the selection. Links are editable text while composing. Opening a destination requires an explicit action outside the editor.
4. Switching views preserves source text, selection, focus intent and undo history. In particular it preserves marker spelling, indentation, trailing spaces, code, tables, nested lists, reference links, provider commands, and TwiCC blocks. Formatting changes only the selected source. The switch is deferred until an active text composition (such as a mobile word suggestion or an input method) has committed. Selecting a toolbar action keeps or restores the target range.
5. The same composer serves regular chats, new chats, and the Home composer. Continue using the existing per-session Markdown draft and attachment records. A mode switch neither writes the draft nor changes attachments. Reload, draft restoration, failed send, queue/interrupt send, pending questions, composer collapse, and moving a Home draft into a chat use their existing data paths. The existing send pipeline continues to apply its current trimming and provider-specific behavior to the Markdown string.
6. Both views keep the current command, message history and file pickers, snippets, code comments, dropped session links, paste and attachment handling. Enter keeps the existing hardware/touch settings and Queue Send / Interrupt Send behavior. Shift+Enter inserts a new line. Ctrl/⌘+Enter keeps its existing send behavior. Enter used by an active input method or a picker retains the current guard and precedence. PageUp history and End-to-latest-reply still use the editor’s source selection. Tab moves focus out of the composer. The proposal adds no formatting chords initially.
7. Pasting text pastes the clipboard’s plain-text representation, including literal Markdown, in either view. When the clipboard carries files, keep the existing composer attachment behavior, including file order. Copy and Cut emit the selected Markdown source, including markers in the source selection. Formatting the preview never imports clipboard HTML, requests remote images, or executes embedded markup. Pasting retains the existing command-picker and attachment semantics.
8. The composer grows and scrolls within its existing footer-height limits, including when the on-screen keyboard or questions panel is open. The toolbar can be reached by touch and keyboard without opening the keyboard when the field was unfocused. A formatting or view change preserves the transcript reading position and the existing bottom-follow behavior.

| Setting | Initial value | Storage |
| --- | --- | --- |
| Composer Markdown view | Raw | Remember the last explicit Raw or Formatted choice on that device across chats and reloads. The choice does not travel with the draft. |

## Repository findings

- `components/message/MessageInput.vue` is used by the session and Home composer. It owns one Markdown string, the picker logic, keyboard handling, and the send pipeline. It currently reads the underlying Web Awesome textarea for selection, insertion, focus and height. The main integration work is replacing those direct reads with a common editor interface. [Composer](../../frontend/src/components/message/MessageInput.vue) · [Home](../../frontend/src/components/home/modules/ComposerModule.vue)
- Draft text is saved through the existing per-session store and IndexedDB. Attachments are staged independently and the Send path snapshots their refs. Draft hydration, deliberate peer appends, failed sends, and pending Codex answers already have separate paths that the editor should continue using. [Data store](../../frontend/src/stores/data.js) · [Attachments](../../frontend/src/utils/composerAttachments.js) · [Async questions](2026-10-05-codex-async-questions-composer-spec.md)
- TwiCC already ships CodeMirror 6 and its Markdown parser. The file editor has examples of editor setup, selection and theme handling. Its save, search and code-comment behavior is specific to files. TwiCC’s chat renderer uses a separate Markdown parser, syntax highlighting and application-specific extensions, including colon blocks and details. [Dependencies](../../frontend/package.json) · [File editor](../../frontend/src/components/editor/CodeEditor.vue) · [Markdown renderer](../../frontend/src/utils/markdown.js)

## Implementation options

| Option | Benefits | Costs |
| --- | --- | --- |
| **A. One CodeMirror editor with switchable formatting** (suggested) | One editable Markdown buffer, source positions and undo history. The formatted view changes presentation only. Existing dependencies suffice. | Composer selection and picker calls need an adapter. In Formatted mode the active syntax can be visible. Complex Markdown stays source until it has explicit visual support. |
| **B. Keep the Raw textarea and add a CodeMirror Formatted editor** | The Raw path keeps native textarea behavior and its existing browser integration. | Two editor lifecycles, selection and focus synchronization, and separate native and CodeMirror undo stacks. Shared undo across mode changes would require a further history layer. |
| **C. Use a document-model editor such as ProseMirror** | Rich editing of fully styled blocks, including structural commands, with a path toward rich HTML paste. | A new dependency and a conversion between Markdown and an editor document. Exact original marker spelling and unknown TwiCC blocks would require extra source metadata and custom parsing. |

CodeMirror supports styling and replacing ranges without changing their text. Its viewport and incremental syntax tree can limit the work to the editor regions that need it. ProseMirror defines the supported node and mark types in a schema and provides separate parsing and serialization. [CodeMirror decorations](https://codemirror.net/examples/decoration/) · [ProseMirror guide](https://prosemirror.net/docs/guide/)

## Proposed implementation for A

- Use a small composer-specific CodeMirror wrapper with a stable popup anchor. Give the parent a document/selection API for reading the current source range, replacing a range, setting the selection, focusing with the current scroll policy, and detecting composition. Use the shared theme conventions without inheriting the file editor’s keymap.
- Keep one editor view for the active draft. Reconfigure Formatted decorations through a CodeMirror compartment. Use parsed Markdown ranges to distinguish text, markers, and code. Only those ranges that can be mapped safely receive marker replacement. Use the existing Markdown source string as the persistence and send interface. Map external draft edits into the active buffer without emitting an echo update. A different session starts with that session’s stored text and its own editing history.
- Route toolbar changes, snippets and insertion commands through transactions, with clear undo boundaries. Keep send, picker and paste guards at the composer boundary. Ensure successful send clears the editor only under existing rules and cannot resurrect the previous message through Undo. A keyboard or paste event must affect the session it originated in, even if the user switches chats during an attachment upload.
- Load the editor with the composer, using the existing CodeMirror packages. Keep the work local to the active composer. Reconfigure display only on switch, recompute visible styling only as editing or viewport changes require, and preserve the existing draft debounce. Use pure formatting transforms where practical and retain raw passthrough when a Markdown node cannot be styled reliably. Assess editor-loading and first-focus performance against the current composer before removing its native input path.

## Verification

1. Paste a representative draft containing nested lists, blank lines, hard breaks, links, fences, tables, TwiCC colon and details blocks, task lists, emoji, and unfinished syntax. Switch repeatedly with carets and selections in both directions. Confirm the stored Markdown and text sent to the provider equal those produced by the original send path with the same source. Edit a line in Formatted and verify only that range changed in Raw.
2. Apply every formatting action with selected text and with a caret. Test Markdown punctuation within selections and code containing backticks. Confirm scope, one-step undo and redo, and undo across a mode switch. Verify caret movement around hidden markup, selection across marked ranges and copying as Markdown.
3. Exercise Claude and Codex in a regular chat, Home and a new-session draft. Restore after reload and session switches. Verify peer appends while typing, pending Codex answers, staged and clipboard attachments, attachments-only Send, a failed dispatch, and a successful Queue and Interrupt send.
4. Exercise all existing picker and insertion paths and their focus rules. Verify hardware Enter and Shift+Enter, the Ctrl/⌘+Enter alternative, disabled shortcuts, IME composition, mobile Enter with each setting, and Escape/Tab around menus. Check touch selection and screen-reader names, including the toolbar’s overflow actions.
5. In Firefox and Chromium on desktop and a narrow Android browser/WebView, verify Raw and Formatted with the on-screen keyboard, pending requests, a long draft, and the collapsed composer. Check that the transcript holds its scroll position and that typing a single character does not invoke the transcript Markdown renderer. Record editor startup, typing and switch behavior on a long pasted draft before considering the work complete.

## Open questions

| # | Decision | Suggestion |
| --: | --- | --- |
| Q17 | What should editable Formatted look like while typing? | Use option A. Style the draft directly, with Markdown markers revealed around the caret or selection. |
| Q18 | Which toolbar actions and default view should ship? | Use the nine actions above. Start in Raw and remember the last choice per device. |
| Q19 | Should styled content from a web page or document become Markdown on paste? | Keep text and file pasting as today for the first version. |
