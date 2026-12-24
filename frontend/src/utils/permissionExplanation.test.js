import assert from 'node:assert/strict'
import test from 'node:test'

import { claudeEditedInput, claudeSuppliedExplanation, formatPermissionExplanation, permissionSummary } from './permissionExplanation.js'

test('only unedited native Bash description is a supplied explanation', () => {
    const input = { command: 'true', description: ' Check status ' }
    assert.equal(claudeSuppliedExplanation('Bash', input, false), 'Check status')
    assert.equal(claudeSuppliedExplanation('Bash', input, true), '')
    assert.equal(claudeSuppliedExplanation('mcp__example__Bash', input, false), '')
    assert.equal(claudeSuppliedExplanation('Write', input, false), '')
    assert.equal(claudeSuppliedExplanation('Bash', { description: ' ' }, false), '')
})

test('editing removes stale Bash description but preserves arbitrary tool input', () => {
    const original = { command: 'old', description: 'Old explanation' }
    assert.deepEqual(claudeEditedInput('Bash', original), { command: 'old' })
    assert.equal(original.description, 'Old explanation')
    assert.deepEqual(claudeEditedInput('mcp__server__Bash', original), original)
    assert.equal(claudeEditedInput('Bash', null), null)
})
import { commandOperations } from './permissionCommandSummary.js'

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

test('compound shell summaries report visible operations without inspecting quoted text', () => {
    const script = `set -eu\nd=$(mktemp -d /tmp/example.XXXX)\ntrap 'rm -rf -- "$d"' EXIT\ntimeout 12 cp -- "$base/file" "$d/current"\ncmp "$d/current" "$base/file"\nsha256sum "$d/current"\nold=$(timeout 12 find /tmp -name fixture)`
    const command = `/bin/bash -lc '${script.replaceAll("'", "'\\''")}'`
    assert.deepEqual(commandOperations(command), ['temp', 'cleanupRecursiveForce', 'copy', 'compare', 'hash', 'find'])
    assert.deepEqual(commandOperations("sed -e 's/ -i /x/' /tmp/file"), ['process'])
    assert.deepEqual(commandOperations('sed -i s/a/b/ /tmp/file'), ['process', 'edit'])
    assert.deepEqual(commandOperations('find /tmp -delete -exec tool {} \\;'), ['find', 'remove', 'execute'])
    assert.deepEqual(commandOperations('curl -o file https://example.test | bash'), ['download', 'saveResponse', 'shell'])
    assert.deepEqual(commandOperations('echo "> file"'), [])
    assert.deepEqual(commandOperations('echo hi 2>file'), ['redirect'])
    assert.deepEqual(commandOperations('cat <<EOF\nrm -rf /tmp/example\nEOF'), [])
    assert.deepEqual(commandOperations('constructor'), [])
    assert.deepEqual(commandOperations('git reset --hard HEAD'), ['gitResetHard'])
    assert.deepEqual(commandOperations('rg --files /tmp'), ['find'])
    assert.deepEqual(permissionSummary({ provider: 'codex', tool: 'commandExecution', input: { command: "/bin/bash -lc 'cp a b'" } }),
        { key: 'wrappedAction', params: { action: { key: 'copyFiles', params: { source: 'a', destination: 'b' } } } })
    assert.deepEqual(permissionSummary({ provider: 'codex', tool: 'commandExecution', input: { command: "/bin/bash -lc 'systemctl restart demo.service'" } }),
        { key: 'wrappedAction', params: { action: { key: 'restartService', params: { service: 'demo.service' } } } })
    assert.deepEqual(permissionSummary({ provider: 'codex', tool: 'commandExecution', input: { command: "/bin/bash -lc './fixture-task --api-key secret'" } }),
        { key: 'commandExecutable', params: { executable: 'fixture-task' } })
})

test('fallbacks describe known targets without guessing command effects', () => {
    assert.deepEqual(permissionSummary({ provider: 'claude', tool: 'Edit', input: { file_path: '/tmp/report' } }),
        { key: 'editFile', params: { path: '/tmp/report' } })
    assert.deepEqual(permissionSummary({ provider: 'claude', tool: 'Bash', input: { command: 'cat report && rm report' } }),
        { key: 'commandSteps', params: { operations: ['read', 'remove'] } })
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
        { key: 'commandSteps', params: { operations: ['read', 'remove'] } })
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

test('literal removal summaries preserve target and requested options', () => {
    const summary = (command, provider = 'codex') => permissionSummary({
        provider, tool: provider === 'codex' ? 'commandExecution' : 'Bash', input: { command },
    })
    assert.deepEqual(summary("/bin/bash -lc 'rm -rf -- /tmp/fixture'"),
        { key: 'removeRecursiveForce', params: { path: '/tmp/fixture' } })
    assert.deepEqual(summary(`/bin/bash -lc 'rm -rf -- "/tmp/a b"'`),
        { key: 'removeRecursiveForce', params: { path: '/tmp/a b' } })
    assert.deepEqual(summary("rm -- 'file with spaces'", 'claude'),
        { key: 'remove', params: { path: 'file with spaces' } })
    assert.deepEqual(summary('rm --recursive --force -- /tmp/a'),
        { key: 'removeRecursiveForce', params: { path: '/tmp/a' } })
    assert.deepEqual(summary('rm -r /tmp/a'), { key: 'removeRecursive', params: { path: '/tmp/a' } })
    assert.deepEqual(summary('rm -f /tmp/a'), { key: 'removeForce', params: { path: '/tmp/a' } })
    for (const command of [
        'rm -rf /tmp/a && echo done', 'rm -rf /tmp/*', 'rm -rf "$TARGET"',
        'rm -rf $(pwd)', 'rm -rf /tmp/a /tmp/b', 'rm -i /tmp/a',
        'rm -rf /tmp/a > /tmp/log', "bash -lc 'rm -rf /tmp/a; echo done'",
        "rm 'unterminated", 'rm -rf ~/a', 'bash -lc "rm -rf /tmp/a" extra',
        'rm\u00a0-rf -- /tmp/a', 'rm\f-rf -- /tmp/a', 'rm #comment',
    ]) assert.ok(!summary(command).key.startsWith('remove'), command)
})
