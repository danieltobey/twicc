# danieltobey/twicc fork: customizations and upkeep

Status: **revision 29. F1–F4, F6 and F8–F43 are built on `daniel`. F44–F45 dropped. F46–F53 implemented. F54 approved for a follow-up release. F55 and F56 implemented.**
F5 merged into F2; F7 dropped (the existing
"Keep the icon bar visible when the sidebar is closed" setting covers it).

## Goal

Move the local patches made to the installed TwiCC 1.99.1 (edited build output in
`~/.local/share/uv/tools/twicc/.../static/frontend`) into proper source changes on
a fork. Two payoffs:

1. **Upgrades:** integrate the new upstream tag on a short-lived branch and reinstall, instead
   of hand-patching minified files after every upgrade.
2. **PRs:** export useful changes on separate upstream review branches.

## Repository layout

- GitHub: `danieltobey/twicc` (public fork). Remotes: `origin` = fork, `upstream` = `twidi/twicc`.
- Local checkout: `~/Documents/AI Work/Coding/TwiCC`.
- Branches:
  - `main`: mirror of `upstream/main`. Never commit to it.
  - `daniel`: the default branch of the fork and its single releasable
    branch. Follow GitHub Flow with a local review before merging.
  - Start short-lived `feature/*` or `fix/*` branches from current `daniel`.
    Review each requested change and its tests against the agreed spec.
    Merge verified changes into `daniel`, push, and verify the remote
    contains the merged commit before scheduling its build. Remove merged
    temporary branches. Keep an unfinished feature listed explicitly.
  - Upstream PRs are separate exports against upstream without fork-only
    code or docs. Apply approved changes from PR review back to a short-lived
    fork branch and verify the feature in the release, including any adaptations.
    A screenshot or a passing test on an export alone does not establish delivery.
- Upstream conventions apply: Conventional Commits with a body, i18n for all UI text
  (English catalog; other locales fall back to English unless we add them), tests
  where tricky, no CHANGELOG edits unless asked.

## Features

Settings marked *(PR)* default to upstream behaviour, so a PR changes nothing for
other users. Our install turns them on.

### F1. Send with Enter *(PR)* — approved 2026-12-15, touch part revised

Two separate settings, both synced, both default off (upstream behaviour):

- **"Send with Enter (keyboard)"**: for computers / hardware keyboards.
  - On: Enter sends; Shift+Enter inserts a new line and continues a Markdown list
    when applicable (F47). Enter does not send while an IME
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
- Advertise Send on the touch keyboard only when its Send shortcut is actually enabled. Place keyboard shortcut hints with the keyboard switch.
- Verification adds a real-phone check: arrow shown/hidden per setting, Enter sends
  or adds a line accordingly.

### F2. Style layers: a small theming/layout engine (fork only)

Upstream deliberately removed theme choice (`docs/plans/2026-09-28-fixed-theme-accent-design.md`:
"one theme, one accent … do not reopen"). A theme PR would go against the author's
decision, so this stays on the fork. Revisit only if upstream asks for it (we could
open an issue first).

- **Engine:** a registry of optional *style layers*. Each layer = one CSS file scoped to
  a root class (`style-layer-<id>`) + an i18n label/hint. **Settings › Display ›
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

- New setting **Settings › Sessions › Session list: "Archive button on session rows"**,
  default off. Per device, like its neighbours (compact view, provider icons); confirmed
  by Daniel 2026-12-15 ("follow what similar UI settings do").
- Icon-only button (box-archive icon), at the **right end of the row's bottom line**,
  always the bottom line whatever the session state, so it never jumps between rows:
  - normal view: the message count / time-ago line (the button sits after the time);
  - compact view (one line per row): the end of that single line.
- Click = the same action as the row menu's **Archive** (stops the process first, with
  the existing confirmation when crons or background shells are running).
  The row button tooltip and accessible name always say **Archive** or
  **Unarchive**. Keep process details in the menu and confirmations.
- Clicking it never opens the session or starts a drag. Enter on the focused button must activate it without triggering list navigation.
- When the open chat is archived, open the next visible unarchived chat in
  the current sidebar order. At the end, use the nearest preceding visible
  unarchived chat. If the archived chat was hidden by a filter or collapsed
  section, use the first visible unarchived chat. With no eligible chat,
  return to the current project or workspace without an open chat. Keep
  the sidebar filters and selection mode. Apply the same behavior to the
  row button, menus and batch archives, skipping chats also being archived.
  A failed archive restores the chat and shows the error in place.
- Archived rows (visible with "Show archived") show an **Unarchive** button in the
  same spot. Drafts show no button (they use Delete).
- Same size and colour as the other row icons; touch target at least 32 px.

### F6. Narrow, centred chat column *(PR)*

- New settings **Settings › Display: "Centered chat column"** (switch, default off)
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
  and TwiCC-injected context do not count. Prefix user messages with "You:".
  Assistant messages have no author prefix. For a TwiCC child report use
  **Subagent** as the author and show the message body instead of the raw
  routing header. Use **Agent** for the corresponding parent message.
  Identify the exact opening header before Markdown cleanup. Keep quoted,
  fenced and ordinary human messages attributed to the user. Apply this to
  F9 as well, for both providers, live updates and existing chats. Preserve
  the original message and protocol role.
- Text is plain: markdown, code fences and line breaks collapsed to single spaces.
  Empty / draft sessions show no line.
- Updates live as new messages arrive (same channel as the other row data).

**Backend (shared by F8 and F9):**
- Two new `Session` columns: `latest_message_preview` (plain text, at most 300
  characters) and `latest_message_role` (`user` / `assistant` / `commentary` / `subagent` / `agent`). Migration adds them;
  existing sessions are filled by the existing background compute (bump its version)
  rather than in the migration, so startup isn't blocked.
- Updated **incrementally** by the sessions watcher when it saves new items: only the
  newly appended items are looked at (cost follows what changed, per upstream rules),
  never a re-scan of the session.
- Exposed in the session payload and its live updates. F37 also uses these
  fields to keep progress text out of reply alerts.
- The install runs the migration automatically when TwiCC starts.

### F9. Hover shows the latest message *(fork default; PR only as a setting)*

- Hovering a chat row shows a tooltip with the **latest message** (same definition and
  author prefix as F8), up to 300 characters, instead of the title.
  Always on, independent of F8's switch.
- Sessions with no message yet (drafts, empty): the tooltip shows the title as today.
- Applies wherever the row tooltip appears today (sidebar list and its other
  placements that show it).
- Upstream PR: would need a setting (default: title, as today); not part of our build.

### F10. Drag the chat column edges to resize it *(PR, extends F6)*

- When the centred chat column (F6) is on, each side of the column gets a **drag
  handle** along the column's left and right edges, running the height of the
  conversation area. The handle sits 12 px inside the edge, in the column's empty side
  padding, so its grip line is a few pixels from the text instead of out in the margin
  (changed 2026-12-15, Daniel: "shrink that gap").
- **Visibility:** invisible until the mouse comes within a few pixels of a column edge;
  then a thin grip line appears and the cursor becomes ↔ (resize). Nothing shows
  while just reading.
- The handle's pointer area must leave the message hover controls reachable (F29).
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

### F11. Waiting-for-input layout and Dismiss *(PR)*

The popup is TwiCC's pending-request form (agent questions and permission requests),
shown above the message box.

- **Permission requests** in normal and minimized views sit directly above the input, aligned to its width,
  below the activity indicator. Reserve vertical space in the layout so the
  transcript shrinks and grows as the request appears and closes. Maintain F23
  bottom following and preserve the reading position when scrolled up.
  Keep the approval controls reachable on narrow and short screens. Explicit
  Maximize opens the existing full-session overlay.
- Blocking agent questions retain the full chat panel width in normal, minimized
  and maximized states. F48 covers nonblocking messages above the input.
  The message box and goal bar stay in the column.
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

### F12. Swap icon for "switch" buttons *(PR)* — approved 2026-12-15

- Every icon that means "switch to the other one" changes from the reload-like circular
  arrows (`repeat`) to **two opposing arrows** (`arrow-right-arrow-left`, already
  available in TwiCC's icon set). Places: the quota popover's provider switch and its
  period switch, the quota card's provider switch (removed by F14), and the provider-status switch in the
  Settings footer.
- Real reload / refresh / undo icons are unchanged.

### F13. Quota popover: clearer top section *(fork)* — approved 2026-12-15

Replaces everything above the cost estimates in the popover. Cost estimates and the
buttons at the bottom are unchanged (their redesign is a later step). Applies wherever
this popover body is used (sidebar, home page). Mockup: session artifact `quota-panel`.

- **Header:** provider ⇄ · period ⇄, and "Resets 3:00 PM" at the right, the only place
  that gives the reset time (with the weekday when it isn't today).
- **Status strip**, one line, white on a solid fill:

  | State | Text | Fill |
  |---|---|---|
  | Will run out before the reset | "⚠ Empty in 1h 25m · 18m without quota" (time left until empty, counting down; was a clock time, changed 2026-12-15) | red |
  | Lasts until the reset | "✓ Good pace · ~18% to spare" | green |
  | Used up | "⚠ Quota empty" | red |
  | Period not started | "Not started" | neutral grey |

  - "To spare" = the share of quota left at the reset if the pace of the whole quota
    window continues: 100% × (1 − pace), rounded.
  - "Empty" time = the cutoff TwiCC already computes.
- **Quota bar:** labels above it, "Quota **97%** used" left and "**3%** left" right. Bar in
  the existing severity colour (by pace band, see F25: yellow, green or red, or
  when used up).
- **Time bar:** labels above it, "Time **4h 33m** gone" left and "**27m** left" right, in
  time, never a percentage. Neutral colour, nothing drawn on top (no red stripes). Keeps
  counting between data refreshes. Hidden when the period hasn't started.
- **Pace:** start with "Quota Window". For five-hour quotas follow it with
  2 hours and 30 minutes. For weekly quotas follow it with 24 hours, 6 hours,
  2 hours and 30 minutes in that order. Use weekly utilization and the full
  weekly allowance for each weekly rate so a change in work pace or agent effort
  becomes visible quickly. Each option shows a multiplier like "1.1×" in its
  severity colour. 1× = using quota exactly as fast as time passes. A recent window with
  no data is left out, as today. Keep labels fixed at the selected nominal
  duration even if history is partial. Show the actual measured interval
  on hover or keyboard focus. For each recent choice, divide the observed
  quota use by the fraction of the quota window covered by the choice's
  full named duration, even when the readings span less time. Leave gaps
  unfilled. Quota Window keeps its rate since the start of the quota period.
  Present these choices as one row of selectable vertical bars. Give each
  window equal width regardless of its duration. Use a shared nonlinear
  height scale based on log(1 + rate) and a visible 1× reference line.
  Preserve zero, exact multiplier labels and severity colours. Let the
  scale accommodate large rates without clipping. Keep labels legible,
  selection distinct from focus, and mouse, keyboard and touch targets
  working at desktop and phone widths. Verify zero, 1× and a 15× spike.
  Verify 24h and 6h use their named durations with 19h50m and 3h10m of data.
  Matching measured spans can produce different rates when the choices
  have different named durations. Keep the sidebar rate and label consistent.
  Verified in isolated Chromium on desktop and at 360px on 2026-12-20 with
  simulated history, including distinct selections for identical samples.
  Both themes passed 0×, 1×, 15× and reference-line alignment checks.
  The height scale tops out at the largest visible pace or 2×, whichever
  is higher. All six locales fit at 360px.
- Text meets 4.5:1 contrast in light and dark (3:1 for the large pace figures).

### F20. Quota popover: pace gauge in the status strip, labels inside the bars *(fork, changes F13)* — approved 2026-12-15

Daniel, 2026-12-15: "In the mini popover, the element that predicts when I'll empty my quota
should show a pace bar like in the mini view. The quota and time text can also be merged into
their bars for consistency."

- **Status strip = the pace gauge, full width:** the whole strip is the gauge (no separate
  small bar), with the text on top of it. A thin centre line marks on pace (1×); a marker, darker than the strip's
  fill, sits at the pace's position (½×–2×, log scale) under the text. Pegged at either end:
  the marker becomes a wide block at that end. No gauge while the pace isn't measurable
  (e.g. "Not started"). The detailed gauge has no hover text. F18 covers sidebar hover.
- **Pace selection.** Each F13 bar is a button. The selected bar has a distinct border and its
  rate drives the strip's gauge. Default "Quota Window". The choice is shared by popovers
  for the same provider and period. Remember it on this device across page
  reloads and browser or TwiCC restarts. Keep the saved choice when a
  measure is temporarily unavailable and restore it when data returns.
  Verify independent choices, missing data and invalid or unavailable storage
  on desktop and mobile. **Each provider and
  period has its own selection** (Daniel, 2026-12-15). **It also drives the
  mini panel's gauges** (F18), row by row: each recent selection uses that row's
  named-duration rate from F13. A row without a real recent measure falls back
  to its whole-window pace (Daniel, 2026-12-15).
- **Bars:** the labels move inside the bars, which are taller (1.5 rem), with the same
  wording ("Quota 97% used" / "3% left", "Time 4h 33m gone" / "27m left"). The text is ink
  white over the fill and normal text colour over the empty part (the fill's edge cuts
  through the text); on the amber fill the ink is dark, for contrast.
- Unchanged: wording and translations (no new text), costs and other controls.

### F14. Sidebar usage panel with time markers *(fork)* — revised 2026-12-20

Replaces the one-provider card at the bottom left of the sidebar.

- One block per enabled provider that has usage data (Claude, then Codex), separated by
  a line. No provider switch in the panel any more.
- **One grid for the whole panel**, so every element lines up in columns across all rows:
  provider name | period ("5h", "7d", in bold, ahead of the bar; changed 2026-12-15) | bar | % used | pace gauge (F18). The text right of the
  bars is **left-aligned** in its columns, except the percentage, which is
  **right-aligned** (so the digits line up).
- Bar: quota used, in F13's severity colour. Show time remaining on bar hover
  alone, with no separate time-left column in the sidebar.
- Draw a thin contrasting vertical marker across each five-hour and weekly usage
  bar at the elapsed fraction of its quota window. Update with the existing clock,
  independently of the pace selection. Keep it visible over the fill and the
  empty track in either theme and at narrow widths. Omit it without a known
  active window. Extra credits have no such quota marker.
- Removed from the panel: the time bar, the red stripes and the "×1.6" figure (all in the
  popover), and "3 min. ago" (now in the tooltip on the provider name). The stale-data
  warning icon stays, next to the provider name, with its refresh popup.
- Hovering the period or percentage opens F13's popover on that provider and
  period. A click or tap anywhere in a quota row opens its details, including
  the bar, pace gauge, multiplier, and gaps. The provider name targets the row
  at the pointer height. Keep its refresh control independent. Highlight the
  row on hover and keyboard focus. Enter or Space opens the focused row.
  Keep explicitly opened details visible while moving to the controls and
  interacting with them. Outside presses dismiss the popover. Reopening a row
  always starts on its provider and period. Cancel pending hints when opening
  details, including on a quick reopen. Show just one popup at a time.
  The popover's switches change only the popover.
- Extra usage, when TwiCC shows it today, is a third row in that provider's block on the
  same grid. "Hide the 5-hour quota" still applies.
- Narrow sidebar: hide text as space runs out. At 150 px
  the provider's icon replaces its name.
- The home page's quota cards keep their current layout. Their provider switch, which only
  the sidebar used, is gone.
- Codex extra usage is only a credit balance: the credits text takes the bar's place.
- F30 adds an outline to the active chat provider's block.

### F18. Pace gauge in the sidebar usage panel *(fork)* — approved 2026-12-15

Daniel, 2026-12-15: "let's do the marker, 1/2x to 2x. when a marker is pegged, the whole bar
should change color." Extends F14.

- A fifth column on F14's grid, after the percentage: a small **pace gauge** on every 5h and 7d
  row (not on extra usage, which has no pace).
- The gauge is a short track with a **centre line = on pace (1×)** and a **marker**. Left of
  the centre = using quota slower than time passes; right = faster.
- Scale ½× to 2×, logarithmic, so ½× and 2× sit equally far from the centre:
  marker position = 0.5 + log2(rate) / 2, clamped to 0–1. Use the selected
  pace rate from F13.
- Marker colour = the row's F13 severity colour.
- **Pegged:** when the rate is ≤ ½× or ≥ 2×, the whole track takes the severity colour
  (green at the left end, red at the right end), the marker stays at the end.
- No gauge while there is no measurable pace (the window has just started, or no reset yet). A rate of 0 (nothing used) is measurable: the marker is pegged left.
- Show the selected pace multiplier ("2.1×") beside each gauge. Hovering the gauge
  shows the effective selected window ("Quota Window" or a compact duration such
  as "6 h"). Keep both synchronized with the popover for each provider and quota
  period, including when a missing recent reading falls back to the quota window.
- Keep the gauge visible while room permits. Hide its multiplier before the gauge
  as the sidebar narrows. Narrow layouts follow F14.

### F19. Tighter gaps in the composer's settings chip *(fork)* — approved 2026-12-15

Daniel, 2026-12-15: "The gaps in this selector are big. shrink them" (the "Sonnet · Medium ⚠ ^" chip).

- The gap between the chip's parts (model, dot, effort, icons, chevron) stops growing with the
  composer at 6 px (upstream: up to 12 px). The 4 px minimum on narrow composers is unchanged.

### F21. Chat cards use the full column width *(fork, changes F6 and F15)* — approved 2026-12-15

Daniel, 2026-12-15: "Yes, messages use the full width."

- In the centred chat column, message cards are no longer capped at 85% of the column (95%
  on narrow lists): they use all of it, keeping their usual spacing on both sides. This holds
  at every column width, not only at full width. Without the centred column (setting off)
  nothing changes.

### F22. End key jumps to the agent's latest message *(fork)* — approved 2026-12-15

Daniel, 2026-12-15: "Pressing the "end" key in an empty chat message window or when the cursor
is at the end of a chat message should scroll the main chat to the top of the agent's latest
message. this should be a setting. it should display in the hint text of the edit box."

- A synced setting "End key jumps to the agent's latest message" (Settings › Display or
  the composer settings next to Send with Enter; wherever "Send with Enter" is), **off by
  default**; on in Daniel's install (the installer sets it with `setdefault`).
- With it on, a bare End (no Shift/Ctrl/Alt/Meta) in the message box scrolls the main chat so
  the **top of the agent's latest message** is at the top of the view, when the box is empty or
  the caret is at the very end of the text with nothing selected. In any other case End
  behaves as usual (moves the caret to the end of the line). Not while an IME composition or
  a `/ $ ! @` picker is open.
- "The agent's latest message": the last assistant text block of the main chat (not tool
  calls, not the user's own message). If there is none, End behaves as usual.
- With the setting on, the keyboard placeholder includes "At end: End = latest reply"
  when idle and "End, End to scroll to latest message." while the agent is working
  (both in all 6 locales).
- Open question 2 (default chosen: the key press is consumed only when it jumps).

### F23. Scroll on new messages only when the end of the chat is visible *(fork)* — approved 2026-12-15

Daniel, 2026-12-15: "When I send a message, it shouldn't automatically scroll the chat down." Then,
replacing that: "Instead of "no scroll on send", the page should only scroll on new messages if the
end of the chat is visible in the chat window."

- **The rule:** the chat scrolls for a new message (the one he sends, or one that arrives) **only if
  the end of the chat is visible in the chat window** at that moment ("visible" = within a few pixels of
  the very bottom, as the existing at-bottom test). If he is reading higher up, nothing moves.
- When the end is visible, sending scrolls no farther than the actual message end.
  Remove the extra half-window of scrollable blank space. Short messages stay at
  the bottom in a full chat. Preserve normal edge padding and allow a long message
  to show its beginning. Check wheel, touch, End, resize, switching and streaming.
  When the end was visible before a received message, smoothly follow the new
  bottom. During rapid messages, streaming text, tool rows, delayed measurements
  and changes to the visible chat height, move toward the current end without
  queuing a separate scroll for each update. If the system requests reduced motion
  or **Reduce effects** is enabled, follow immediately.
  Content growth and the program's own scroll adjustments must never cancel
  follow. Use the actual end of the messages. Scrolling up stops the follow
  immediately. Returning to the end allows the next update to follow again (Q7).
- Keep a separate follow flag for each main chat while switching chats.
  Scrolling up to read clears it. Reaching the actual message end sets it.
  Switching chats, temporarily hiding the transcript and changes in row
  heights must not change that choice. On return, a following chat goes
  straight to the latest content, even if only the last row grew. Otherwise
  restore the reading position. Explicit navigation takes precedence, and
  the normal first-open behavior is unchanged. The flag lasts while the
  chat is retained in the tab cache. A fresh mount uses first-open behavior.
- Verify repeated switches between a following chat and one scrolled up.
  Include incoming rows and streaming growth while away, a delayed resize,
  a new arrival after return, manual re-arming, and explicit jump targets.
  Check intermediate positions during a follow animation, interruption by wheel
  or touch, rapid arrivals while already moving, and immediate following with
  reduced motion on desktop and mobile.
  Smooth follow, interruption and both reduced-motion paths were verified for
  Claude Code and Codex in isolated desktop and touch Chromium on 2026-12-21.
  The cached switch behavior was verified with both providers in isolated
  Chromium on 2026-12-20, including the hidden-tab case and viewport clamping
  while reading older messages.
- A setting "Only scroll on new messages when the end of the chat is visible", per device, **on by
  default in the `daniel` branch** (off = a send always scrolls). The setting uses `scrollOnlyAtEnd`
  and replaces the earlier "Scroll the chat when I send" setting.
- Built on `feat/scroll-only-at-end-impl` and merged into `daniel`.

### F24. Session header: collapse before wrapping *(fork, updated by F27)* — approved 2026-12-15

Daniel, 2026-12-15 (screenshot of the header on a narrow window, buttons wrapped onto new lines):
"Instead of spilling over into new lines, elements should try to collapse when the window
shrinks. If they can't, then we can expand to multiple rows."

Applies to the session header (title row, the action row Search / View in timeline / Pin / Mute /
Archive / Rename / Share, the stats row: message count, time, model, context ring, and the process row:
process stats and Interrupt / Stop / Archive).

- **Order of collapsing as the width shrinks** (defaults, open question 6), each step only when
  the previous one is not enough, and each row independent:
  1. the text of the action buttons goes (icon only, the name stays as tooltip and accessible name);
  2. long texts shorten with an ellipsis (the directory path from its left, the title at its end) down to a minimum;
  3. in the stats and process rows, secondary figures drop their icon-less text labels or hide
     (time first, then size), keeping the message count, model and context ring;
  4. only when all this is not enough do the elements wrap onto further rows, as today.
- Widening the window brings everything back in the reverse order. No layout jump at the
  breakpoints beyond the collapse itself; no hard-coded widths for translated text: the
  decision uses the measured width of the content, so every locale works.
- On desktop, resizing the browser keeps the sidebar at its set pixel width so the header
  and chat do not jump sideways. The divider still adjusts the saved width.
- Nothing is removed from the header at normal widths; wide windows look exactly as now.

*Built on `feat/header-collapse`: measured collapse levels (`useCollapseLevels`) for the stats row (time, then cost), the process row (button names, then duration, then memory) and the identity row (ellipsis, then wrap); actions row keeps its existing label step.*

### F25. Pace bands: Low / On / High *(fork, changes F13, F14, F18, F20)* — approved 2026-12-15

Daniel, 2026-12-15: "Everywhere applicable, when pace is below 0.5, we should say "Low pace" and
turn yellow. "On pace" is for 0.5 to 1.2. "High pace" is for above 1.2."

- Bands of a pace (burn rate; 1× = using quota exactly as fast as time passes):
  below 0.5 = **Low pace**, yellow; 0.5 to 1.2 (inclusive) = **Good pace**, green (was worded "On pace" until 2026-12-15); above 1.2 =
  **High pace**, red.
- **Colours everywhere** follow the bands: the quota bars (mini panel, popover, home cards), the usage
  rings, the pace figures in the popover chart, the gauge markers. This replaces the old
  green < 0.9× / amber < 1.15× / red rule, so amber from 0.9× to 1.15× is gone. A used-up quota is
  still red whatever the pace.
- **Status strip** (when the quota lasts until the reset): its words and fill follow the band of the
  pace the strip's gauge shows (the selected pace bar, default Quota Window):
  "Low pace · ~N% to spare" (yellow fill, dark text), "Good pace · ~N% to spare" (green),
  "High pace" (red). The "to spare" part shows only for the Quota Window pace, and never for High
  pace. "Empty in …" and "Quota empty" stay as they are (red).
- New texts in 6 locales: low pace, low pace with spare, high pace.

### F26. Layout menu hidden when it has nothing to offer *(fork)* — approved 2026-12-15

Daniel, 2026-12-15 (screenshot of the ⋮ menu above the chat showing only "Select layout / Single pane"):
"there seems to be a vestigial panel that you can open from the left side of the row directly above the
chat window".

- The ⋮ layout menu in the tab row above the chat is **not shown** when it could only offer "Single pane":
  the session is in single pane, no layout has been saved, and no scope default layout exists.
- It appears as soon as any of those is true (docks open → "Save layout"; a saved layout or scope
  default exists → the list and "Manage layouts…"). Nothing else changes; upstream's split-pane
  feature itself is untouched.
- Suggestion (not built): a setting to always hide it — say if wanted.

### F27. Session header cleanup *(fork, supersedes parts of F24)* — approved 2026-12-15

Daniel, 2026-12-15 (screenshot of the header: title, project / folder / branch chips, action buttons,
stats chips, process row with Interrupt / Stop / Archive): "Let's clean up the header above the chat.
First, we should always try to show as much of the chat title as possible - fill available space. The
folder icon should open the git working directory in the system file explorer. Hovering over the git
branch should hint the full branch name in addition to the existing text. View in timeline, pin, mute,
archive, rename, and share can all be moved into an overflow menu - these are actions you do not use
frequently. Search should remain a first-class action. Message count, last activity, and model name can
all be removed. Context window should move to the bottom, near the model selector below the chat message
box. The entire claude state window can be removed. Remove the redundant Archive button."

- **Title, folder path and branch name share the spare width** (Daniel, 2026-12-15: "If there's
  excess space in the title bar, we should also expand the branch name and folder path... expand the
  title, branch, and folder path roughly the same amount so expanding always shows a bit more of
  everything"). The row uses all its width: the three texts grow together by roughly the same amount
  of extra width (equal shares of what is left after the other items), each shortening with an
  ellipsis only when its text truly does not fit; the title never takes everything while the path
  and branch stay shortened. Shrinking takes from all three in the same way. The path still
  shortens from its left. The other items (project chip, Search, ⋮) keep their natural size.
- **Folder icon** (the one before the directory path): a click opens the session's working
  directory (the git working directory; the session's directory when it is not a git one) in the
  system file explorer, **on the machine running TwiCC**. New small backend endpoint; the path comes
  from the session, never from the request. **Works only from the same machine** (Daniel,
  2026-12-15): the server refuses unless the request really comes from the local machine (loopback
  address and no proxy/Tailscale forwarding headers: a Tailscale or LAN connection is not local, even
  when a proxy forwards it from 127.0.0.1), and the folder icon is inert (no click action, no
  pointer) when the page is not opened via localhost / 127.0.0.1.
- **Branch chip:** the hover text keeps what it says today and adds the **full branch name**
  (the chip itself may still show it shortened).
- **Actions row:** only **Search** stays visible. View in timeline, Pin, Mute, Archive, Rename and
  Share move into an **overflow (⋮) menu** at the end of that row, same behaviour, labels and icons
  as today; Pin/Mute show their current state in the menu.
- **Removed:** the message count, the last-activity time and the model name chips; the process
  "state" chip (turn duration and memory); the second **Archive** button on the right of the process row
  (Archive is in the overflow menu, including at compact height).
- **Kept:** the **Interrupt** and **Stop** buttons while a process runs (Q8).
- **Context window ring:** moves to the composer, to the right of / beside the model-settings chip below
  the message box, same information and tooltip as today. It must not disturb that chip's own collapsing
  (F-composer chip) nor the F19 gaps.
- F24's header collapsing now applies to what is left (title, chips, Search + ⋮, Interrupt/Stop); parts of
  it that no longer have anything to collapse (stats chips, process stats) are removed with them.
- Restore responsive session header reflow at narrow widths. Keep the
  title, project, directory, Git branch, Search, overflow and applicable
  process actions visible whenever present. Hide action labels before
  the title becomes too short to identify. Reserve room for title text
  beyond the icons and reflow to additional rows when needed. Preserve the single-line layout when it
  fits. Test with the same working chat across widths including compact
  height, touch and desktop. Keep intentional overflow actions in the menu.
- Project header: unchanged.

*Built on `feat/header-cleanup-impl`. All three labels share the single-line header; in the stacked header, the title fills its row and the folder and branch share theirs.*

### F28. Send at next step and Interrupt & send *(fork)* — approved 2026-12-15

Use **Send at next step** and **Interrupt & send** as the user-facing
names for the following existing modes. Provide localized hover and focus
hints explaining that the first keeps the current turn running while the
second stops it before delivery. Keep both usable on narrow screens.
Preserve the preference, shortcuts and provider dispatch behaviour.

Daniel, 2026-12-15: "Let's add queued send and interrupt send as options. By default, pressing enter
will queue a message. There will be two Send buttons - Queue Send and Interrupt Send. A toggle between
them lets you choose what you're doing."

- While the agent is **working** (a turn is running), sending has two modes:
  - **Send at next step:** The message is handed to the agent and reaches it as soon as
    possible (between its steps); the running turn is not interrupted.
  - **Interrupt & send:** first interrupts the running turn (exactly what the Interrupt button does),
    then sends the message so the agent answers it next.
- **The toggle:** a two-position switch next to the Send button. The
  Send button reflects and uses the chosen mode.
  The choice is remembered per device (a local setting); **Send at next step is the default**.
- **Enter** sends in the chosen mode when Send with Enter (F1) is enabled, so by default
  Enter queues. Ctrl/Cmd+Enter then sends in the **other** mode. With Send with Enter
  disabled, Ctrl/Cmd+Enter is the only send shortcut and uses the chosen mode (Q10).
- When the agent is **not working** (idle, starting, a draft) there is nothing to queue or interrupt: the
  toggle is hidden, the button is the plain Send as today.
- The working-state placeholder names the keys and their actions directly, with the platform's
  primary modifier. The default on PC uses Enter for the next step and Ctrl+Enter to interrupt and send. With the End setting on, append the F22 hint.
- Failure: if the interrupt cannot be delivered, the message is **not** sent and the draft is kept,
  with the same error display as a failed send. The composer waits up to 10 seconds for the agent
  to return to its ready state before sending.
- New texts in 6 locales.

*Built on `feat/queue-interrupt-send-impl`. The toggle is available on providers that support
in-place interruption during a real working turn.*

### F29. Message hover time and Markdown toggle *(fork)* — approved 2026-12-15

The message hover control is a wrench that opens another row of actions. It sits
near the column edge, where the width adjuster can intercept the pointer.

- Hovering over a user or agent text message shows its local send time (hours and
  minutes) and a single **Show Markdown** icon button. No wrench or submenu. Use the
  timestamp of that individual message. If there is no real timestamp, omit the time.
- Hovering or focusing the time shows the full local date and time down to the
  second. On touch devices the controls are available without hovering and a tap
  on the time shows the same detail. Keep the controls keyboard-accessible.
- **Show Markdown** switches the message to its raw Markdown. The same button
  switches back to the rendered message. Keep existing Copy actions on bodies that already support them.
  Do not add speech or summary actions to these controls. This applies to text messages in the session transcript.
- Place the controls to the right of the centered chat column, aligned with the
  message's first line. Reserve space on both sides at maximum width so the chat
  remains centered and the controls remain visible. On narrow panels, keep the
  controls within the available panel. Align them to the left of their column,
  with no background rectangle. They use no transcript height.
- Apply the same right-column overlay independently to each visible entry
  inside an expanded Thinking group. Show that entry’s own time where
  supplied, and the usual actions applicable to that content, including
  Show Markdown for Markdown bodies. Vertically align the desktop overlay
  with the entry’s first visible summary line, using the same offset as
  the first line of a user or agent message. Keep this anchor when the
  entry’s body opens. Preserve the inline touch controls, individual disclosure
  states and lazy rendering. Avoid duplicate overlays. Verify tool,
  thinking and subagent rows, hover, focus and narrow touch layouts.
- Hide persistent times beneath messages in the app transcript. The overlay
  is the only place that shows a message's send time. The existing display
  setting still controls day separators and timeline event times. No new setting.

### F30. Outline the active provider in the sidebar quota panel *(fork, extends F14)* — approved 2026-12-15

- In the quota panel at the bottom left, draw a thin outline around the block for
  the provider of the chat currently open, including all quota periods it displays.
  Use the chat's actual provider (Claude or Codex), and update the outline when
  switching chats.
- Extend the outline horizontally beyond the block's content. Draw a separator
  only between adjacent inactive provider blocks, never through an outline.
- When no chat is open, or the current provider has no quota row, show no outline.
- Keep the outline visible in light and dark. It must not move the rows, change
  the pace colors, or interfere with opening the quota details.
- Settings: no new settings.

### F31. Simplify the chat composer footer *(fork)* — approved 2026-12-15

- Remove the `/`, `$`, and `@` buttons, the snippets controls, and the
  Clear/Reset control and its dropdown from below the chat.
- Keep typing triggers for commands and file paths, the message history
  button, draft Cancel, attachment access, settings and Send.
- Settings: no new settings.

### F32. Ask the browser user to refresh after a host update *(fork)* — approved 2026-12-15

- When the browser connects or reconnects to a host running a different build
  from the one its page loaded, show a refresh prompt. This includes fork builds
  with the same package version.
- **Refresh** reloads the page. **Later** dismisses the prompt for that page.
  Never reload on a timer.
- Preserve update detection on package version changes when build IDs are
  unavailable. A matching build shows no prompt.
- Settings: no new settings.

### F33. Context usage after Codex compaction — implemented 2026-12-15

- Show the context size Codex reports in its post-compaction token snapshot
  immediately, even when the cumulative billing total has not changed.
- Preserve cost deduplication and replace the snapshot with the next measured usage.

### F34. Task difficulty slider — implemented 2026-12-15

- Offer ten positions across the full difficulty range in both model pickers.
- Start at the position just above the midpoint, with the displayed position and
  scoring value in agreement.

### F35. Notification layout — requested 2026-12-15

- Align notifications with the top and full width of the centered messages and
  input column in the active chat panel.
  Outside a chat, keep the existing application-wide placement.
- Add a Dismiss button alongside the existing close control on dismissible notifications.
  Put it at the end of the notification's action row, or on a right-aligned row
  when the notification has no other actions.
- Timed notifications show the remaining seconds on Dismiss. Hovering a notification
  cancels its automatic dismissal and removes the countdown. Dismiss retains the
  width of its initial countdown label as seconds tick down and after hover.
  Use the existing colored notification bar to show remaining time,
  shrinking from full to empty on the same deadline as automatic dismissal.
  Leave a static accent when untimed or cancelled. Preserve touch behavior,
  manual dismissal and reduced-motion support. Verify timed and untimed
  notifications on desktop and mobile.

### F36. Session rows and message controls — requested 2026-12-15

- Remove the separate process information row and the message count and clock icon
  from session rows. Put process, pending and unread indicators ahead of the latest
  message, preserving their states and tooltips. Keep the time and cost values.
- Add a copy icon to the message hover controls, using the existing Markdown copy action.
- Display reports carrying TwiCC's “your spawned session” sender header with
  assistant alignment, typography and background when shown inside F40. Preserve attribution, Markdown
  and attachments. Apply to existing and incoming reports for both providers.
  Keep their original provider role and conversation boundaries. Ordinary user
  messages and quoted sender headers keep their usual presentation.
  Display the sender label as “Message from this agent’s spawned session” and
  preserve the original header in the transcript and copied Markdown.
- Apply the two-minute background fade across the entire message stream,
  including user and assistant messages, commentary, thinking, tools and results,
  group headings, notices, separators, attachments and the gaps between rows.
  Keep at least the middle 80% of each message at its own solid age tint. Confine
  the vertical blend to the first and last 10%, capped at 16 CSS pixels
  per edge. Meet at the same boundary color for a smooth transition to
  the next. Use each entry's timestamp and carry neighboring colors through
  untimed elements. Preserve text contrast, selection and interactive controls.
  Scrolling or reopening a disclosure uses the current age. Check both themes,
  mixed row types, scrolling, expansion and expiry. Verified in Chromium
  with desktop and touch layouts in both themes. The edge transition
  measured 8px on an 80px row and 16px on a 240px row.

### F37. Agent reply notification preview — requested 2026-12-15

- In the in-app notification for an agent finishing its turn, show the latest
  assistant reply preview from the session. Update it when session data arrives.
  Omit the preview while the latest message is commentary (F40).
- Use only the chat name as the session notification title in every language.
  Keep the existing unnamed-chat fallback and omit separate project and
  session lines in the body. Verify the preview and actions remain unchanged.

### F38. Sidebar order by latest message — requested 2026-12-16

- Sort and group sidebar chats by the time of their latest sent or received
  message, including chats with running agents. Pinned and cross-filter groups
  retain their explicit placement, with message-time order within each group.
- Tree roots use the most recent message in their subtree. Chats without a
  message timestamp use creation time. Recompute existing data from stored items.
- Page the session list by the same time, including all chats tied at a page
  boundary, and update the order when a new message is ingested.

### F39. Hide chat title statistics *(fork)* — approved 2026-12-16

- Add a setting to hide the message count, elapsed time and credit panel in the
  chat title. The title and other header controls remain available.
- Default: shown, preserving existing behaviour. The setting persists on each device across sessions. In the fork, the count and time have already been removed; the remaining cost and debug figures are hidden by this setting.
- Verify that switching the setting hides and restores the complete panel, including
  at narrow widths, and that the choice persists after reloading.

### F40. Thinking section and inline commentary *(fork)* — revised 2026-12-21

The **Thinking section** is the expandable transcript group identified by
its tool and subagent message counts. It is distinct from the live activity
indicator and from a provider's individual thinking summary.

1. Start the section closed. In views that show groups, opening a section
   shows the ordered entries. Each tool or subagent message starts collapsed
   behind its own control. The outer control only reveals or hides the list.
2. Include the sender or recipient when available in each subagent summary.
   Reveal the full Markdown, attachments and copy controls only on individual
   expansion. A coordinator message has the same behavior. Leave tool-based
   sends in their existing tool disclosure and count them once.
3. Each entry has independent state. Opening one leaves siblings unchanged.
   Closing and reopening the section in the same view preserves individually
   opened entries. New arrivals start closed even in an open section. Keep
   ordinary commentary, final replies and user-directed questions outside.
4. No new setting. Verify mixed and agent-only groups, incoming and outgoing
   messages, keyboard and touch, live updates and reload on both providers.
   Capture desktop and mobile comparisons and related display settings.
   Verified both providers and all four modes in isolated Chromium,
   including independent disclosure, reopening, live arrivals, keyboard,
   touch, attachments and Markdown copying. Reload resets the choices.

- **Quiet commentary (2026-12-21).** Keep progress updates visible in the
  transcript and latest-message line. Identified commentary must not advance
  chat unread time, supply a finished-reply preview, or create a toast,
  notification-panel entry, sound, browser or external alert. Preserve real
  turn completion, final replies, questions, approvals and separate opt-ins.
  Preserve existing notification preferences. No new switch or replay.
  Verified both providers in live ingestion and recompute fixtures and in
  isolated desktop and touch Chromium. Checked retained alerts, questions,
  approvals, final replies, reload and resync with simulated sound and browser alerts.
- Show Claude and Codex commentary as regular assistant messages in transcript
  order in all modes. Use slightly dimmer and smaller text than final replies
  in both themes, including live streams, saved transcripts and shared chats.
  Keep normal-sized commentary text readable at 4.5:1 contrast or better.
  Preserve Markdown, links, code, copy and age tint. Keep final replies and
  F48 messages at normal size and contrast. Never collapse or count commentary
  with tools.
- Collapse subagent reports and replies to subagents in the same group as
  tools, in order. Preserve sender, recipient and message body on
  expansion when provided by the source. Label standalone entries “1 subagent
  message” or “2 subagent messages”. Count a send represented by a tool once. Keep
  genuine user messages, quoted examples and F48 messages outside the group.
  Verify incoming and outgoing exchanges live and after reload, including a
  group consisting only of subagent messages. Where provider records lack
  sender metadata, the exact TwiCC parent or child header at the start of
  the message identifies an exchange. A literal copy of that entire header
  at the beginning of a human message may therefore be grouped too.
  Quoted, fenced and embedded examples stay outside the group.
  Verified with simulated Claude and Codex events in Chromium on 2026-12-20,
  including mixed and agent-only counts, copy, attachments, expansion,
  reload, outgoing tools and visible F48 pins.
- Commentary separates adjacent groups of tools and subagent messages. Keep
  existing tool-only visibility and Show Details in Conversation, and
  inline tool details in Normal and Debug. Stream commentary in place.
  Keep provider thinking summaries collapsed. Show a
  thinking row as soon as summary text is available and update its body while
  open. Use the provider's available stream and stored transcript for both.
- No new setting. Reuse the existing stream, transcript and virtual list. A
  collapsed body must not mount its Markdown renderer. Each update should
  touch only the changing output row, with no extra polling, transcript copy,
  or retained second copy of the completed stream.
- Verify both providers in a turn with at least two tool calls. Check mixed
  and single-kind counts, expansion and live updates, interleaving through completion and
  reload without duplicates, and previously stored output is accessible.
  With timeline notices present, verify that delimiters open and close independently
  and that saving commentary preserves adjacent open groups.
  Exercise collapsed bodies in a long session and verify that appending to the
  live row does not re-render historical Markdown.
- The existing metadata response carries one compact field with flags and
  Claude block counts. Migration 0200 widens the Django field in state only.
  Until background processing fills in the counts, older unloaded Claude
  rows count once per flagged type. Loaded rows use the actual blocks. The existing
  background compute fills it for stored conversations after upgrade. This keeps
  off-screen message bodies lazy and leaves streaming deltas on the row-local path.
- Verified with both providers' replayed streams in Chromium, metadata-only
  projection tests for every transcript mode, and live-ingestion/backfill
  integration tests. The browser fixture checks that settled updates appear once,
  the previous Markdown body stays mounted, and collapsed bodies are unmounted.

### F41. Agent explanations on permission requests *(fork)* — approved 2026-12-16

Permission prompts should explain the effect of the requested action in plain language
so Daniel can decide whether to approve it.

1. For both Claude and Codex, show the active agent's explanation above the action
   details in the permission prompt. Use at most two sentences for plain previews. For a shell command,
   explain what it does and mention any material side effect apparent to the agent.
2. Have the active agent supply the explanation when it requests the action. Use the
   provider's description or justification field when it carries agent-written text.
   Document which approval types can carry that text. If a provider supplies no
   agent-written explanation for a specific request, display the fallback summary
   below with the existing action details. Keep the exact command, patch, or permission
   visible and keep the approval controls available.
3. Enable by default with no new setting. Use data already sent with the request
   and avoid extra model calls.
4. Claude tools use the supplied `description` outside editing. Codex command, file-change and
   additional-permission prompts use the request's `reason` when supplied.
   Other approval types retain their existing details. Codex patches remain
   available in the corresponding chat item. New sessions get the instruction
   through the existing startup prompt. Older sessions can display explanations
   already included in their requests.

Verify with a real shell approval from each provider, including a command with a
visible side effect. Check the explanation, exact command, and approval controls.
Exercise the same presentation with non-shell approvals, with an overlong explanation,
and with a request that carries no agent-written explanation.

Claude's real Bash approval was checked 2026-12-16. Daniel saw the explanation,
command and controls, approved it, and the command printed the expected text.
The description was specified in the test prompt. A real Codex approval and
agent-generated explanation remain to be checked.

#### F41 revision — description on every tool approval (approved 2026-12-20)

The fallback applies to items 2 and 4 above.

1. Show a short description above the action details on every Claude and
   Codex tool approval. Prefer the agent's description when available.
2. Otherwise describe the action and target using reliable request fields,
   such as a file to edit or a host to contact. For a single literal `rm`
   command, including one inside a simple `bash -lc` wrapper, name the
   deletion target and explain recursive deletion and suppressed prompts
   when requested. Keep the exact path visible. Never execute or expand
   command text to infer its meaning. For opaque commands or
   unknown tools, identify the inner action or tool and state what cannot be
   determined. Never infer safety or invent a purpose.
   For shell approvals without a supplied reason, look through common shell
   wrappers. Describe recognizable commands in plain language with relevant
   targets. Cover multi-step commands, pipelines and output redirection.
   For partial understanding, identify the visible operations and explicitly
   flag unclassified steps. Avoid presenting a shell name alone when the
   command body is available. Keep arbitrary scripts and dynamic expressions
   inert. Do not copy credentials or opaque argument blobs into summaries.
3. Preserve the exact request details, editing and approval controls. Keep
   the two-sentence limit for plain previews, no new setting and no additional model
   calls. Show the request immediately.

Verify both providers with and without supplied text, including blank
descriptions, file changes, compound shell commands and unknown tools.
Check that editing a command cannot leave a stale explanation visible.
Verify wrapped `rm -rf --`, quoted paths with spaces, and a plain file
removal. Compound commands, substitutions, globs and unsupported flags
must not get a misleading single-target summary. Verify wrapped directory
listings and file searches, pipes, redirects, mixed and opaque commands, and
supplied reasons in both providers on desktop and mobile.

Verified 2026-12-20 with simulated Claude and Codex prompts in Chromium.
The 58 desktop and mobile command cases, 25 removal checks and 16 prior
approval cases passed. Mobile captures used the maximized form. Generated
summaries preserve complete paths even with periods and repeated spaces.

Verified 2026-12-20 in 16 desktop Chromium cases using simulated provider
requests, including Claude edits and Codex structured reads, mixed commands,
file changes, network, MCP and review prompts. Live Codex generation and
execution remain unverified.

Investigated agent descriptions on Codex 0.177.3 with an isolated scripted
model. In an ordinary command approval the reason was absent by default.
Supplying both explicit default sandbox permissions and a justification
passed the reason through direct and nested execution. A justification
alone was rejected. The advertised tool guidance discourages supplying it
on ordinary calls. No change to approval policy or startup instructions.

#### F41 revision — request explanations in existing chats (approved 2026-12-24)

Ask Codex 0.177.3 to provide a concise justification for ordinary direct and
nested `exec_command` calls using explicit `sandbox_permissions: use_default`;
retain escalation only when independently needed. Revalidate this behavior on
runtime upgrades. New chats receive the instruction at startup; existing chats
receive a versioned developer instruction at a safe boundary without interrupting
work, before the next TwiCC-started turn. Delivery is best effort and retries
or subsequent resumes may duplicate the instruction. Provider-owned goal
continuations and compaction can run without that boundary, so they are not
guaranteed to receive the instruction. Do not
change permissions or require an extra model call. Retain the existing fallback.

Claude receives corresponding guidance for native Bash descriptions, including
existing chats. A native Bash description is tool-supplied text, not proof of
intent; arbitrary tool or MCP description arguments remain exact input, not an
explanation. Identify generated summaries and provider/tool text truthfully;
discard supplied descriptions while editing. Preserve all action details and
approval controls. Verify isolated provider runtimes, retries, concurrent sends,
resume and permission modes; real-model adherence remains a separate check.

#### F41 revision — Markdown in permission requests (requested 2026-12-31)

1. Format supplied Claude and Codex tool explanations with Markdown, including
   emphasis, inline and fenced code, lists and line breaks. Preserve complete
   formatted explanations when the two-sentence preview would break them.
   Render MCP messages, tool descriptions and automatic review rationales in full.
2. Keep generated summaries, exact action data and edited inputs literal.
   Disable raw HTML, active links, image loading and embedded content.
   Keep source labels and approval controls. Bound long explanations and scroll action details separately from the approval buttons. No new setting.
3. Verify both providers on desktop and touch, including long text,
   inert markup, generated fallback and unchanged approval payloads.

Verified with isolated Claude and Codex Chromium fixtures at desktop and
360px touch widths. Checked formatted content, inert markup, scrolling,
exact commands, edited input and simulated approval responses.

### F42. Live agent and tool activity in the chat indicator *(fork)* — approved and implemented 2026-12-16

1. While the agent is working, the existing chat indicator shows three live counts,
   for example “1 agent · 3 subagents · 4 tools”. Separate the active main agent
   (zero or one) from all running direct children in the indicator and popover.
   Show all three counts, including zero, with localized plurals. Scope the
   counts to this chat agent and its direct children. Count the active chat
   agent, its running direct native subagents and its running directly
   spawned TwiCC agents once each. Exclude grandchildren and unrelated chats.
   Idle agents and agents waiting for user input are excluded. Count tool calls
   still in progress that belong to this agent or one of those direct
   children, including identifiable background commands still running.
   An agent-launch call represented in the agent count is counted there once.
2. The indicator opens a compact popover by click, tap, or keyboard. It updates
   while open and closes with Escape or an outside click. Fit the popover to the
   viewport and scroll its content when there are many entries.
3. Show one row per running agent with its name or role when available, model
   and reasoning effort. Reveal the opening lines of its latest visible assistant
   message only while the cursor hovers over that agent's row. Keep other agents'
   previews hidden and avoid layout jumps. Use the settings for that agent's running turn. Label missing
   metadata as unavailable and leave missing previews empty.
4. Show one row per running tool with its tool name and the opening lines of the
   command or a concise input summary for non-command tools. Include the opening
   lines of response text when the provider has published it. Keep the latest
   completed tool for the current turn in the popover so a response that arrives
   at completion can be read. Identify that row as completed and exclude it from
   the running count. Render previews as plain text and truncate long values.
5. Enabled by default with no new setting. Use provider live events and existing
   stored metadata where available. Keep the counts current without polling or
   scanning the transcript. Support Claude and Codex. If the provider reports an
   active count in scope without per-entry details, preserve the count and
   indicate that some details are unavailable. Directly spawned hidden TwiCC
   sessions contribute counts for their own agent and tools only,
   consistent with their exclusion from the visible session feed. Keep approval
   prompts available in the chat.

6. When the main agent is available for input and children are still working,
   show “Subagent is thinking…” or “Subagents are thinking…” in place of the
   provider's thinking label. Include direct native and spawned agents. Keep the
   counts and popover available. Restore the provider label when the main agent
   resumes. Pending prompts and tool-only work retain their own status.

Verify in an isolated browser session with both providers, including an agent
working alone, concurrent child agents and tools, a background command,
streaming and completion-only tool output, missing metadata, and cleanup at turn
end. Check chat switching, keyboard opening and Escape, and phone width. Verify
that grandchildren and unrelated chats affect none of the counts or popover rows.
Open a directly spawned chat and verify that its own direct children and tools
become visible there.

Provider limits observed in the implementation: a resumed agent can have an
empty preview until its first new text. Claude can omit native effort, a
child's waiting state or background output. A child without a reported waiting
state can still count as active. Codex code-mode calls show the opening of
the script supplied to the tool. Previews use new events and incremental
transcript records. They never tail shell logs or reload previous turns.

### F43. Collapsible chat list sections *(fork)* — approved and implemented 2026-12-16

1. Each existing sidebar chat section heading, including pinned, cross-filter,
   selected and date groups, toggles the rows under it by click, tap, Enter or
   Space. A disclosure arrow and accessible expanded state indicate its state.
   Keep the heading visible when collapsed. Other sections toggle independently.
2. Start expanded and remember choices on this device by section, across reloads.
   During search, temporarily show matching chats and restore the previous
   section choices when search clears. Collapsing a section keeps the current
   chat open and preserves nested agent tree expansion choices.
3. Retain message ordering, section membership updates and access to older pages.
   Keyboard navigation and bulk selection skip hidden rows. When the last
   loaded section is folded, “Load more sessions” fetches one page per click.
   An expanded last section keeps automatic loading. No new settings panel control.

Verify by folding and reopening multiple groups, reloading, searching, moving a
chat between groups, and loading older chats with groups folded. Exercise touch,
keyboard navigation and nested agents.

### F44. Compare pace by project and chat — dropped 2026-12-16

Daniel declined a cost-share estimate of per-chat quota usage.

### F45. Chat-list credits and current quota usage — dropped 2026-12-16

Daniel declined estimated per-chat credit and quota usage.

### F46. Per-chat token use and generation speed — implemented 2026-12-16

- Show each chat's own cumulative provider-reported token usage alongside price,
  counting cached input once and output once. Codex's separately reported
  reasoning tokens are a subset of output; Claude does not report a separate
  thinking total. Identify unavailable data rather than presenting it as zero.
- Show a recent measured output-token rate only when provider usage can be
  paired with a measured generation interval. Label it as output throughput,
  including network and delivery latency, not model compute speed. Never use
  session or turn lifetime, tool wait time, or reasoning-summary text to infer
  speed. Codex rate is unavailable where reliable call boundaries are absent.
  For Claude, measure from the streamed message start to stop and pair the
  provider's output count with that interval; require at least 20 output tokens
  and one second. For Codex, pair a completed assistant message's native
  content_token_count with its own started_at_ms and completed_at_ms, using
  the same thresholds. Measure message content only, excluding tool calls,
  reasoning and other items. Use the completion time for the sample date.
  Missing or invalid telemetry leaves the previous sample alone. Prevent
  delayed updates from replacing newer readings. Preserve deliberate resets
  on history replacement. Show the latest valid sample's time and what the
  provider measured in the tooltip. No polling or per-token writes.
- Compute totals incrementally and backfill stored chats in background; deduplicate
  provider usage, exclude copied Codex fork history, and handle restarts. Keep list rendering independent of transcript
  size and retain no unbounded stream history. No new setting.
- Verify both providers' duplicate and cached usage, historical recompute and
  restart behavior, unavailable rates and measured interval pairing, plus list
  display and localization. Check live updates, late frames and reload.

#### Message token hover — approved 2026-12-23

- On assistant message hover show available provider-reported usage and the
  cumulative usage reported since the last visible user message. This running
  total counts provider reports in transcript order, includes repeated context
  across model calls and is labelled partial; it is not a claim of causal
  attribution when a later user message overlaps an earlier call. Missing
  usage is unavailable, never zero or inferred from text. A later report
  updates the latest assistant row in the same user-message window, without
  assigning that report to the message's own count; a new user row closes the
  prior window.
- Claude's count is API-call usage keyed by the provider message ID. Multiple
  displayed blocks can share that call; show it on the first eligible visible
  text row, including when a thinking or tool block came first, and label it
  as call usage. Count fresh
  input, cache reads, cache writes and output once, including neither duplicate
  blocks nor a fabricated separate thinking count. Codex's optional native
  completed-message content count is output only (including a sampled footer),
  not the model-call input or reasoning. Show it as provider-reported message
  output. Do not attach a separate Codex token-count event to a message by
  proximity. Count each valid call report once in the running total.
- Show the existing totals and break each scope into separate rows for new
  input, cached input, output and reasoning. For Claude, new input is fresh
  input plus cache creation, using the 5-minute and 1-hour write counts or
  the flat creation count once. Cached input is cache reads, and separately
  metered reasoning is unavailable. For Codex call reports, new input is
  input minus cached input, and reasoning is the valid reported subset of
  output. Label reasoning as included in output and never add it to output
  or the total. Show zero only when reported or established from complete
  provider counters. Use “Unavailable” for an unknown category in either
  scope. A cumulative component is unavailable when any counted report lacks
  it. Codex message output has no associated input or reasoning categories.
  Preserve the separate message and partial running scopes on desktop hover,
  keyboard focus and touch.
- Use the existing visible user-message classification for boundaries. Exclude
  internal messages, tool-result wrappers and copied Codex fork history; the
  latter still advances the deduplication baseline. Subagent usage belongs to
  its own transcript, not automatically to the parent. Persist sparse facts and
  a bounded incremental cursor, backfill existing histories through background
  computation, and preserve correctness across replay, truncation and restart.
  No per-hover transcript scan, per-token writes or new setting. Token hover
  metadata is private to the owner and is omitted from shared-session REST and
  WebSocket payloads. Existing provider-native raw usage already present in
  shared transcript content is unchanged; this does not redact that content.
- Verify deduplication and caches, category breakdowns and reasoning as a
  subset of output, split Claude messages, missing and zero counts, Codex
  content counts, prompt boundaries, late reports, fork history,
  resume, historical recompute and live metadata. Exercise owner and share
  paths and accessible hover/focus/touch behavior on desktop and mobile.

### Browser companion connection status

- The plug reflects the currently loaded Browser document. After navigation
  from an instrumented page to a page without the companion, it enters the
  checking state and then shows the setup hint where applicable, even if the
  departing document's signal was missed. Navigating back to an instrumented
  page reconnects. Check both address-bar navigation and links inside the page.

### F47. Editable Markdown composer — approved and implemented 2026-12-16

The Raw and Formatted composer modes, toolbar, source preservation and
verification are specified in [Markdown editing in the chat composer](2026-12-16-composer-markdown-design.md).
Place the mode switch and formatting bar below the editor alongside the
other composer controls. As the composer narrows, fold all editing controls
into the existing overflow menu with one checked Raw item for source mode.
Restore the wide layout when space returns without changing the draft or mode.
Raw uses the app's monospace code font. Formatted retains its styled typography.
Both modes continue lists and exit or outdent empty items with Enter when it
inserts a newline. When Enter sends, Shift+Enter handles list continuation.

### F48. Pin asynchronous Codex questions and updates *(fork)* — implemented 2026-12-20

Codex can send a question or update during a turn. TwiCC can hide the only
visible copy inside a collapsed tool group, leaving the user unaware of it.

1. Show each user-directed asynchronous message immediately as a normal
   assistant bubble in transcript order, outside F40 groups in every display
   mode. Keep it visible as work continues and after reopening the chat.
2. Use the Codex `AgentMessage` with `delivery: "async"` when present. If only
   the corresponding `send_message_to_user_async` call is available, show its
   message text. Match by call ID so live events and saved records produce
   one bubble even when the same text is sent again under a different ID.
3. Pin only new, unanswered user-directed asynchronous questions and updates
   regardless of punctuation. Messages predating the first F48 installation
   remain in the transcript only, including after backfill or a fresh browser
   visit. Ordinary commentary remains visible under F40 without a pin. Place the pins below
   the activity indicator, directly above the input at its width, using the
   F11 permission layout. Reserve space so the panel
   stays visible as messages arrive or the user scrolls. Preserve F23 bottom
   following and the reading position. Keep multiple pins accessible
   in a bounded, scrollable panel. A blocking request takes priority without
   clearing pins. Restore this chat's pins on return or reload.
4. Offer Reply and Dismiss for each pin. Reply targets the message in the
   composer. Clear that pin only after successful submission or explicit
   dismissal, or when the agent explicitly resolves that question after
   recognizing a normal chat answer. Dismiss sends nothing. Unrelated messages, failed sends and
   turn completion leave pins intact. Keep the original transcript bubble.
5. Keep the composer available for a normal reply with the existing send
   controls. The agent can continue independent work. Receiving this message
   neither ends the turn nor creates a pending approval. A delivery receipt
   or silence never grants permission. Existing blocking requests and
   structured question widgets retain their behavior.
   Render question body Markdown in the pinned panel and interactive
   question forms for both providers. Support emphasis, lists, code and
   tables using the existing safe renderer. Keep controls reachable on
   narrow screens, preserve exact source in replies and leave answer
   values and option identities unchanged.
6. Approved 2026-12-20. Give the running agent a way to list unresolved
   asynchronous messages in its own chat and explicitly resolve an exact call
   ID after a clear ordinary user answer. Ambiguous replies leave pins open.
   Persist resolution across restart, recompute and browsers and update the
   open chat immediately. Preserve all transcript entries and other pins.
   This action never sends an answer, approves a tool or changes the turn.
   Verify same-text distinct IDs, wrong chat, repeat calls, reload, and
   desktop and mobile comparisons. Preserve local Dismiss semantics.

The session-only MCP tools are `list_open_async_messages` and
`resolve_async_message(call_id)`. Their scope comes from the connected
session. The agent decides whether an ordinary answer clearly identifies
one of the open messages. There is no automatic matching by question
number or by the next user message. An agent that misses an answer can
leave a pin open. Explicit resolutions are stored separately from
transcript rows. A reconnect refreshes loaded open pins even if the
transcript length stayed the same.

Verified with isolated MCP requests and desktop and mobile Chromium
fixtures on 2026-12-20. Resolving one of two identical messages left the
other open. Stale responses, repeated events, reconnect in a second
browser, reload and recompute preserved the resolution.

No new settings. Reply quotes the selected
message and includes its call ID with the outgoing text. A successful
targeted reply resolves the matching pin for that chat across browsers.
Dismissal stays local to the current browser and origin. Ordinary final
answers do not generate pins.

Revision requested 2026-12-20. Verify an upgrade with old questions, a new
unanswered question received while the chat is closed, a targeted answer
in a second browser and a fresh history recompute. Only the new unanswered
message should appear as a pin until answered. Preserve all transcript text.

Verified 2026-12-20 with backend tests and separate desktop and narrow
Chromium simulations. The earliest valid source row determines eligibility
using its original timestamp and migration 0202's application time. Missing
timestamps stay transcript-only. Later delivery text can still replace the
displayed body. Targeted replies survive reload in a fresh browser.

Verify with a question between two tool calls and a later final reply. Check
that the question appears once with details collapsed, remains readable
while work continues, and survives reload. Exercise a reply during the turn,
a call-only transcript, repeated identical questions with distinct IDs, and
a real blocking request that still waits for an explicit decision. Check
that a question without a question mark and an informational update both
stay pinned while ordinary commentary stays visible without a pin. Check dismissal, failed
and unrelated sends, chat switching, and scroll position on desktop and
narrow screens.

Verified 2026-12-20 in isolated Chromium with simulated provider events.
All four display modes passed. Desktop and 360×500 checks covered reply
acknowledgement, rejection and retry, independent pin scrolling, blocking
requests, structured widgets and transcript scroll position. A metadata-only
reload restored the preferred text in order. Debug mode also logged tooltip
errors reproduced on the previous build.

### F50. Mark settings that can increase context usage *(fork)* — implemented 2026-12-20

- In the chat model and effort panel mark changes that may require the agent
  to reread existing context, increasing quota use. Use a compact visible
  indicator before selection and explain it on hover, keyboard focus and tap.
- Cover model changes for both providers, plus Claude effort, thinking and
  Chrome tool and Fast mode changes where applicable. Identify the higher usage of Fast
  mode using existing provider-specific wording. Preserve restart warnings.
  Do not claim conversation loss, certain cache invalidation or a fixed
  charge. A larger window alone is not an immediate charge.
- No new setting. Preserve defaults and Apply, Send and Discard. Check the
  simple and matrix pickers, settings locks, drafts and both providers on
  desktop and touch. Verified both layouts with simulated provider data
  in Chromium, including keyboard focus, touch, locks and startup states.

#### F50 revision — estimate token impact at Apply or Send (Q38, approved 2026-12-31)

1. Compare staged and applied settings in an existing chat. When a change
   may affect consumption, automatically show one nonblocking warning above
   the active Apply settings or Send button after the picker closes. Keep
   a visible warning marker for hover, focus and tap. Preserve shortcuts,
   send modes and drafts. Clear on revert, discard or successful submission.
2. For the reread risks above, estimate a full reread from the latest measured
   context, rounded for readability. Name the changed settings. Explain that
   cache reuse is unknown and that this is possible input on the next model
   request. Never present it as guaranteed additional usage, a quota charge
   or the cost of pressing Apply. Combine risks without adding the same
   context twice. If unavailable, explain the risk without a number.
3. Explain effort or speed changes that affect reasoning or usage rates
   separately without inventing output counts or multipliers. No warning
   for a larger window alone, unchanged values or unrelated settings.
4. Estimate the share of each full five-hour and weekly allowance for that
   full uncached reread. Use the target input price and the provider’s observed
   quota utilization relative to local API-equivalent spend in the same period.
   Label the estimate approximate. External usage, caching and model mix can
   change the result. Show unavailable for insufficient or stale data. Never
   use context-window percentage as quota or imply this is a provider quote.
5. No extra provider requests or new preference. Verify Claude and Codex
   on desktop and touch, keyboard sending, late context updates, pending
   changes, missing measurements and dismissal. Capture matched views.

#### F50 revision — compare cache scenarios (Q39, approved 2026-12-31)

For measured context, compare full cache reuse (all cached, zero fresh)
with a full reread (all fresh, zero cached). Show each scenario’s estimated
five-hour and weekly quota share using its corresponding input rate and
the same snapshot. Omit unsupported numerical estimates. These are scenarios
for existing context only. Switching models may prevent reuse. New input,
output, tools and cache writes can add usage. Neither scenario is a bound
on a turn. Preserve Q38 triggers, controls, privacy and send behaviour.

The estimate uses context tokens × input rate per million ÷ 1,000,000
× observed quota percentage ÷ local spend for that window. Use an exact
cached model price when available, otherwise a shipped family rate for
known entries. Treat unsupported Fast prices, a reset window, missing
spend and readings aged 15 minutes or more as unavailable.

Verified both providers with simulated Chromium sessions on desktop and
360px touch. Checked separate quota rows, missing and stale evidence,
live updates, dismissal, reversion and unchanged Apply and keyboard Send
payloads. Pricing and quota tests used local fixtures only.

### F49. Context window selector in the composer *(fork)* — implemented 2026-12-20

The current context size is hard to find or change while composing.

1. Keep the context chooser in the model and effort panel only. The ring
   shows the usage percentage. Hover or focus shows the token count and
   configured window as `48,000 / 200,000`.
   Tap the ring on touch screens. Omit “Measured over” and pace details
   from context UI. Do not invent a usage value for new drafts.
2. For Claude, offer 200K and 1M where supported. Reuse the existing settings
   controls and explain locked choices, including the high-usage safeguard.
   Show pending changes separately and explain when they take effect next turn.
3. Select the model first using the existing model picker. Then show only
   window sizes compatible with that model, updating as the selection changes.
   For a model with a single fixed window, show that size and explain that
   it is fixed. A window choice never changes the model or effort.
4. Share the existing chat settings and Apply/Send behavior. Preserve drafts,
   project defaults and the current turn. No new global setting.

Verify both providers on desktop and narrow touch screens, including a new
draft, forced sizes, staged changes, cancellation and a working chat. Confirm
the model stays unchanged unless explicitly selected.

Verified in isolated Chromium using simulated provider data on desktop and
at 360px with touch emulation. Checked the usage ratio on hover, focus and
tap, localized numbers, keyboard and touch Discard, draft sends, compatible
and forced sizes, loading, active-turn deferral and approval locks.

### F56. Hide the chat navigation toolbar — implemented 2026-12-20

1. Settings › Sessions includes **Show chat navigation toolbar**. Default
   on, remembered on this device. Apply immediately to existing and new chats.
2. Off hides the floating Navigate the conversation toggle and its actions.
   Keep keyboard and command palette navigation, scrolling and the main
   sidebar unchanged. Public share viewers retain their own navigation.
3. Verify default visibility, hiding while expanded, restored visibility,
   chat switching, reload, keyboard navigation and narrow touch layout.
   Capture before and after views of the chat and setting on both sizes.

### F55. Notification panel — implemented 2026-12-20

1. Add a bell and unread count in the left rail. Open a panel on desktop
   and a touch-friendly panel on mobile. Keep the latest 50 in-app
   notifications, newest first, across navigation in this tab until reload.
   Show time, a safe localized summary and a link to the chat when applicable.
   Respect mute and visibility. Exclude tips and OS-only alerts.
2. Mark the displayed batch read when the user enters the panel by pointer,
   focus or tap. Mark one notification when addressed directly, and all
   related entries when visiting its chat. Timed dismissal leaves it unread.
   Keep read items accessible. Never accept requests or change chat read
   state as a side effect of reading a notification.
3. Test keyboard and touch, expiry, new arrivals, hidden chats and routing.
   Capture desktop and mobile comparisons including Notification settings.

### F54. Continue a chat with another provider — approved for follow-up release 2026-12-20

A quota stop or expired subscription may leave a task unfinished. Existing
provider conversations have separate identities and cannot be reassigned.

1. Offer **Continue with Claude** or **Continue with Codex** from the chat
   menu and quota-stop notice when the other provider is available. Open
   a linked, editable draft without contacting either provider. Keep the
   original chat, history, draft and messages intact.
2. Use the same verified working directory and current files. Show the
   target provider, path, link to the source and what text would be sent.
   Prepare the latest request and bounded recent visible conversation
   locally, with role labels, a source line boundary and clear omissions.
   Aim for 12,000 characters of excerpts. No automatic file, attachment,
   tool log, private reasoning or hidden chat transfer. Let users edit or
   remove excerpts. Explain that sending shares the reviewed text with
   the other provider and consumes its quota. No extra summarizer call.
3. Use the target's own settings, trust and approvals. Never transfer
   running processes, queues, permissions or pending tool requests.
   Recheck the source and directory on Send. Block concurrent takeover
   during active work. Confirm pausing a scheduled quota retry before
   dispatch so the original agent cannot resume unexpectedly. Preserve
   recovery options if dispatch fails. Cancel before Send leaves the
   original retry intact.
4. Check both directions with unavailable source credentials, draft
   preservation, missing history, stale paths, quota reset races and
   failed sends. Capture desktop and mobile views. No new setting.

### F53. Fit automatic titles to the chat list *(fork)* — implemented 2026-12-20

Long automatic titles often hide the words needed to identify a chat.

1. Add **Fit titles to chat list** under automatic title generation, off by
   default. Sync the preference as `titleFitToList`. Preserve existing
   controls and custom prompts. Apply the monospace font only to automatic
   titles in the main chat list while title generation and automatic naming
   are enabled. Leave manual titles and the chat heading unchanged.
2. When sending from a visible list, use the space available to the title
   after the icons, indentation and controls. Divide by the measured width
   of a monospace character and round down. Forward only the bounded character
   budget for automatic generation and subsequent automated updates for
   that run. The browser sends `title_max_chars` in the range 16–200.
   The existing 100-character automatic title limit still applies. A
   subsequent browser message updates or clears the measurement. Internal
   deliveries preserve it. Avoid resize traffic or transcript scans.
3. Request a useful title within that many characters, including spaces.
   If fewer than 16 characters fit or no reliable width is available, use
   regular title generation. Keep manual naming and suggestions unchanged.
   Do not truncate model responses, regenerate on resize or make extra
   model calls. Wide characters and model compliance can affect fit.
4. Test enabled, disabled, narrow, hidden and nested rows, custom prompts,
   no-width senders, fallbacks, title stability and manual naming. Capture
   desktop and mobile list and settings comparisons with synthetic results.

Verified on both providers in isolated Chromium with simulated results.
A 267px title lane with 8.4px characters produced a 31-character request.
Draft and nested rows, offscreen and narrow fallbacks, manual titles,
both parent switches, settings-only changes and resize behavior passed.
Provider fixtures verified custom prompts and automatic title updates.

### F52. Desktop input notifications *(fork)* — implemented 2026-12-20

Users want to know when agents interact with a desktop or browser, including
isolated desktops and separate browser profiles.

1. Add **Agent desktop activity** in Settings → Notifications, off by default
   per device. Use the browser's desktop notification permission. Alert even
   when TwiCC is focused. Do not replace ordinary alerts. Explain that a
   connected browser and notification permission are required.
2. Cover identified KWin mouse, keyboard, touch, focus, window manipulation,
   clipboard writes and accessibility actions and Firefox browser interaction
   tools including clicks, filling forms, typing, keys, drags and scrolling.
   Use actual tool events in managed Claude and Codex chats, including nested
   calls when the provider reports them. Include real and isolated sessions.
   Exclude screenshots, read-only queries and ordinary terminal commands.
3. Report successful calls, once per invocation, as they complete. Combine
   rapid activity into one updating notification per chat. Identify the
   chat and action class only. Never show typed text, coordinates, target
   values, clipboard data or results. Respect hidden-session boundaries.
   Do not intercept user input or infer actions from arbitrary scripts.
4. Verify foreground and background, duplicates across tabs, no replay on
   reconnect, blocked permission, failures, privacy, nested tools and both
   providers using fixtures. Capture matched desktop and mobile settings
   and an isolated notification example without driving the user's desktop.

Verified both providers with fixtures. In Chromium, two tabs received
each of nine concurrent pairs of events and raised one simulated alert
per pair. Up to 64 opaque event IDs are shared locally through IndexedDB.
If that storage is unavailable, duplicate suppression is local to each tab.
Browser or operating system restrictions can suppress notifications.

### F51. Manage Git worktrees *(fork)* — implemented 2026-12-20

Archiving a project hides it but leaves its checkout on disk. Users need
to see which copies are still in use and remove finished ones deliberately.

1. Open **Worktrees** directly below **Artifacts** in the leftmost sidebar.
   Start with the current repository when available and allow choosing another
   known repository, including when opened from Home. List the repository's
   linked checkouts on demand, including archived projects and those created
   outside TwiCC. Refresh explicitly. Distinguish inventory errors from an
   empty list. Show branch or detached commit, path, linked chats and known
   activity without exposing hidden chats. Record creation time and creator
   for future TwiCC creations where available. Leave unknown origins unknown.
2. Show which checkouts need review and why. Offer **Remove selected worktrees** for
   clean, unused linked checkouts on named branches. Preview each
   exact path and branch, explain that the directory is removed and the
   branch, commits and chat history remain, and require explicit confirmation.
   Mention that external editors and tools may still be using the directory.
3. Subject to Q37 below, block the main checkout, detached, locked, missing or ambiguous paths,
   changed or untracked files, unconfirmed ignored files, submodules, Git operations in progress,
   active agents, terminals, scheduled work and known service data. Include
   hidden activity in safety checks. Unknown safety status blocks removal.
4. Recheck repository, registration, branch, commit, files and use immediately
   before removal. Prevent new TwiCC work starting there during removal.
   Use ordinary Git removal except for Q37. Never prune, delete branches,
   stop processes or remove recursively as a fallback. Refresh after success,
   failure or timeout. Retain history and flag missing checkouts so resuming
   cannot silently create an empty replacement folder.
5. No automatic cleanup, periodic scans or new setting. Test disposable
   repositories, paths with spaces, active and ignored files, concurrent
   changes, failures and retained branches and chats. Capture inventory,
   blocked and confirmation states on desktop and mobile.

Verified with disposable Git repositories and an isolated database,
including a disconnected requester, active subprocesses, late files,
locks, replacement checkouts, ignored data and retained history. A
persistent marker guards the removed path and nested projects until
verified restoration. Unknown outcomes keep the guard. Configured Git
clean or process filters block inspection. The last check cannot exclude
a subsequent external filesystem change. The desktop and mobile dialogs
were tested in Chromium using simulated repository and chat data.

#### F51 revision. Full Worktrees page and discussion drafts — implemented 2026-12-20

The first dialog was cramped and hid why the entire list could be blocked.
On 2026-12-20 a Git-only snapshot of 29 linked TwiCC checkouts found 15
with only ignored dependency, cache or build paths, nine with ignored dev
data, three with tracked changes and ignored files, one detached and one
with a rebase marker. These are inspection results, not deletion approvals.

1. Replace the inventory dialog with a full Worktrees route directly below
   Artifacts. Keep the selected repository in the URL, support Back and
   refresh, and preserve the main navigation. Use desktop columns and
   mobile cards with wrapping paths. Keep confirmation in a small dialog.
2. Show totals and clickable filters for all, ready to remove, review and
   in use. Search branch and path. Sort by status, branch or last visible
   chat activity. Label unknown dates explicitly. Keep branch, path,
   creator, linked chats, active use and blockers visible. Show archive
   status. Preserve hidden-chat privacy.
3. Expand each entry to review the checks and sample relative paths for
   tracked, untracked and ignored changes. Separate likely generated
   paths from local development data and unknown files. Show the actual
   Git operation marker and distinguish failed inspection or timeouts
   from detected activity. The storage revision below adds an on-demand
   size scan. File contents stay out of the overview.
   Classifications help prioritize review. Keep F51 removal checks intact.
4. Historical draft workflow (removed under Q35). Allow review even if removal is blocked. A missing or replaced checkout
   cannot start a draft. Never create an empty directory, launch an agent
   or send the draft automatically. The 2026-12-26 revision moves the
   draft from the target into the verified main project.
5. No new setting. Verify filters, Back, refresh, stale checks, guarded
   confirmation, draft working directory and cancellation with disposable
   Git repositories. Capture the dialog and page on desktop and mobile.

#### F51 revision. Worktree storage and cleanup — implemented 2026-12-26 (Q34)

The original discussion started an agent in the checkout it was reviewing.
That agent can become the only active user of the checkout. Meanwhile an
ignored database and a reinstallable dependency directory both block ordinary
worktree removal. Show where the space went and offer a narrower action.
This revision supersedes the earlier scan and discussion rules.

1. Keep repository navigation, search, filters, activity, diagnostics and
   archive visibility. Lead with linked checkout count, measured space and
   dependency footprint. Sort largest first. Align size bars to a common
   scale and distinguish dependencies from other files with text and color.
   Show the primary blocker and a checkbox on each row. Expand for exact paths,
   folder sizes, the 20 most recently active visible chats and all checks.
   Each chat links to its own project even if its working directory points
   into another checkout. Use stacked rows on phones.
   Show a Last message time column (stacked on mobile) for the latest visible
   top-level chat message, independent of other activity. When absent use
   Last activity, first visible chat activity then latest
   filesystem modification during storage measurement (excluding Git metadata
   and external targets). Label the fallback. Sort on the displayed value and
   exclude hidden chats. Show a dash only when neither timestamp is available.
   Filter by individual warning type within the chosen status. Count each
   matching worktree once per warning, including secondary blockers. Combine
   with search and Selected only. Reset warning on status or repository change.
2. On first open or explicit Rescan, show inventory first and measure
   progressively off the request thread. Bound concurrent work and time,
   reuse recent results by checkout identity, and stop obsolete scans. Count
   allocated space, exclude shared Git storage, avoid following symlinks or
   crossing mounts, and count nested checkouts and hard links only once.
   Indicate incomplete, stale and unknown measurements. Never count a
   partial scan as zero or promise that measured bytes will be freed.
   Cache successful measurements with their matching preview for 30 seconds.
   Keep completed inventories and measurements in a bounded per-repository
   browser memory cache (eight repositories) until Rescan, eviction, reload,
   a known hidden chat in the snapshot or mutation. Show scan
   time. Reopening a cached repository makes no scan request. Never restore
   selection or a dialog. Require Rescan for expired cleanup previews. Keep
   all server rechecks and invalidate on cleanup or removal including uncertain
   outcomes. Verify reopen, switching, expiry and forced rescan.
   Rescan bypasses both caches. Use up to two scan workers, five
   seconds per checkout and 45 seconds per stream. If Linux mount information
   is unavailable, report unknown and keep dependency cleanup disabled.
3. Remove Review with agent and its draft and confirmation flow from this
   page. Existing sessions stay where they are.
4. **Clear dependencies** opens a folder preview separately from
   **Remove selected worktrees**. Show folder and worktree counts. Start with
   npm and uv dependency folders ignored by Git at exact paths `node_modules`,
   `frontend/node_modules` and `.venv` with matching project and dependency
   metadata. Offer individual selection across idle linked checkouts.
   Nothing selected by default. Every linked row has one worktree checkbox.
   Select all and Deselect all apply to the current filtered rows. Drop selections
   hidden by search, warning or status changes. Let the user choose between
   Remove selected worktrees and Clear dependencies. Preview exact paths,
   sizes and blockers with eligible targets first, confirm only the eligible subset with a count, keep
   branches and chats, recheck every checkout and report per-row outcomes.
   Never clear dependencies implicitly during removal. Expired dependency
   receipts do not prevent selecting worktrees for removal.
   Limit each dependency request to 100 worktrees. Process removals
   sequentially, stop on uncertain outcomes and refresh once at the end.
   Verify filtered selection, partial selection, warning counts and
   confirmation on desktop and touch.
   Preview exact paths, sizes, the need to reinstall
   and loss of any local edits inside these folders. Require confirmation.
   Keep the checkout and unrelated files, including local databases,
   settings, provider data and transcripts. Ignored status alone never
   authorizes cleanup. Keep whole removal subject to all existing
   F51 guards except for the following explicit ignored-file decision.
   **Delete anyway** (Q36, extended by Q37) covers ignored files, tracked edits,
   untracked files, detached HEAD retained by a local branch, and a lone
   REBASE_HEAD with evidence of a completed rebase. Show each risk and sample changed paths.
   Wrap long names and detached IDs within the checkout column on narrow screens.
   Keep detached commits without a surviving local
   branch, unresolved conflicts, active operations and all other blockers
   protected. Revalidate the decision and checkout before deletion.
   Use a single Git --force only for confirmed tracked or untracked changes.
   Verify on disposable repositories and matched desktop and mobile views. Keep ordinary removal unchanged. In the removal preview
   show affected checkouts and ignored path samples, flag incomplete lists,
   warn of permanent loss including local configuration and databases.
   Require separate affirmative opt-in, initially off on every preview,
   and a counted final Delete anyway confirmation. Recheck the checkout,
   ignored path list and all other guards per item. Never bypass other checks.
   Test mixed batches, cancellation, stale paths, active work and retained
   branches on disposable checkouts. No new setting.
5. For each cleanup, verify the registration, checkout, folder identities
   and preview again under the existing exclusion mechanism. A preview
   expires after five minutes and must be refreshed after server restart.
   Disable dependency cleanup after 4½ minutes from scan start to allow for server
   measurements cached for up to 30 seconds.
   Refuse busy, protected, uncertain or changed targets, tracked descendants, nested
   repositories, mounts, linked roots and known local data inside. Never
   follow a link, accept an arbitrary path, stop a process or retry silently.
   Warn about external use. Report results per folder, including partial
   failures, and remeasure. No automatic cleanup or new settings.

Verify with disposable repositories and isolated sessions. Cover
selection, genuine use including hidden activity,
archived and missing targets, stale previews, concurrent starts, mixed
dependency and local data, link swaps, incomplete scans, cancellation,
partial failure, and surviving source, data, branches and chats. Compare
matched desktop and 360px touch captures of inventory, details, selection,
confirmation and results. Measure page responsiveness on a large fixture.

Q36 verification used disposable checkouts for confirmed removal, retained
branches and chats, hidden activity, tracked edits, untracked files, mounts,
nested registrations, operation markers and late ignored paths beyond the sample.
The receipt covers Git-reported paths, including collapsed directories, without
checking file contents inside them. Chromium desktop and 360px touch tests
with simulated services verified cancellation, mixed selections and stale results.

Q37 desktop and 360px Chromium fixtures verified mixed selection, cancellation,
explicit consent, blocked rows and per-path results. Long detached IDs wrap
without widening the mobile viewport.

Q37 verification used disposable repositories with staged and unstaged
changes, untracked files, retained and unique detached commits, branch loss,
a same-path edit after preview, hidden activity, locks and an actual conflicted
rebase through completion. The exceptional preview checks Git status, the
index and file metadata for reported edits and untracked paths. It cannot
detect all changes within collapsed directories or prevent external writers.

Q35 verification used a disposable eight-checkout batch. Four clean
checkouts were removed, while an ignored file, an untracked file, a lock
and a stale identity each blocked one removal. All branches survived.
Chromium desktop and touch fixtures verified filtered selection, eligible-first
confirmation, separate dependency submission, time fallbacks and batch results.
Separate tests verify hidden work starting after preview, retained history,
and file times from the existing scan without traversing link targets.

Earlier verification covered filtered selection, late measurements, secondary warnings,
message sorting, cached reopening and repository switching, expiry and
Rescan in Chromium on desktop and 360px touch with simulated services.
Reopening a completed scan sent no inventory or storage requests.

Verified on isolated Git repositories, including archived and external
checkouts, grants and refusals under concurrent use, hard links, links to
external files, partial cleanup and disconnects. A disposable checkout
with copies of the application's npm and uv dependencies went from
about 1.1 GiB to about 1 MiB with its test database and lockfiles intact.
The preview uses file metadata and can detect ordinary changes. External
writers can still race the final checks.

Desktop and 360px touch Chromium checks covered both providers with
simulated traffic, including an unsent draft in main and preserved target
archive state. A 540-row development fixture showed the first row in
221–346 ms and applied a search in 495–598 ms. These measurements depend
on the machine and exclude a real filesystem scan.

### F15. Chat column up to the full width *(PR, changes F6 and F10)* — approved 2026-12-15

Daniel, 2026-12-15: "You should be able to widen the chat to the full width of the page.
Resizing will remember the set width and the chat will grow and shrink to fit if needed."

- The 120-character limit is lifted: dragging can widen the column until it **fills the
  chat panel**. The narrow limit stays 40.
- **The set width is remembered, the shown width adapts:** shown = the set width, or the
  panel's width if that is smaller. A smaller window or split pane shrinks the chat
  without changing the set width; when there is room again it grows back to it.
- Dragging to the panel's edge remembers the width the panel has at that moment. On a
  wider window the column is therefore centred at that width, not stretched further.
- **The handles stay reachable at full width:** when the column fills the panel they sit
  just inside its edges (today they disappear, so the column can't be dragged back).
  Dragging starts from the width shown, so the edge follows the mouse at once.
- A drag or key press that changes nothing on screen (already full width) keeps the set
  width. No handles when the panel is narrower than 40 characters.
- Settings slider: 40–600 characters, steps of 5 (600 is about 5,400 px at the default
  font size). The stored setting accepts the same range.
- Unchanged: symmetric dragging, one save on release, Esc, double-click = 80, arrow
  keys, no handles on touch devices.

### F16. Model age and release date in the model selector *(PR)* — approved 2026-12-15

- Under each model name in the selector: its **age** ("12 weeks old") and, below it, its
  **release date** ("Sep 22, 2026"). Mockup: session artifact `model-picker`.
  Narrow screens (phone): age and date show for the selected model only, so labels don't
  collide. The same applies wherever all four don't fit (some languages).
- Same information in the selector's other views: the "older models" list shows
  "Opus 5 · 20 weeks old · Jul 24, 2026"; the score matrix shows the age beside the
  version, and the date in the hover panel.
- Date = the day the model became publicly available (not its training cutoff).
- Age units, so neighbours compare easily: days under 14 days, weeks under 26 weeks, then
  months. Worked out when the selector opens.
- Dates are a new field in TwiCC's built-in model list, next to the retirement date. No
  network lookup. A model without a known date shows neither line; adding a model to the
  list includes adding its date.
- Dates from the Anthropic and OpenAI release notes, looked up 2026-12-15: Fable 5.2
  2026-11-09, 5.1 2026-09-01, 5 2026-06-09; Opus 5.5 2026-09-22, 5 2026-07-24, 4.8
  2026-05-28, 4.7 2026-04-16, 4.6 2026-02-05; Sonnet 5.5 2026-09-28, 5 2026-06-30, 4.6
  2026-02-17; Haiku 5.5 2026-10-07; GPT Astra 6.3 2026-12-11, 6.2 2026-11-17, 6
  2026-09-03; Sol 6.2 2026-11-17, 6.1 2026-09-29, 6 2026-09-22; Terra 6.1 2026-10-26;
  Luna 6 2026-09-22, 5.6 2026-07-09. To recheck against the page text during the build:
  Fable 5 and 5.1, Opus 4.8 and 5, Sonnet 5 (read through a summary only).
- Add Claude Opus 5.6 and Sonnet 5.6, released 2026-12-21, as the newest
  choices for their families. Keep Opus 5.5 and Sonnet 5.5 as explicit versions
  and preserve the existing floating family aliases. Both 5.6 models support
  the 1M context window, five effort levels with a provider default of Medium,
  high-resolution images and always-on adaptive thinking. Keep TwiCC's
  existing context-limit controls.
  Standard Anthropic accounts do not get Fast mode on either new entry.
  Require Claude Code 2.1.354 or later, bundled by the Agent SDK 0.2.201.
  [Release notes](https://www.anthropic.com/claude-opus-5-6-and-sonnet-5-6) and
  [Claude Code model settings](https://code.claude.com/docs/en/model-config).

### F17. Effort as a word, not signal bars *(fork)* — approved 2026-12-15

- The five-bar icon for effort is removed everywhere it appears: model selector, score
  matrix headers, the button next to Send, the project defaults and the command palette.
- The selector, matrix, defaults and palette already have the word next to the icon, so
  they just lose the icon. The button next to Send, which shows only the icon today,
  shows the word instead: "Opus · Medium". When space is short its arrow goes first, then
  the model name is cut.
- The effort slider itself is unchanged.

### F4. Choose how to name new chats *(PR)* — revised 2026-12-20

1. Use the approved F4 review selector in Settings › Title suggestion.
   Choose **Generate title**, **Ask**, or **Use start of message**.
   The last choice uses the beginning of the first message without a prompt.
2. Preserve effective existing choices without a migration or writes on load.
   Keep manual rename available and offer optional suggestions in Ask.
   Keep automatic updates and F53 Fit titles to chat list under Generate,
   retaining those preferences across mode changes. No change to stored
   model, prompt, defaults or provider routing.
3. Verify all three modes, existing preference combinations, suggestion and
   Fit behaviour, keyboard and touch, and desktop/mobile settings captures.

### Not in source (stays local config)

LAN bind on `0.0.0.0:3500` + password (launcher `~/.local/lib/agent-ui/twicc-local.py`
and `~/.twicc/.env`). Untouched.

## Install and upgrade

- Install: build and test a candidate on a short-lived branch, merge it into
  `daniel` and install its wheel. Build with upstream's release build
  (`npm ci && npm run build` in `frontend/`, then wheel) and
  `uv tool install --force <wheel>`; restart the `twicc` user service. Hashed asset
  names change on every build, so the browser cache problem goes away.
- Before installing, a backup of the current uv tool dir (rollback = reinstall 1.99.1
  from PyPI, which brings back the stock UI).
- Upgrade: `git fetch upstream --tags`, integrate the new tag on a short-lived branch,
  resolve conflicts per feature, verify and promote as above.
- `npm ci` in `frontend/`: approved by Daniel 2026-12-15 (done).

## Verification

### Revision 29

- F24 and F27. The upstream compact-height rule at 60 rem put main chat
  details inside a hidden panel. The main header now stays in the normal
  layout at every height. At 955px, the tested long title retained about
  177px with icon actions. The 680px view wrapped and the 1920px view
  restored labels. Checked short and tall desktop and narrow touch layouts
  in isolated Chromium. Project and subagent header behavior is unchanged.

- F56. Desktop and touch browser checks covered the expanded toolbar,
  session switching, reload and restored visibility. Keyboard scrolling,
  command palette navigation and the public share toolbar remained usable.
- F47. A narrow desktop pane and touch browsers retained the draft and
  selection while switching width and editing mode. All 11 formatting
  actions worked in both modes. Checked scrolling to the last action at
  320 × 340 with the keyboard area excluded.

### Revision 28

- F1, F3, F4. In isolated Chromium, the touch Enter hint follows the active
  shortcut and Enter activates the focused Archive button. All eight saved
  title preference combinations map to the expected selection. Changing
  modes preserves manual rename, Fit, updates, prompt and model.
- F20. Tested all four pace choices through actual browser relaunch and
  missing-data recovery in isolated desktop and touch profiles.
- F23. Short and long sends stop at the native bottom without extra space.
  Both providers passed simulated acknowledgement, first reply, manual
  scrolling and switching. The exact inactive-reader clamp has unit
  coverage only in this revision.
- F28, F29. Desktop and touch checks covered the two send actions,
  keyboard shortcuts, interrupt timeout, narrow German labels, and
  individual times and Markdown controls inside expanded Thinking groups.
  The existing touch button accessibility tree exposed action names
  and help, but did not report the selected state.
- F35, F47, F48. Timed bars follow Dismiss, formatting controls sit below
  both editors, and formatted questions preserve raw reply and form values.
  Browser checks used simulated provider traffic on desktop and touch.
- F51 (2026-12-20 behavior, superseded by Q34). Verified Git diagnostics and discussion identity using disposable
  repositories. In isolated Chromium, status filters, sorting, removal
  conflicts, archived consent and external trust produced the expected
  views. Discussion drafts stayed unsent in the selected checkout.

- F55. Verified desktop, touch and short-height views, unread counts after
  expiry, panel entry, chat visits, visibility changes, the 50-entry limit
  and clearing on reload. Unknown raw alerts use generic summaries.
- Integration passed 7,492 frontend tests and 634 targeted backend tests.
  The production browser bundles and wheel were built and checked.

### Earlier checks

- For each visible feature, provide matched before and after screenshots
  on both desktop and mobile. Use the same view, theme and sample data for
  each pair. Always include both desktop and mobile screenshots of related
  settings, even if the behavior itself has no visible component.
- Frontend unit tests for F1 (key handling, picker guard, hint text) and F3
  (visibility rules, click doesn't navigate).
- Headless screenshots in light/dark, desktop and phone widths, setting on and off
  (F2, F3, F6, F8, F9, F10 incl. drag/release/Esc/double-click, F11 dismiss/show with a real pending question).
  F11 and F9 done on the installed build 2026-12-15; F10's live drag had a bug (the column
  didn't follow the mouse), found this way and fixed in `9587ef58b`.
- Drag and redraw behaviour is checked in a real browser, not only by source-text tests.
- F12–F14: screenshots in light/dark of every strip state, both periods, one and two
  providers, extra usage, narrow sidebar. F15: drag to full width, release, shrink and
  regrow the window, drag back.
  Verify F14 row hover and click targets, touch taps, keyboard access, switching
  rows, interacting with the open popover and dismissing it from outside.
  F16–F17: the picker and the composer button, both providers, light/dark, phone width.
- F18: screenshots in light/dark: unpegged and pegged (both ends), no-pace row, narrow sidebar.
- F20: verify five-hour 2 h / 30 min and weekly 24 h / 6 h / 2 h / 30 min
  lookbacks with recorded usage, including a recent rate change and a reset.
  Verify that partial readings use the full named duration, while the hover
  or focus hint shows the actual measured duration.
  Check that changing Claude's five-hour pace leaves Claude's seven-day
  selection and the Codex selections independent.
- F23: open an existing conversation at the end and append a reply, then grow
  a streaming reply. Scroll up and check that an arriving message leaves the
  reading position in place. Check that navigation during an update wins.
- F27: checked equal label growth, the narrow composer, compact header, Share dialog, filtered
  Timeline, and the localhost folder action with an explorer stub. Backend tests cover the stored
  directory choice and requests that must never launch the explorer.
- F28: in Chromium with simulated agent states, checked both key bindings, mode persistence,
  wide and compact controls, sending after the interrupted turn ends, and draft retention on timeout.
- F29: Chromium verified on user and agent messages, with hover, keyboard focus and
  phone tap. Checked toggling the Markdown, dragging the width adjuster and clearance
  at full column width.
- F30: Chromium verified switching between Claude and Codex chats, leaving the chat,
  both themes, a provider with no quota row, and opening the quota details.
- F31: Chromium verified the footer controls, the retained `/`, `$`, and `@`
  typing triggers, draft Cancel, and the working hint.
- F32: Chromium verified same-version build changes, older hosts that send only
  a version, manual refresh, and dismissal without an automatic reload.
- F42: Chromium verified the real chat list of messages and activity popover
  with simulated Claude and Codex process events on desktop and a 360 px touch
  viewport. Checked native and spawned agents, tool previews and completion,
  missing details, approvals, chat changes, scrolling, keyboard and turn cleanup.
  Checked direct-child tool ownership and counts by opening the parent and
  child chats independently.
- F36: Chromium verified two-minute expiry and smooth row boundaries in light
  and dark themes. Checked historical and incoming child reports for both
  providers, along with Markdown, attachments and ordinary user messages.
- F40: Chromium verified inline commentary during streaming and after reload
  for both providers, independent groups, timeline notices, thinking
  disclosures and full-contrast final replies in light and dark themes.
- F3, F8 and F9: verified the short Archive tooltip, preserved confirmations,
  subagent and parent preview labels, live updates, reload and display settings
  on desktop and touch with simulated data.
- F46: tested measured Codex message rates on live ingestion and recompute,
  and stale update handling in both the backend and browser. One background
  pass per provider updates existing previews and available Codex rates.
- F48: the live watcher now carries the same asynchronous message ID, source
  and reply target as stored rows. Verified with a nonempty delivery test.
- F43: desktop and 360 px touch Chromium checks covered all six heading types,
  persisted choices, search, nesting, keyboard navigation, changing dates and
  pins, and automatic and manual loading with simulated API pages.
- Live check in your Firefox after install: Enter sends, button archives, flat look.

## Open questions

Numbers are permanent: a question keeps its number for good, answered ones are only marked, never
renumbered or reused (Daniel's rule, 2026-12-15).

- ~~Q1~~ pace selection also drives the mini panel: yes (F20).
- ~~Q2~~ End key: only a bare End with nothing after the caret; normal editing otherwise (F22).
- ~~Q3~~ scroll on send: superseded by "scroll only when the end is visible" (F23).
- ~~Q4~~ pegged strip as a marker block: yes (F20).
- ~~Q5~~ title PR: yes, opened as twidi/twicc#28.
- ~~Q6~~ header collapse order: yes (F24).
- ~~Q7~~ The main chat follows new messages whenever the bottom was in view, including
  when returning to an already-running chat. Approved 2026-12-15 (F23).
- ~~Q8~~ Interrupt / Stop kept (F27): yes, keep them.
- ~~Q9~~ Open folder (F27): **only when connected from the same machine** (Daniel, 2026-12-15).
- ~~Q10~~ Keys (F28): Enter uses the chosen mode and Ctrl/Cmd+Enter uses the other mode.
  With Send with Enter disabled, Ctrl/Cmd+Enter uses the chosen mode. Approved 2026-12-15.
- ~~Q11~~ Memory of the choice (F28): per device, default Queue. Approved 2026-12-15.
- ~~Q12~~ All chat-list sections fold with per-device memory and temporary
  expansion during search. Approved 2026-12-16 (F43).
- ~~Q13~~ Dropped the estimated project and chat pace breakdown.
- ~~Q14~~ Dropped estimated per-chat quota and credit usage.
- ~~Q15~~ Use TwiCC's existing Browser tab integration for the development workflow.
- ~~Q16~~ Use measured output-token rate where available.
- ~~Q17~~ Use a discrete Raw / Formatted composer switch with a standard styled editor.
- ~~Q18~~ Use the proposed toolbar, including bullets and numbering; remember the selected view.
- ~~Q19~~ Keep plain-text and file paste.
- ~~Q20~~ Formatted may use equivalent Markdown spelling in edited blocks,
  preserving untouched source. Daniel approved the composer spec.
- ~~Q21~~ Pin both asynchronous Codex questions and important updates with
  Reply and Dismiss. Daniel confirmed 2026-12-20 (F48).
- ~~Q22~~ Model first, then only its compatible window sizes (F49).
- ~~Q23~~ Fixed nominal pace labels with measured intervals on hover (F13).
- ~~Q24~~ Approved F51. Put Worktrees below Artifacts on the leftmost sidebar.
- ~~Q25~~ Include all recognized desktop and browser interactions (F52).
- ~~Q26~~ Approved F52 with browser-delivered desktop alerts and per-device opt-in.
- ~~Q27~~ Approved F53. Use the chat-list title width and regular generation below 16 characters or without a reliable measurement.

- ~~Q28~~ Approved the full F51 page, review filters and unsent discussion draft. Keep removal blocked for ignored files.
- ~~Q29~~ Approved F54 for a follow-up release with reviewed context and a guarded pause of the original quota retry.
- ~~Q30~~ Daniel meant the three-way choice of automatic title, ask, or keep the first words. Originally implemented on the separate F4 review branch (b8cdf9986).
- ~~Q31~~ Approved bringing the three-way title selector to our fork with Fit under Generate.

- ~~Q32~~ Dropped. Keep two send modes and clarify their labels and hints.
- ~~Q33~~ Approved F55. Use the latest 50 in-app alerts in the current tab until reload.

- ~~Q34~~ Approved the F51 worktree storage preview, review from main and confirmed dependency cleanup across selected worktrees.


- ~~Q35~~ Approved 2026-12-26. Replace folder-centric selection with one checkbox per worktree.
  Select all selects exactly the filtered rows. Filter changes discard hidden
  selections. Offer Remove selected worktrees and Clear dependencies separately.
  Show exact paths, estimated sizes and blockers for every selected checkout.
  Confirm only the eligible subset with an explicit count, recheck each checkout
  before removal, preserve branches and chats and report per-row outcomes.
  Keep active use, unconfirmed changes, unconfirmed ignored files and other safety checks blocking
  whole removal. Verify mixed selection, cancellation, stale results, filters,
  retained files and zero automatic deletions with disposable Git fixtures.
  No new setting. Batch removal approved.

- ~~Q39~~ Approved fresh and cached token counts and quota shares for both full reuse and full reread.
- ~~Q38~~ Approved the automatic nonblocking token estimate with a persistent marker and no extra confirmation. Include estimated quota percentages.
- ~~Q37~~ Approved expanding Delete anyway to local changes, retained detached commits and verified stale rebase markers. No real removals authorized.
- ~~Q36~~ Approved Delete anyway for ignored-only worktrees with an explicit loss warning. Supersedes Q28 and Q35 for this exception only.
