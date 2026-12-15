# danieltobey/twicc fork: customizations and upkeep

Status: **DRAFT, awaiting Daniel's approval**. Nothing below is built yet.
Date: 2026-12-15. Base: upstream `v1.99.1` (= `upstream/main` today).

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

### F1. Send with Enter *(PR)*

- New setting **Settings › Composer: "Send with Enter"**, default off.
- On: Enter sends; Shift+Enter inserts a new line. Enter does not send while an
  IME composition is active or while the `/`, `!`, `$` or `@` picker is open (Enter
  picks the entry, as today). Ctrl/⌘+Enter still sends.
- The composer hint follows the setting: "↵ to send, Shift↵ for a new line" vs
  today's "Ctrl↵ or Meta↵ to send". The Settings › Shortcuts list shows the right key.
- Touch devices: unchanged (no hardware Enter assumed).

### F2. Flat style *(PR)*

- New setting **Settings › Appearance: "Flat style"**, default off. Synced like other
  appearance settings.
- On, everywhere: square corners (including buttons, inputs, bubbles, cards, menus,
  status dots); no gradients (flat fills of the same hue); no drop shadows, glows,
  glass blur, or fade masks/scroll shadows; gradient/shimmer text becomes plain text.
- Kept: functional patterns (colour picker, hatched "unavailable" cells, dashed
  timeline rails), circular SVG progress rings, all colours and spacing.
- Implementation: a root class (`flat-style`) and one stylesheet scoped to it, ported
  from the live override (`~/.twicc/backups/local-boxy-theme.css`), plus the
  Web Awesome radius/shadow tokens. No per-component edits unless a component
  hard-codes a gradient the tokens can't reach.

### F3. Archive button on chat-list rows *(PR)*

- New setting **Settings › Sidebar: "Archive button on session rows"**, default off.
- Icon-only button (box-archive icon), at the **right end of the row's second line**:
  - session with a live process: the line with memory / duration / process icon;
  - otherwise: the line with message count / time ago (the button sits after the time).
- Click = the same action as the row menu's **Archive** (stops the process first, with
  the existing confirmation when crons or background shells are running). Tooltip =
  the menu's label ("Archive" / "Stop … and archive").
- Clicking it never opens the session or starts a drag.
- Archived rows (visible with "Show archived") show an **Unarchive** button in the
  same spot. Drafts show no button (they use Delete).
- Compact view (no second line): button hidden. *Open question below.*
- Same size and colour as the other row icons; touch target at least 32 px.

### F4. No title prompt after the first message *(PR)*

- Today, with AI titles off, a "rename this session" dialog opens after the first
  message. New setting **"Ask for a title after the first message"**, default on;
  ours off.

### F5. Personal layout tweaks (fork only, not for PR)

Ported from the live `index.html` styles, as one stylesheet on `daniel` only:
single-line session header, single-line composer toolbar, user-bubble padding
12 px. (If upstream later wants any of these, they can become settings.)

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
- Needs `npm ci` in `frontend/` (package install; upstream reserves that for you, so
  it needs your OK).

## Verification

- Frontend unit tests for F1 (key handling, picker guard, hint text) and F3
  (visibility rules, click doesn't navigate).
- Headless screenshots in light/dark, desktop and phone widths, setting on and off
  (F2, F3, F5).
- Live check in your Firefox after install: Enter sends, button archives, flat look.

## Open questions

1. F3 compact view: hide the button (proposed), or put it at the end of the title line?
2. Should F2 Flat style also be offered per device (like "Reduce effects"), or synced
   to all your devices (proposed)?
