import test from 'node:test'
import assert from 'node:assert/strict'

import { isEndKeyJump, latestReplyStartLineNum } from './endKeyJump.js'

const key = (extra = {}) => ({ key: 'End', ...extra })
const on = { enabled: true }

test('End jumps from an empty box', () => {
    assert.equal(isEndKeyJump(key(), { ...on, value: '' }), true)
})

test('End jumps with the caret at the very end and no selection', () => {
    assert.equal(isEndKeyJump(key(), { ...on, value: 'abc', selectionStart: 3, selectionEnd: 3 }), true)
})

test('End behaves as usual with the caret inside the text or a selection', () => {
    assert.equal(isEndKeyJump(key(), { ...on, value: 'abc', selectionStart: 1, selectionEnd: 1 }), false)
    assert.equal(isEndKeyJump(key(), { ...on, value: 'abc', selectionStart: 0, selectionEnd: 3 }), false)
    assert.equal(isEndKeyJump(key(), { ...on, value: 'abc', selectionStart: 2, selectionEnd: 3 }), false)
})

test('End does not jump when off, with a modifier, composing or with a picker open', () => {
    assert.equal(isEndKeyJump(key(), { value: '' }), false)
    for (const mod of ['shiftKey', 'ctrlKey', 'altKey', 'metaKey']) {
        assert.equal(isEndKeyJump(key({ [mod]: true }), { ...on, value: '' }), false)
    }
    assert.equal(isEndKeyJump(key({ isComposing: true }), { ...on, value: '' }), false)
    assert.equal(isEndKeyJump(key({ keyCode: 229 }), { ...on, value: '' }), false)
    assert.equal(isEndKeyJump(key(), { ...on, value: '', pickerOpen: true }), false)
    assert.equal(isEndKeyJump({ key: 'Home' }, { ...on, value: '' }), false)
})

const user = n => ({ lineNum: n, kind: 'user_message' })
const text = (n, extra = {}) => ({ lineNum: n, kind: 'assistant_message', ...extra })
const tool = n => ({ lineNum: n, kind: 'tool_use' })

test('latest reply: no assistant text gives null', () => {
    assert.equal(latestReplyStartLineNum([user(1), tool(2)]), null)
    assert.equal(latestReplyStartLineNum([]), null)
    assert.equal(latestReplyStartLineNum(null), null)
})

test('latest reply: the last text block, not an earlier one or the user message', () => {
    const rows = [user(1), text(2), user(3), text(4), tool(5), text(6), user(7)]
    assert.equal(latestReplyStartLineNum(rows), 6)
})

test('latest reply: consecutive text rows form one block', () => {
    const rows = [user(1), text(2), text(3), text(4)]
    assert.equal(latestReplyStartLineNum(rows), 2)
})

test('latest reply: a tool call splits the block', () => {
    const rows = [user(1), text(2), tool(3), text(4), text(5)]
    assert.equal(latestReplyStartLineNum(rows), 4)
})

test('latest reply: a tool prefix in the row stops the walk at that row', () => {
    const rows = [user(1), text(2), text(3, { hasToolPrefix: true }), text(4)]
    assert.equal(latestReplyStartLineNum(rows), 3)
    assert.equal(latestReplyStartLineNum([user(1), text(2), text(3, { hasToolPrefix: true })]), 3)
})

test('latest reply: session events and day separators do not split a block', () => {
    const rows = [user(1), text(2), { lineNum: 3, isSessionEvent: true }, { lineNum: 'd', isDaySeparator: true }, text(4)]
    assert.equal(latestReplyStartLineNum(rows), 2)
})
