import assert from 'node:assert/strict'
import test from 'node:test'

import { EMPTY_ASYNC_MESSAGES, mergeCodexAsyncMessages, mergeCodexAsyncPinEvidence, openCodexAsyncMessagePins } from './asyncMessages.js'

test('live and indexed async records share their call ID, with stable order and canonical text', () => {
    const call = { id: 'call_a', text: 'call text', line_num: 4, source: 'call' }
    const delivery = { id: 'call_a', text: 'delivered text', line_num: 6, source: 'delivery' }
    const repeat = { id: 'call_b', text: 'delivered text', line_num: 8, source: 'delivery' }
    const live = mergeCodexAsyncMessages(EMPTY_ASYNC_MESSAGES, [delivery, repeat])
    const hydrated = mergeCodexAsyncMessages(live, [call])
    const expected = [{ ...delivery, line_num: 4 }, repeat]
    assert.deepEqual(hydrated, expected)
    assert.deepEqual(mergeCodexAsyncMessages([call], [delivery, repeat]), expected)
    assert.strictEqual(mergeCodexAsyncMessages(hydrated, [call, repeat]), hydrated)
    assert.strictEqual(mergeCodexAsyncMessages(hydrated, []), hydrated)
})

test('pin eligibility requires authoritative evidence for the earliest source, separate from preferred text', () => {
    const laterDelivery = { id: 'call_old', text: 'preferred old text', line_num: 11, source: 'delivery' }
    const earlierCall = { ...laterDelivery, line_num: 3, source: 'call', text: 'old call text' }
    const newCall = { id: 'call_new', text: 'new call text', line_num: 13, source: 'call' }
    const newDelivery = { ...newCall, line_num: 17, source: 'delivery', text: 'preferred new text', timestamp: null }
    const live = mergeCodexAsyncMessages([], [laterDelivery, newCall, newDelivery])
    assert.deepEqual(openCodexAsyncMessagePins(live), [])

    const evidence = mergeCodexAsyncPinEvidence(undefined, [
        { ...earlierCall, pin_eligible: false, resolved: false },
        { ...newDelivery, line_num: newCall.line_num, pin_eligible: true, resolved: false },
    ])
    const merged = mergeCodexAsyncMessages(live, [earlierCall])
    assert.deepEqual(merged.map(message => message.text), ['preferred old text', 'preferred new text'])
    assert.deepEqual(openCodexAsyncMessagePins(merged, evidence), [merged[1]])
    assert.deepEqual(openCodexAsyncMessagePins(merged, mergeCodexAsyncPinEvidence(evidence, [
        { ...laterDelivery, pin_eligible: true, resolved: false },
    ])), [merged[1]])
})

test('only a later canonical reply or a positive server resolution clears the matching pin', () => {
    const one = { id: 'call_a', text: 'same', line_num: 4, source: 'call', pin_eligible: true, resolved: false }
    const two = { ...one, id: 'call_b', line_num: 8 }
    const messages = [one, two]
    const withReply = mergeCodexAsyncPinEvidence(undefined, [], [
        { line_num: 10, async_message_reply_to: 'call_a' },
        { line_num: 7, async_message_reply_to: 'call_b' },
        { line_num: 100, kind: 'user_message' },
    ])
    const stale = mergeCodexAsyncPinEvidence(withReply, messages)
    assert.deepEqual(openCodexAsyncMessagePins(messages, stale), [two])
    const resolved = mergeCodexAsyncPinEvidence(stale, [{ ...two, resolved: true }])
    assert.deepEqual(openCodexAsyncMessagePins(messages, resolved), [])
    assert.strictEqual(mergeCodexAsyncPinEvidence(resolved, messages), resolved)
})

test('an explicit agent resolution applies once to one ID and survives stale hydration', () => {
    const first = { id: 'call_a', text: 'same', line_num: 4, source: 'call', pin_eligible: true, resolved: false }
    const second = { ...first, id: 'call_b', line_num: 8 }
    const messages = [first, second]
    const live = mergeCodexAsyncPinEvidence(undefined, [], [], first.id)
    assert.strictEqual(mergeCodexAsyncPinEvidence(live, [], [], first.id), live)
    const stale = mergeCodexAsyncPinEvidence(live, messages)
    assert.deepEqual(openCodexAsyncMessagePins(messages, stale), [second])
    assert.strictEqual(mergeCodexAsyncPinEvidence(stale, messages), stale)
})
