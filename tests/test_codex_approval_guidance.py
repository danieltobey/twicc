import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from twicc.providers.codex.agent.agent import CodexAgent
from twicc.providers.codex.helpers import COMMAND_APPROVAL_GUIDANCE


@pytest.mark.asyncio
async def test_guidance_retries_then_serializes_concurrent_delivery():
    inject = AsyncMock(side_effect=[RuntimeError('temporary'), None])
    agent = SimpleNamespace(_approval_guidance_pending=True, _approval_guidance_lock=asyncio.Lock(),
                            _thread=SimpleNamespace(inject_message=inject))
    await CodexAgent._deliver_approval_guidance(agent)
    assert agent._approval_guidance_pending
    await asyncio.gather(*(CodexAgent._deliver_approval_guidance(agent) for _ in range(3)))
    assert not agent._approval_guidance_pending
    assert inject.await_count == 2
    inject.assert_awaited_with(COMMAND_APPROVAL_GUIDANCE, role='developer')
