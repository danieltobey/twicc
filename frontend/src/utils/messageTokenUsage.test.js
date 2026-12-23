import test from 'node:test'
import assert from 'node:assert/strict'
import { latestMessageTokenUsage, messageTokenUsage } from './messageTokenUsage.js'

test('provider counts keep their scope and distinguish missing from zero', () => {
    const unknown = { new_input: null, cached_input: null, output: null, reasoning: null }
    assert.deepEqual(messageTokenUsage({
        message: { kind: 'message_output', total: 0, breakdown: { new_input: 5, reasoning: 5 } },
        since_user: null,
    }), [
        { scope: 'message', label: 'session.messageTokens.messageOutput', total: 0, breakdown: { ...unknown, output: 0 } },
        { scope: 'since-user', label: 'session.messageTokens.sinceUser', total: null, breakdown: unknown },
    ])
    assert.deepEqual(messageTokenUsage({
        message: { kind: 'api_call', total: 12, id: 'native-call',
            breakdown: { new_input: 6, cached_input: 4, output: 2, reasoning: null } },
        since_user: { total: 9147, status: 'partial', reported_through_line: 47,
            breakdown: { new_input: 8145, cached_input: 1000, output: 2, reasoning: 1 } },
    }), [
        { scope: 'message', label: 'session.messageTokens.apiCall', total: 12,
            breakdown: { new_input: 6, cached_input: 4, output: 2, reasoning: null } },
        { scope: 'since-user', label: 'session.messageTokens.sinceUserPartial', total: 9147,
            breakdown: { new_input: 8145, cached_input: 1000, output: 2, reasoning: 1 } },
    ])
    assert.equal(messageTokenUsage(null), null)
    assert.equal(messageTokenUsage({
        message: { kind: 'inferred', total: 17 },
        since_user: { total: -1 },
    }), null)
    assert.equal(messageTokenUsage({ since_user: { total: Number.MAX_SAFE_INTEGER + 1 } }), null)
    assert.deepEqual(messageTokenUsage({
        since_user: { total: 5, breakdown: { new_input: 3, cached_input: 0.5, output: 2, reasoning: 4 } },
    })[1].breakdown, { new_input: 3, cached_input: null, output: 2, reasoning: null })
})

test('matching backfill enriches breakdowns without replacing newer totals or a different native message', () => {
    const message = { kind: 'api_call', id: 'native-call', total: 10 }
    const sinceUser = { total: 40, reported_through_line: 5 }
    const breakdown = { new_input: 5, cached_input: 3, output: 2, reasoning: null }
    const old = { message, since_user: sinceUser }
    const enriched = {
        message: { ...message, breakdown },
        since_user: { ...sinceUser, breakdown: { ...breakdown, new_input: 35 } },
    }
    assert.equal(latestMessageTokenUsage(old, enriched), enriched)
    assert.equal(latestMessageTokenUsage(enriched, old), enriched)
    const conflicting = {
        message: { ...message, id: 'different', breakdown },
        since_user: { ...enriched.since_user, total: 100 },
    }
    assert.equal(latestMessageTokenUsage(old, conflicting), old)
    const newer = { message: null, since_user: { total: 65, reported_through_line: 8 } }
    const combined = latestMessageTokenUsage(enriched, newer)
    assert.deepEqual(combined, { message: enriched.message, since_user: newer.since_user })
    assert.equal(latestMessageTokenUsage(combined, enriched), combined)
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
