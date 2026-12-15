import test from 'node:test'
import assert from 'node:assert/strict'

import {
    CHAT_COLUMN_WIDTH_DEFAULT,
    CHAT_COLUMN_WIDTH_MAX,
    CHAT_COLUMN_WIDTH_MIN,
    CHAT_COLUMN_WIDTH_STEP,
    chatColumnStyle,
    isChatColumnWidth,
} from './chatColumn.js'

test('the width range is 40-120 characters, steps of 5, default 80', () => {
    assert.deepEqual(
        [CHAT_COLUMN_WIDTH_MIN, CHAT_COLUMN_WIDTH_MAX, CHAT_COLUMN_WIDTH_STEP, CHAT_COLUMN_WIDTH_DEFAULT],
        [40, 120, 5, 80],
    )
})

test('a width is an integer within the range', () => {
    for (const ok of [40, 80, 82, 120]) assert.equal(isChatColumnWidth(ok), true, String(ok))
    for (const bad of [39, 121, 80.5, '80', null, undefined, NaN]) assert.equal(isChatColumnWidth(bad), false, String(bad))
})

test('the column style is null when off, whatever the width', () => {
    assert.equal(chatColumnStyle(false, 80), null)
    assert.equal(chatColumnStyle(null, 80), null)
})

test('the column style sets the width in ch, falling back to the default', () => {
    assert.deepEqual(chatColumnStyle(true, 60), { '--chat-column-max-width': '60ch' })
    assert.deepEqual(chatColumnStyle(true, null), { '--chat-column-max-width': '80ch' })
    assert.deepEqual(chatColumnStyle(true, 500), { '--chat-column-max-width': '80ch' })
})
