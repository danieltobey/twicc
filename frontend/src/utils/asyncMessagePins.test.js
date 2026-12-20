import test from 'node:test'
import assert from 'node:assert/strict'
import { createAsyncMessagePinState, formatAsyncMessageReply } from './asyncMessagePins.js'

test('dismissal persists per chat and stable ID, including repeated text', () => {
    const entries = new Map()
    const getStorage = () => ({
        getItem: key => entries.get(key),
        setItem: (key, value) => entries.set(key, value),
    })
    const first = { id: 'call_first', text: 'Please confirm' }
    const second = { ...first, id: 'call_second' }
    const messages = [first, second]
    const pins = createAsyncMessagePinState(getStorage)
    pins.clear('chat-a', first.id)
    assert.deepEqual(pins.visible('chat-a', messages), [second])
    assert.deepEqual(pins.visible('chat-b', messages), messages)
    assert.deepEqual(createAsyncMessagePinState(getStorage).visible('chat-a', messages), [second])
    assert.ok(![...entries.values()].some(value => value.includes(first.text)))
})

test('a reply labels and quotes exactly the selected message without changing the user text', () => {
    const message = { id: 'call_later', text: 'First line\nSecond line' }
    assert.equal(formatAsyncMessageReply(message, 'Yes.\nThank you.'), [
        'Replying to your asynchronous message (call_later):',
        '',
        '> First line',
        '> Second line',
        '',
        'Yes.',
        'Thank you.',
    ].join('\n'))
})
