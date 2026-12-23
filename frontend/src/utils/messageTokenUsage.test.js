import test from 'node:test'
import assert from 'node:assert/strict'
import { latestMessageTokenUsage, messageTokenUsage } from './messageTokenUsage.js'

test('provider counts keep their scope and distinguish missing from zero', () => {
    assert.deepEqual(messageTokenUsage({
        message: { kind: 'message_output', total: 0 },
        since_user: null,
    }), {
        messageLabel: 'session.messageTokens.messageOutput',
        messageTotal: 0,
        sinceLabel: 'session.messageTokens.sinceUser',
        sinceTotal: null,
    })
    assert.deepEqual(messageTokenUsage({
        message: { kind: 'api_call', total: 12, id: 'native-call' },
        since_user: { total: 9147, status: 'partial', reported_through_line: 47 },
    }), {
        messageLabel: 'session.messageTokens.apiCall',
        messageTotal: 12,
        sinceLabel: 'session.messageTokens.sinceUserPartial',
        sinceTotal: 9147,
    })
    assert.equal(messageTokenUsage(null), null)
    assert.equal(messageTokenUsage({
        message: { kind: 'inferred', total: 17 },
        since_user: { total: -1 },
    }), null)
    assert.equal(messageTokenUsage({ since_user: { total: Number.MAX_SAFE_INTEGER + 1 } }), null)
})

test('REST and replay cannot regress a late reported cumulative count', () => {
    const message = { kind: 'message_output', total: 42 }
    const usage = (total, line) => ({ message, since_user: { total, reported_through_line: line } })
    const earlier = usage(3000, 5)
    const later = usage(5000, 9)
    assert.equal(latestMessageTokenUsage(earlier, later), later)
    assert.equal(latestMessageTokenUsage(later, earlier), later)
    assert.equal(latestMessageTokenUsage(later, null), later)
    assert.equal(latestMessageTokenUsage(null, earlier), earlier)
})
