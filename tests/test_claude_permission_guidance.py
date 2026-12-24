import pytest

from twicc.providers.claude_code.agent.agent import _permission_guidance_hook


@pytest.mark.asyncio
async def test_resumed_client_injects_guidance_only_on_first_prompt():
    hook = _permission_guidance_hook(True)
    result = await hook({}, None, None)
    assert result['hookSpecificOutput']['hookEventName'] == 'UserPromptSubmit'
    assert 'Bash' in result['hookSpecificOutput']['additionalContext']
    assert await hook({}, None, None) == {}
    assert await _permission_guidance_hook(False)({}, None, None) == {}
