import test from 'node:test'
import assert from 'node:assert/strict'
import { getRoutedSessionSender, isSpawnedSessionReport } from './spawnedSessionReport.js'

const header = ':: message from your spawned session `child-id`'
const image = { type: 'image' }
const textBlock = text => ({ type: 'text', text })
const claude = content => ({ type: 'user', message: { role: 'user', content } })
const codex = content => ({ type: 'event_msg', payload: { type: 'item_completed', item: { type: 'UserMessage', content } } })

test('a leading child header identifies Claude and Codex reports, including media-first and attachment-only payloads', () => {
    assert.ok(isSpawnedSessionReport(claude(header)))
    assert.ok(isSpawnedSessionReport(claude([image, textBlock(`${header} ("**Worker**")\n\nDone`)])))
    assert.ok(isSpawnedSessionReport(codex([image, textBlock(header), textBlock('\n\nDone')])))
})

test('ordinary, quoted and other inter-session messages keep user presentation', () => {
    for (const text of ['Hello', `> ${header}`, `    ${header}`, `Quote:\n\n${header}`, `\`\`\`\n${header}\n\`\`\``,
        `${header} is a marker`, header.replace('your spawned', 'your parent'), header.replace('your spawned', 'a sibling')]) {
        assert.equal(isSpawnedSessionReport(claude(text)), false, text)
        assert.equal(isSpawnedSessionReport(codex([textBlock(text)])), false, text)
    }
})

test('subagent summaries can show the sender title or ID for both TwiCC directions', () => {
    assert.equal(getRoutedSessionSender(claude([image, textBlock(`${header} ("**First\\_Worker**")\n\nDone`)])), 'First_Worker')
    assert.equal(getRoutedSessionSender(codex([textBlock(header + '\n\nDone')])), 'child-id')
    assert.equal(getRoutedSessionSender(codex([textBlock(':: message from your parent session `parent-id` ("**Lead**")')])), 'Lead')
    assert.equal(getRoutedSessionSender(claude(`> ${header}`)), null)
    assert.equal(getRoutedSessionSender(claude(`    ${header}`)), null)
})
