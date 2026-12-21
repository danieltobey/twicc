"""Record removed checkout paths without making their session histories unavailable."""

import os
import asyncio

from django.db import transaction
from django.utils import timezone

from twicc.core.models import Project, RemovedWorktreeRoot
from twicc.core.ui_messages import ui_message_text


def worktree_project_ids(canonical_path: str) -> tuple[str, ...]:
    """Resolve project paths before removal, outside the DB write lock.

    The caller holds the path admission gate while collecting and marking.
    Resolve aliases while the worktree exists; include projects nested in it.
    """
    root = os.path.realpath(canonical_path)
    found = []
    for project_id, directory in Project.objects.exclude(directory__isnull=True).order_by().values_list('id', 'directory'):
        if not directory:
            continue
        resolved = os.path.realpath(directory)
        try:
            if os.path.commonpath((root, resolved)) == root:
                found.append(project_id)
        except ValueError:
            continue
    return tuple(found)


@transaction.atomic
def mark_worktree_removed(project_ids: tuple[str, ...], canonical_path: str) -> int:
    """Persist the removed root and captured projects atomically under the write lock."""
    now = timezone.now()
    RemovedWorktreeRoot.objects.update_or_create(path=canonical_path, defaults={'removed_at': now})
    return Project.objects.filter(pk__in=project_ids).update(worktree_removed_at=now)


@transaction.atomic
def clear_worktree_removed(project_ids: tuple[str, ...], canonical_path: str) -> None:
    """Clear only after Git verifies that the checkout has been reconnected."""
    RemovedWorktreeRoot.objects.filter(pk=canonical_path).delete()
    Project.objects.filter(pk__in=project_ids).update(worktree_removed_at=None)


def is_removed_checkout(project_id: str | None, cwd: str | None) -> bool:
    """Check a project marker and lexical/resolved ancestors of a launch directory.

    Call off the event loop: resolving symlinks can touch the filesystem. A
    tombstone applies even to project rows registered after the removal.
    """
    if project_id and Project.objects.filter(pk=project_id, worktree_removed_at__isnull=False).exists():
        return True
    if not cwd or not os.path.isabs(cwd):
        return False
    candidates = set()
    for directory in (os.path.abspath(cwd), os.path.realpath(cwd)):
        while True:
            candidates.add(directory)
            parent = os.path.dirname(directory)
            if parent == directory:
                break
            directory = parent
    return RemovedWorktreeRoot.objects.filter(pk__in=candidates).exists()


async def assert_checkout_available(project_id: str | None, cwd: str | None = None) -> None:
    """A removed checkout cannot be resumed into an accidentally recreated folder."""
    if await asyncio.to_thread(is_removed_checkout, project_id, cwd):
        from twicc.agent.exceptions import SendDeliveryError

        raise SendDeliveryError(ui_message_text(
            "This worktree was removed. Restore the linked checkout before starting a session.",
            'backend.worktrees.removed_checkout',
        ), code='worktree_removed')
