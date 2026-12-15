import test from 'node:test'
import assert from 'node:assert/strict'

import {
    CHAT_COLUMN_WIDTH_DEFAULT,
    CHAT_COLUMN_WIDTH_MAX,
    CHAT_COLUMN_WIDTH_MIN,
    CHAT_COLUMN_WIDTH_STEP,
    CHAT_COLUMN_KEY_STEP,
    chatColumnDragWidth,
    chatColumnKeyWidth,
    chatColumnStyle,
    clampChatColumnWidth,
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

test('a dragged width is whole characters within the range', () => {
    assert.deepEqual([clampChatColumnWidth(39), clampChatColumnWidth(80.4), clampChatColumnWidth(80.6), clampChatColumnWidth(500)], [40, 80, 81, 120])
})

test('dragging an edge outwards by N px widens the column by 2N, either side', () => {
    // 8px per character: 20px outwards = 40px wider = 5 characters.
    assert.equal(chatColumnDragWidth(80, 20, 8, 'right'), 85)
    assert.equal(chatColumnDragWidth(80, -20, 8, 'left'), 85)
    assert.equal(chatColumnDragWidth(80, -20, 8, 'right'), 75)
    assert.equal(chatColumnDragWidth(80, 20, 8, 'left'), 75)
    assert.equal(chatColumnDragWidth(80, 1, 8, 'right'), 80)
    assert.equal(chatColumnDragWidth(80, 10_000, 8, 'right'), 120)
    assert.equal(chatColumnDragWidth(80, 50, 0, 'right'), 80)
})

test('an arrow key moves the focused edge by one step', () => {
    assert.equal(CHAT_COLUMN_KEY_STEP, 5)
    assert.equal(chatColumnKeyWidth(80, 'ArrowRight', 'right'), 85)
    assert.equal(chatColumnKeyWidth(80, 'ArrowLeft', 'right'), 75)
    assert.equal(chatColumnKeyWidth(80, 'ArrowLeft', 'left'), 85)
    assert.equal(chatColumnKeyWidth(80, 'ArrowRight', 'left'), 75)
    assert.equal(chatColumnKeyWidth(118, 'ArrowRight', 'right'), 120)
    assert.equal(chatColumnKeyWidth(42, 'ArrowLeft', 'right'), 40)
    assert.equal(chatColumnKeyWidth(80, 'ArrowUp', 'right'), null)
})
