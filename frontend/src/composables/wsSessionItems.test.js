import assert from 'node:assert/strict'
import test from 'node:test'

import { applySessionItemsAdded } from './wsSessionItems.js'

function makeStore(session) {
    const calls = []
    return {
        calls,
        getSession: () => session,
        areSessionItemsFetched: () => true,
        markItemsLive: (...args) => calls.push(['live', ...args]),
        addSessionItems: (...args) => calls.push(['add', ...args]),
    }
}

const message = {
    session_id: 'session-1',
    items: [{ line_num: 4 }],
    updated_metadata: [{ line_num: 3 }],
}

test('obsolete sessions ignore the complete item event', () => {
    const store = makeStore({ compute_version_up_to_date: false })

    assert.equal(applySessionItemsAdded(store, message), false)
    assert.deepEqual(store.calls, [])
})

for (const [name, session] of [
    ['ready sessions', { compute_version_up_to_date: true }],
    ['unknown sessions', undefined],
]) {
    test(`${name} keep the existing item behavior`, () => {
        const store = makeStore(session)

        assert.equal(applySessionItemsAdded(store, message), true)
        assert.deepEqual(store.calls, [
            ['live', 'session-1', [4]],
            ['add', 'session-1', message.items, message.updated_metadata],
        ])
    })
}

test('a live Codex async message is recorded while transcript history is still opening', () => {
    const store = makeStore({ compute_version_up_to_date: true })
    store.areSessionItemsFetched = () => false
    store.noteCodexAsyncMessageItems = (...args) => store.calls.push(['async', ...args])
    const items = [{ line_num: 4, async_message_id: 'call_4', async_message_source: 'call' }]
    assert.equal(applySessionItemsAdded(store, { ...message, items }), true)
    assert.deepEqual(store.calls, [['live', 'session-1', [4]], ['async', 'session-1', items]])
})

test('a verified Codex async reply is recorded before the closed chat reloads', () => {
    const store = makeStore({ compute_version_up_to_date: true })
    store.areSessionItemsFetched = () => false
    store.noteCodexAsyncMessageItems = (...args) => store.calls.push(['async', ...args])
    const items = [{ line_num: 14, kind: 'user_message', async_message_reply_to: 'call_4' }]
    assert.equal(applySessionItemsAdded(store, { ...message, items }), true)
    assert.deepEqual(store.calls, [['live', 'session-1', [14]], ['async', 'session-1', items]])
})
