# Fork notes (danieltobey/twicc) — loaded after CLAUDE.md

- This checkout is Daniel's fork. Remotes: `origin` = danieltobey/twicc (push here), `upstream` = twidi/twicc.
- Branches: `main` mirrors upstream (never commit); `feat/*` = one feature each, upstream-ready, no fork docs; `daniel` = installed build (tag + feat merges + fork docs).
- Read `docs/plans/2026-12-15-danieltobey-fork-design.md` first: it is the spec. Spec-driven: nothing is built until Daniel approves the spec; keep the spec in sync with every change.
- Daniel is a C++ desktop developer, not a web developer: explain in plain terms.
- The installed TwiCC (uv tool) currently carries hand patches in its build output; see the spec "Goal". Its live password and LAN config are Daniel's; never set or change the password.
