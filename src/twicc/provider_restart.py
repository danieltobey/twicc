"""Restart only this backend's user service, with admission closed on its event loop."""
import asyncio
from functools import wraps
import logging
import os
from pathlib import Path
import subprocess

from twicc import provider_runtime

logger = logging.getLogger(__name__)
_closed = False
_admitted = 0


def restarting():
    return _closed


def admit(function):
    """Include direct manager calls (scheduled, CLI, auto-resume) and launch waits."""
    @wraps(function)
    async def guarded(*args, **kwargs):
        global _admitted
        if _closed:
            from twicc.agent.exceptions import SendDeliveryError, STOPPED_BEFORE_DELIVERY
            from twicc.core.ui_messages import ui_message_text

            raise SendDeliveryError(ui_message_text(
                "The session was stopped before the message was delivered; it was not sent",
                "backend.claude.stopped_before_delivery",
            ), code=STOPPED_BEFORE_DELIVERY)
        _admitted += 1
        try:
            return await function(*args, **kwargs)
        finally:
            _admitted -= 1

    return guarded


def busy():
    from twicc import terminal, title_auto_task
    from twicc.agent import auto_resume, creation_claims, send_lanes, session_move_gate
    from twicc.drop_requests_watcher import get_drop_requests_watcher
    from twicc.agent.registry import get_agent_manager_registry
    from twicc.agent.states import AgentState

    if _admitted or terminal.has_terminal_work() or send_lanes.has_work() or session_move_gate.has_work():
        return True
    if creation_claims._pending or auto_resume._service.tasks or get_drop_requests_watcher()._in_flight:
        return True
    if title_auto_task._running or title_auto_task._pending:
        return True
    for _, manager in get_agent_manager_registry().items():
        if manager._lock.locked() or getattr(manager, "_pending_after_restart", None):
            return True
        for session_id in manager.active_session_ids():
            agent = manager.get_live_agent(session_id)
            if agent is None or agent.state != AgentState.USER_TURN:
                return True
            if agent.pending_requests or agent.current_background_work() or not agent.completion_delivery_settled():
                return True
            # Avoid get_info(), which also queries the OS for process memory.
            if agent._active_tools or agent._stop_requested or agent.current_status_label():
                return True
    return False


def _systemctl(*args):
    return subprocess.run(
        ["/usr/bin/systemctl", "--user", *args, "twicc.service"],
        capture_output=True, text=True, timeout=5, check=True,
    ).stdout.strip()


def _managed():
    try:
        return _systemctl("show", "--property=MainPID", "--value") == str(os.getpid())
    except (OSError, subprocess.SubprocessError):
        return False


def _detached_terminals_safe():
    """Run off-loop after closing admission. A detached tmux server may belong to this unit."""
    from twicc.core.services.worktree_management import _tmux_pids

    pids, unknown, _ = _tmux_pids(include_server=True)
    if not pids and not unknown:
        return True
    try:
        lines = _systemctl("show", "--property=ControlGroup,KillMode")
        fields = dict(line.split("=", 1) for line in lines.splitlines())
        mode = fields.get("KillMode")
        if mode in {"process", "none"}:
            return True
        unit = fields.get("ControlGroup", "")
        if unknown or mode not in {"mixed", "control-group"} or not unit.startswith("/") or unit == "/":
            return False
        for pid in pids:
            groups = (Path("/proc") / str(pid) / "cgroup").read_text().splitlines()
            paths = [line.split(":", 2)[2] for line in groups
                     if line.startswith("0::") or ":name=systemd:" in line]
            if not paths or any(not group.startswith("/") or Path(group).is_relative_to(unit) for group in paths):
                return False
    except (OSError, subprocess.SubprocessError, ValueError):
        return False
    return True


def _restart_abandoned():
    """Only reopen a still-running service once systemd confirms no queued job."""
    try:
        lines = _systemctl("show", "--all", "--property=MainPID,ActiveState,Job")
        fields = dict(line.split("=", 1) for line in lines.splitlines())
    except (OSError, subprocess.SubprocessError, ValueError):
        return False
    return (fields.get("MainPID") == str(os.getpid()) and fields.get("ActiveState") == "active"
            and fields.get("Job") in {"", "0"})


async def _change(expected, state):
    if not await asyncio.to_thread(provider_runtime.transition, expected, state):
        return False
    from twicc.provider_updates import _broadcast

    try:
        await _broadcast()
    except Exception:
        logger.exception("Could not broadcast provider update status")
    return True


async def _restart():
    global _closed
    # No await between the idle recheck and closing both providers' admission.
    if busy():
        return False
    _closed = True
    requested = False
    try:
        if not await _change("waiting", "restarting"):
            return True
        if not await asyncio.to_thread(_managed) or not await asyncio.to_thread(_detached_terminals_safe):
            await _change("restarting", "manual_restart")
            return True
        if busy():
            await _change("restarting", "waiting")
            return True
        try:
            await asyncio.to_thread(_systemctl, "--no-block", "restart")
            requested = True
        except subprocess.TimeoutExpired:
            # The request may already have reached the supervisor.
            requested = True
        except (OSError, subprocess.SubprocessError):
            await _change("restarting", "manual_restart")
        return True
    finally:
        if not requested:
            _closed = False


async def wait_for_update():
    """No idle polling. Only sample agent state while a staged update waits."""
    global _closed
    wake = asyncio.Event()
    loop = asyncio.get_running_loop()
    provider_runtime._wake = lambda: loop.call_soon_threadsafe(wake.set)
    wake.set()
    try:
        while True:
            await wake.wait()
            wake.clear()
            if (await asyncio.to_thread(provider_runtime.get_status))["state"] != "waiting":
                continue
            managed = await asyncio.to_thread(_managed)
            while not wake.is_set():
                if not busy():
                    if not managed:
                        await _change("waiting", "manual_restart")
                        break
                    if await _restart():
                        if _closed:
                            # A queued restart normally terminates this process.
                            # A slow supervisor must never cause a reopened chat
                            # to be interrupted by that outstanding restart.
                            while True:
                                await asyncio.sleep(5)
                                if await asyncio.to_thread(_restart_abandoned):
                                    break
                            _closed = False
                            await _change("restarting", "manual_restart")
                        break
                try:
                    await asyncio.wait_for(wake.wait(), 2)
                except TimeoutError:
                    pass
    finally:
        provider_runtime._wake = None
