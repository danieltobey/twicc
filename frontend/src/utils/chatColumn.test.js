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

test('the width range is 40-600 characters, steps of 5, default 80', () => {
    assert.deepEqual(
        [CHAT_COLUMN_WIDTH_MIN, CHAT_COLUMN_WIDTH_MAX, CHAT_COLUMN_WIDTH_STEP, CHAT_COLUMN_WIDTH_DEFAULT],
        [40, 600, 5, 80],
    )
})

test('a width is an integer within the range', () => {
    for (const ok of [40, 80, 82, 600]) assert.equal(isChatColumnWidth(ok), true, String(ok))
    for (const bad of [39, 601, 80.5, '80', null, undefined, NaN]) assert.equal(isChatColumnWidth(bad), false, String(bad))
})

test('the column style is null when off, whatever the width', () => {
    assert.equal(chatColumnStyle(false, 80), null)
    assert.equal(chatColumnStyle(null, 80), null)
})

test('the column style sets the width in ch, falling back to the default', () => {
    assert.deepEqual(chatColumnStyle(true, 60), { '--chat-column-max-width': '60ch' })
    assert.deepEqual(chatColumnStyle(true, null), { '--chat-column-max-width': '80ch' })
    assert.deepEqual(chatColumnStyle(true, 601), { '--chat-column-max-width': '80ch' })
})

test('a dragged width is whole characters within the range', () => {
    assert.deepEqual([clampChatColumnWidth(39), clampChatColumnWidth(80.4), clampChatColumnWidth(80.6), clampChatColumnWidth(700)], [40, 80, 81, 600])
})

// 8px per character; the conversation can fill 1004px (125.5 characters), the message box
// 1012px (126.5 characters).
const PANEL = { chPx: 8, roomPx: 1004, panelPx: 1012 }

test('dragging an edge outwards by N px widens the column by 2N, either side', () => {
    // 20px outwards = 40px wider = 5 characters.
    assert.equal(chatColumnDragWidth(80, 20, 'right', PANEL), 85)
    assert.equal(chatColumnDragWidth(80, -20, 'left', PANEL), 85)
    assert.equal(chatColumnDragWidth(80, -20, 'right', PANEL), 75)
    assert.equal(chatColumnDragWidth(80, 20, 'left', PANEL), 75)
    assert.equal(chatColumnDragWidth(80, 1, 'right', PANEL), 80)
    assert.equal(chatColumnDragWidth(80, -10_000, 'right', PANEL), 40)
    assert.equal(chatColumnDragWidth(80, 50, 'right', { ...PANEL, chPx: 0 }), 80)
})

test('a drag stops at the panel, at a whole character count that fills it', () => {
    // 125 characters leave 4px; from the next one on, the whole panel is filled.
    assert.equal(chatColumnDragWidth(80, 180, 'right', PANEL), 125)
    assert.equal(chatColumnDragWidth(80, 184, 'right', PANEL), 127)
    assert.equal(chatColumnDragWidth(80, -10_000, 'left', PANEL), 127)
    // The pointer at the panel's edge fills it, even if the handle was grabbed off the column.
    assert.equal(chatColumnDragWidth(80, 174, 'right', PANEL, true), 127)
    // A panel wider than the range stops at the range.
    assert.equal(chatColumnDragWidth(80, 10_000, 'right', { chPx: 8, roomPx: 6000, panelPx: 6000 }), 600)
})

test('a drag from a set width larger than the panel starts at the width shown', () => {
    assert.equal(chatColumnDragWidth(300, -20, 'right', PANEL), 121)
    assert.equal(chatColumnDragWidth(300, 20, 'left', PANEL), 121)
    // Nothing changes on screen: the set width is kept.
    assert.equal(chatColumnDragWidth(300, 0, 'right', PANEL), 300)
    assert.equal(chatColumnDragWidth(300, -1, 'right', PANEL), 300)
    assert.equal(chatColumnDragWidth(300, 50, 'right', PANEL, true), 300)
})

test('an arrow key moves the focused edge by one step', () => {
    assert.equal(CHAT_COLUMN_KEY_STEP, 5)
    assert.equal(chatColumnKeyWidth(80, 'ArrowRight', 'right', PANEL), 85)
    assert.equal(chatColumnKeyWidth(80, 'ArrowLeft', 'right', PANEL), 75)
    assert.equal(chatColumnKeyWidth(80, 'ArrowLeft', 'left', PANEL), 85)
    assert.equal(chatColumnKeyWidth(80, 'ArrowRight', 'left', PANEL), 75)
    assert.equal(chatColumnKeyWidth(42, 'ArrowLeft', 'right', PANEL), 40)
    assert.equal(chatColumnKeyWidth(80, 'ArrowUp', 'right', PANEL), null)
})

test('arrow keys start from the width shown and stop at the panel', () => {
    assert.equal(chatColumnKeyWidth(123, 'ArrowRight', 'right', PANEL), 127)
    assert.equal(chatColumnKeyWidth(300, 'ArrowRight', 'right', PANEL), 300)
    assert.equal(chatColumnKeyWidth(300, 'ArrowLeft', 'right', PANEL), 121)
})
