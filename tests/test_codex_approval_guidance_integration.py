"""Approval guidance through the real Codex runtime and an isolated model."""
import asyncio
import os
from types import SimpleNamespace

import pytest
from openai_codex import CodexConfig

from tests.test_codex_agent_runtime_integration import LocalModel, final_answer, send_items, write_codex_config
from twicc.providers.codex.agent.agent import CodexAgent
from twicc.providers.codex.helpers import COMMAND_APPROVAL_GUIDANCE
from twicc.providers.codex.runtime import codex_binary_path, is_runtime_ready
from twicc.providers.codex.sdk_wrappers import TwiccAsyncCodex

pytestmark = pytest.mark.skipif(
    os.environ.get('TWICC_CODEX_INTEGRATION') != '1' or not is_runtime_ready(),
    reason='requires isolated Codex runtime integration',
)


def test_guidance_reaches_next_turn_and_resume(tmp_path, provider_home):
    def respond(handler, body):
        send_items(handler, [final_answer('fixture')])

    with LocalModel(respond) as model:
        write_codex_config(provider_home.codex, model.port)

        def client():
            return TwiccAsyncCodex(CodexConfig(
                codex_bin=str(codex_binary_path()), cwd=str(tmp_path),
                env={'HOME': str(provider_home.codex.parent), 'CODEX_HOME': str(provider_home.codex)},
            ))

        async def run():
            codex = client()
            try:
                thread = await codex.thread_start_with_policy(cwd=str(tmp_path))
                await asyncio.wait_for(thread.run('fixture first'), 10)
                agent = SimpleNamespace(_approval_guidance_pending=True, _approval_guidance_lock=asyncio.Lock(),
                                        _thread=thread)
                await CodexAgent._deliver_approval_guidance(agent)
                assert not agent._approval_guidance_pending
                await asyncio.wait_for(thread.run('fixture second'), 10)
                assert COMMAND_APPROVAL_GUIDANCE in str(model.requests[-1]['input'])
                thread_id = thread.id
            finally:
                await codex.close()
            codex = client()
            try:
                thread = await codex.thread_resume_with_policy(thread_id, cwd=str(tmp_path))
                await asyncio.wait_for(thread.run('fixture resumed'), 10)
                assert COMMAND_APPROVAL_GUIDANCE in str(model.requests[-1]['input'])
            finally:
                await codex.close()

        asyncio.run(asyncio.wait_for(run(), 30))
