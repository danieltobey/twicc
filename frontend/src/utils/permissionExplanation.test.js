import assert from 'node:assert/strict'
import test from 'node:test'

import { formatPermissionExplanation, permissionSummary } from './permissionExplanation.js'

test('permission explanation keeps at most two sentences', () => {
    assert.equal(
        formatPermissionExplanation(' Write the output to a log. The old log will be replaced. Extra sentence. '),
        'Write the output to a log. The old log will be replaced.',
    )
    assert.equal(
        formatPermissionExplanation('Copy v1.2 of the report. It stays on disk.'),
        'Copy v1.2 of the report. It stays on disk.',
    )
})

test('fallbacks describe known targets without guessing command effects', () => {
    assert.deepEqual(permissionSummary({ provider: 'claude', tool: 'Edit', input: { file_path: '/tmp/report' } }),
        { key: 'editFile', params: { path: '/tmp/report' } })
    assert.deepEqual(permissionSummary({ provider: 'claude', tool: 'Bash', input: { command: 'cat report && rm report' } }),
        { key: 'commandExecutable', params: { executable: 'cat' } })
    assert.deepEqual(permissionSummary({ provider: 'codex', tool: 'commandExecution', input: { command: '$(unknown)' } }),
        { key: 'commandUnknown' })
    assert.deepEqual(permissionSummary({ provider: 'codex', tool: 'fileChange', input: { _item_payload: { changes: [{ path: 'a' }] } } }),
        { key: 'changeFile', params: { path: 'a' } })
    assert.deepEqual(permissionSummary({ provider: 'codex', tool: 'fileChange', input: { _item_payload: { changes: [{ path: 'a' }, { path: 'b' }] } } }),
        { key: 'changeFilesIncluding', params: { path: 'a' } })
    const action = { type: 'read', command: 'cat /tmp/a', path: '/tmp/a' }
    assert.deepEqual(permissionSummary({ provider: 'codex', tool: 'commandExecution', input: { command: action.command, commandActions: [action] } }),
        { key: 'readFile', params: { path: '/tmp/a' } })
    assert.deepEqual(permissionSummary({ provider: 'codex', tool: 'commandExecution', input: { command: 'cat /tmp/a && rm /tmp/a', commandActions: [action] } }),
        { key: 'commandExecutable', params: { executable: 'cat' } })
    assert.deepEqual(permissionSummary({ provider: 'codex', tool: 'autoReviewDenial', input: { action: { type: 'mcpToolCall', toolName: 'lookup' } } }),
        { key: 'unknownTool', params: { tool: 'lookup' } })
    assert.deepEqual(permissionSummary({ provider: 'codex', tool: 'fileChange', input: { _item_payload: { command: 'apply_patch <<EOF' } } }),
        { key: 'commandExecutable', params: { executable: 'apply_patch' } })
    assert.deepEqual(permissionSummary({ provider: 'codex', tool: 'commandExecution', input: { networkApprovalContext: { host: 'example.test' } } }),
        { key: 'networkHost', params: { host: 'example.test' } })
    assert.deepEqual(permissionSummary({ provider: 'claude', tool: 'mystery', input: null }),
        { key: 'unknownTool', params: { tool: 'mystery' } })
})

test('missing or blank permission explanations render as empty', () => {
    for (const text of [null, undefined, '  ', {}]) {
        assert.equal(formatPermissionExplanation(text), '')
    }
    assert.equal(formatPermissionExplanation('List the project files'), 'List the project files')
})
