---
title: "Working with worktrees"
---

A worktree is a second working copy of the same repository, checked out to a
**different branch**, in its **own folder** — sharing the repo's history. It
lets you (or an agent) work on a feature branch without touching your main
checkout.

In TwiCC, a worktree shows up as **its own** [project](help/projects),
automatically linked to the main repository. Its sessions, cost and activity **roll up into the parent
project's view**, so you see everything together instead of siloed.

### Where worktrees are created

The **worktree directory** setting decides where TwiCC creates new worktrees,
and pre-fills the path when you create one. The global one is a **template**
with placeholders resolved per project — `{git_root}` (its git root),
`{project_name}` (its name, or folder name if unnamed) and `{project_basedir}`
(its folder name) — so `{git_root}/.worktrees` keeps worktrees inside each repo
while `/home/me/worktrees/{project_name}` gathers them all in one place. Each
project can override it with its own absolute path. Set the global template in
**Settings → Projects**. Set a project's path in its edit dialog.

### Creating one

You make a worktree while starting a new session in it. In a **New session**
menu, each project row has a worktree button — a branch with a **+** — on its
right; click it to open the worktree dialog. (The button only shows for
projects that are git repositories.)

In the dialog:

- **New worktree** — TwiCC creates the worktree and its branch at the chosen
  location.
- **Existing worktree** — adopt a worktree already on disk that TwiCC doesn't
  know about yet (the "Existing worktree" tab).

Either way, you can start a draft session in the new worktree right away.

### Cleaning up

**Archive** hides a worktree from the project selector and New session menus.
Its files stay on disk.

Open **Worktrees** directly below **Artifacts** in the left sidebar. Choose a
repository and select **Refresh** for its current inventory. The page keeps
your repository in the URL and includes archived projects and checkouts
created outside TwiCC. Search by branch or path, filter by status, or sort by
branch, status, or last visible chat activity.

Open **Review details** for Git operation markers, inspection issues and a
sample of changed paths. Likely generated paths and local development data
are marked separately. The marks help you review files, and the usual removal
checks still apply.

**Discuss with agent** opens an editable, unsent draft for a read-only review
in that checkout. TwiCC can register an external checkout and asks before it
unarchives a project. The checkout must still exist and match the inventory.

For an eligible checkout, **Remove worktree** shows its path and branch before
you confirm. Close any external editors or tools using the folder first. TwiCC
rechecks the checkout and removes the directory. The branch, commits, and
chat history remain available.
