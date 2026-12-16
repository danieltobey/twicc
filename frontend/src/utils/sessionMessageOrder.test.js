import test from 'node:test'
import assert from 'node:assert/strict'
import { compareSessionsByMessage, sessionMessageTime } from './sessionSort.js'
import { buildSessionTree } from './sessionTree.js'

const earlier = '2026-12-15T12:00:00Z'
const later = '2026-12-16T12:00:00Z'

test('sidebar order follows the latest message rather than file changes or process state', () => {
    const old = { id: 'old', mtime: 9999999999, created_at: earlier, latest_message_at: earlier }
    const recent = { id: 'recent', mtime: 1, created_at: earlier, latest_message_at: later }
    assert.deepEqual([old, recent].sort(compareSessionsByMessage).map(s => s.id), ['recent', 'old'])
    assert.equal(sessionMessageTime(recent), Date.parse(later) / 1000)
    assert.equal(sessionMessageTime({ created_at: earlier, latest_message_at: null }), Date.parse(earlier) / 1000)
    const tree = buildSessionTree([old, recent], { lookup: () => null, processStates: { old: { started_at: 9999999999 } }, messageOrder: true })
    assert.deepEqual(tree.rootIds, ['recent', 'old'])
    assert.equal(tree.nodes.get('old').effective.dateKey, Date.parse(earlier) / 1000)
})
