# danieltobey/twicc fork: customizations and upkeep

Status: **APPROVED 2026-12-15 (revision 9).** F8–F11 approved, implementation in progress. F1, F2, F3, F4, F6 approved
2026-12-15 (rev 6), built and installed. F5 merged into F2; F7 dropped (the existing
"Keep the icon bar visible when the sidebar is closed" setting covers it).

## Goal

Move the local patches made to the installed TwiCC 1.99.1 (edited build output in
`~/.local/share/uv/tools/twicc/.../static/frontend`) into proper source changes on
a fork. Two payoffs:

1. **Upgrades:** rebase our branch on the new upstream tag and reinstall, instead
   of hand-patching minified files after every upgrade.
2. **PRs:** each feature lives on its own branch so the useful ones can go upstream.

## Repository layout

- GitHub: `danieltobey/twicc` (public fork). Remotes: `origin` = fork, `upstream` = `twidi/twicc`.
- Local checkout: `~/Documents/AI Work/Coding/TwiCC`.
- Branches:
  - `main`: mirror of `upstream/main`. Never commit to it.
  - `feat/<name>`: one per feature below, branched from the upstream tag. PR candidates
    contain only upstream-ready code (no fork docs).
  - `daniel`: what is installed. Upstream tag + all feature branches merged + this
    spec and `CLAUDE.local.md` (fork notes; git-ignored upstream, so force-added
    only on this branch).
- Upstream conventions apply: Conventional Commits with a body, i18n for all UI text
  (English catalog; other locales fall back to English unless we add them), tests
  where tricky, no CHANGELOG edits unless asked.

## Features

Settings marked *(PR)* default to upstream behaviour, so a PR changes nothing for
other users. Our install turns them on.

### F1. Send with Enter *(PR)* — approved 2026-12-15, touch part revised

Two separate settings, both synced, both default off (upstream behaviour):

- **"Send with Enter (keyboard)"**: for computers / hardware keyboards.
  - On: Enter sends; Shift+Enter inserts a new line. Enter does not send while an IME
    composition is active or while the `/`, `!`, `$` or `@` picker is open (Enter
    picks the entry, as today). Ctrl/⌘+Enter still sends.
  - Ours: **on**.
- **"Send with Enter (touch keyboard)"**: for phones/tablets (TwiCC's existing
  touch-device detection decides which of the two applies).
  - Off (default): the on-screen Enter key inserts a new line, as today; send with the
    send button.
  - On: the on-screen Enter key sends. The message box then carries
    `enterkeyhint="send"`, so Android keyboards (Gboard, Samsung, SwiftKey; in Chrome and
    Firefox) show a **send arrow** instead of the return key. Off: `enterkeyhint="enter"`
    (normal return key). New lines are still possible via the keyboard's own
    newline/Shift if it offers one; otherwise use the setting off.
  - Same picker / IME guards as above (no send while a word suggestion is being
    composed or a picker is open).
  - Ours: **off** (Enter = new line on the phone).
- The composer hint and Settings › Shortcuts show the active behaviour ("↵ to send,
  Shift↵ for a new line" vs "Ctrl↵ or Meta↵ to send"); on touch devices the hint is
  unchanged (it shows no key hints today).
- Verification adds a real-phone check: arrow shown/hidden per setting, Enter sends
  or adds a line accordingly.

### F2. Style layers: a small theming/layout engine (fork only)

Upstream deliberately removed theme choice (`docs/plans/2026-09-28-fixed-theme-accent-design.md`:
"one theme, one accent … do not reopen"). A theme PR would go against the author's
decision, so this stays on the fork. Revisit only if upstream asks for it (we could
open an issue first).

- **Engine:** a registry of optional *style layers*. Each layer = one CSS file scoped to
  a root class (`style-layer-<id>`) + an i18n label/hint. **Settings › Appearance ›
  Style layers** lists them as on/off switches. Enabled layers are a synced setting
  (same on every device), applied before first paint (no flash of the stock look).
- Adding a look later = drop in a CSS file and add one registry line. No component edits.
- Layers shipped now (ours all on):
  - **Flat** (theming): square corners everywhere (buttons, inputs, bubbles, cards,
    menus, status dots); no gradients (flat fills of the same hue); no drop shadows,
    glows, glass blur, fade masks or scroll shadows; gradient/shimmer text becomes
    plain text. Kept: functional patterns (colour picker, hatched "unavailable" cells,
    dashed timeline rails), circular SVG progress rings, all colours and spacing.
    Each gradient becomes a flat fill that keeps the original **contrast with its
    text**: e.g. the user bubble is solid cyan with white text in light mode, and a
    dark cyan tint in dark mode (bug found 2026-12-15: a pale fill under white text).
    Verification checks text contrast in both schemes.
    Ported from `~/.twicc/backups/local-boxy-theme.css`.
  - **Single-line session header** (layout).
  - **Single-line composer toolbar** (layout).
  - **Tight message bubbles** (layout): user-bubble padding 12 px.
- Upstream's `fixed-theme.test.js` guard forbids theme machinery by name; our layer
  names avoid its patterns (no "theme" choice, no `data-theme`), and that test stays
  green unmodified.

### F3. Archive button on chat-list rows *(PR)*

- New setting **Settings › Sidebar: "Archive button on session rows"**, default off.
- Icon-only button (box-archive icon), at the **right end of the row's bottom line**,
  always the bottom line whatever the session state, so it never jumps between rows:
  - normal view: the message count / time-ago line (the button sits after the time);
  - compact view (one line per row): the end of that single line.
- Click = the same action as the row menu's **Archive** (stops the process first, with
  the existing confirmation when crons or background shells are running). Tooltip =
  the menu's label ("Archive" / "Stop … and archive").
- Clicking it never opens the session or starts a drag.
- Archived rows (visible with "Show archived") show an **Unarchive** button in the
  same spot. Drafts show no button (they use Delete).
- Same size and colour as the other row icons; touch target at least 32 px.

### F6. Narrow, centred chat column *(PR)*

- New settings **Settings › Appearance: "Centred chat column"** (switch, default off)
  and **"Chat column width"** (slider, 40–120 characters, default 80, steps of 5;
  shown only when the switch is on). Synced across devices.
- On: the conversation (messages, tool cards, separators) and the message box share
  one column of that maximum width, centred in the chat panel. The session header and
  the Chat/Files/Terminal/... tabs stay full width. The scrollbar stays at the panel's
  right edge (only the content narrows).
- Width in characters (`ch` of the chat font), so it follows the font-size setting.
- When the panel is narrower than the chosen width (phone, split panes), the column
  simply fills the panel: no change from today.
- Other tabs (Files, Terminal, Artifacts, Browser) are unaffected.
- Ours: on, width 80 (adjust after trying it).

### F8. Latest-message preview line in the chat list *(PR)*

- New setting **Settings › Sessions › Session list: "Show latest message"**, default off.
  Per device, like the neighbouring list settings (compact view, provider icons,
  F3's archive button). Ours: on, on every device.
- On: each row (normal view) shows **one grey line under the title** with the latest
  message, cut off with "…". Rows grow by one line. Compact view: no preview line
  (compact rows stay one line).
- "Latest message" = the most recent **user message or assistant text** in the session,
  whoever wrote it (Claude and Codex alike). Tool calls, tool results, thinking, system
  and TwiCC-injected context do not count. Prefixed with the author: "You:" or the
  provider name ("Claude:" / "Codex:").
- Text is plain: markdown, code fences and line breaks collapsed to single spaces.
  Empty / draft sessions show no line.
- Updates live as new messages arrive (same channel as the other row data).

**Backend (shared by F8 and F9):**
- Two new `Session` columns: `latest_message_preview` (plain text, at most 300
  characters) and `latest_message_role` (`user` / `assistant`). Migration adds them;
  existing sessions are filled by the existing background compute (bump its version)
  rather than in the migration, so startup isn't blocked.
- Updated **incrementally** by the sessions watcher when it saves new items: only the
  newly appended items are looked at (cost follows what changed, per upstream rules),
  never a re-scan of the session.
- Exposed in the session payload and its live updates; nothing else reads them.
- The install runs the migration automatically when TwiCC starts.

### F9. Hover shows the latest message *(fork default; PR only as a setting)*

- Hovering a chat row shows a tooltip with the **latest message** (same definition and
  "You:" / "Claude:" prefix as F8), up to 300 characters, instead of the title.
  Always on, independent of F8's switch.
- Sessions with no message yet (drafts, empty): the tooltip shows the title as today.
- Applies wherever the row tooltip appears today (sidebar list and its other
  placements that show it).
- Upstream PR: would need a setting (default: title, as today); not part of our build.

### F10. Drag the chat column edges to resize it *(PR, extends F6)*

- When the centred chat column (F6) is on, each side of the column gets a **drag
  handle** in the gap just outside the column's left and right edges, running the
  height of the conversation area.
- **Visibility:** invisible until the mouse comes within a few pixels of a column edge;
  then a thin grip line appears and the cursor becomes ↔ (resize). Nothing shows
  while just reading.
- **Dragging** either handle resizes the column **symmetrically**, so it stays centred
  (dragging the right edge out by N px widens the column by 2N). The column follows
  the mouse live while dragging.
- Limits: 40–120 characters (F6's range); whole characters, no 5-step snapping while
  dragging. A width beyond what the panel can show just fills the panel, as in F6.
- **Saved on release** into the same synced "Chat column width" setting as F6's slider
  (one write per drag, not per pixel), so the Settings slider and every device follow.
- **Double-click** a handle: back to the default 80 characters.
- Esc during a drag: cancel, back to the width before the drag.
- No handles when F6's switch is off, when the panel is narrower than the column, or on
  touch devices (phone/tablet: the column fills the screen anyway).
- Keyboard/accessibility: handles are focusable separators (`role="separator"`,
  `aria-valuenow` in characters); Left/Right arrows change the width by 5.

### F11. Waiting-for-input popup: full panel width + Dismiss *(PR)*

The popup is TwiCC's pending-request form (agent questions and permission requests),
shown above the message box.

- **Width:** the popup always spans the **full chat panel width**, ignoring the centred
  column (F6), in its normal, minimized and maximized states. The message box and the
  goal bar stay in the column. With F6 off nothing changes.
- **Dismiss button** in the popup header, next to the existing minimize/maximize
  buttons (icon ✕, tooltip "Dismiss: the agent keeps waiting").
  - Hides the popup **completely** (not even the minimized bar). **Nothing is sent to
    the agent**: it keeps waiting, and the session keeps its waiting state everywhere
    else (sidebar marker, notifications, other devices).
  - A small marker **"Waiting for your answer · Show"** appears just above the message
    box, in place of the popup; clicking it brings the popup back. The existing ways of
    jumping to a pending request ("Focus pending request" in the command palette,
    Alt+Shift+PageUp) also bring it back. Opening the session from the sidebar does
    **not** (the sidebar's waiting marker only indicates; otherwise a dismissal would
    rarely last). Decided 2026-12-15 during build.
  - The message box stays as it is today while a request is pending (it explains that
    the request must be answered first).
  - Remembered per request on this device until the page is reloaded; a **new** request
    from the agent shows the popup again.
- Not part of this: changing what minimize/maximize do.

### F4. No title prompt after the first message *(PR)* — Daniel chose option b

- Today, with AI titles off, a "rename this session" dialog opens after the first
  message. New setting **Settings › Titles: "Ask for a title after the first message"**,
  default on (upstream behaviour); ours off. Off: no dialog; the session keeps its
  automatic first-message title and can still be renamed any time. AI title
  generation stays off for us (no extra model calls).

### Not in source (stays local config)

LAN bind on `0.0.0.0:3500` + password (launcher `~/.local/lib/agent-ui/twicc-local.py`
and `~/.twicc/.env`). Untouched.

## Install and upgrade

- Install: build from the `daniel` branch with upstream's release build
  (`npm ci && npm run build` in `frontend/`, then wheel) and
  `uv tool install --force <wheel>`; restart the `twicc` user service. Hashed asset
  names change on every build, so the browser cache problem goes away.
- Before installing, a backup of the current uv tool dir (rollback = reinstall 1.99.1
  from PyPI, which brings back the stock UI).
- Upgrade: `git fetch upstream --tags`, rebase each `feat/*` onto the new tag, rebuild
  `daniel`, reinstall. Conflicts are handled per feature.
- `npm ci` in `frontend/`: approved by Daniel 2026-12-15 (done).

## Verification

- Frontend unit tests for F1 (key handling, picker guard, hint text) and F3
  (visibility rules, click doesn't navigate).
- Headless screenshots in light/dark, desktop and phone widths, setting on and off
  (F2, F3, F6, F8, F9, F10 incl. drag/release/Esc/double-click, F11 dismiss/show with a real pending question).
- Live check in your Firefox after install: Enter sends, button archives, flat look.

## Open questions

None. Awaiting overall approval.
