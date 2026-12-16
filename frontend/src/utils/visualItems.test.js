// Run with: node --test src/utils/visualItems.test.js (from the frontend dir)
import test from 'node:test'
import assert from 'node:assert/strict'

import { DISPLAY_LEVEL, DISPLAY_MODE, SYNTHETIC_ITEM } from '../constants.js'
import { getParsedContent } from './parsedContent.js'
import { computeVisualItems, makeBackgroundWorkStatusItem, markLiveTimestampAnchor, visualItemEqual } from './visualItems.js'

function makeItem(lineNum, displayLevel, groupHead = null) {
    return {
        line_num: lineNum,
        content: JSON.stringify({
            type: 'assistant',
            message: { content: [{ type: 'thinking', thinking: 'Working…' }] },
        }),
        kind: displayLevel === DISPLAY_LEVEL.ALWAYS ? 'assistant_message' : 'content_items',
        display_level: displayLevel,
        group_head: groupHead,
        group_tail: null,
    }
}

test('simplified visual items identify every externally grouped item', () => {
    const items = [
        makeItem(1, DISPLAY_LEVEL.COLLAPSIBLE, 1),
        makeItem(2, DISPLAY_LEVEL.COLLAPSIBLE, 1),
        makeItem(3, DISPLAY_LEVEL.ALWAYS),
    ]

    const visualItems = computeVisualItems(items, DISPLAY_MODE.SIMPLIFIED, [1])

    assert.deepEqual(
        visualItems.map(item => [item.lineNum, item.externallyGrouped]),
        [[1, true], [2, true], [3, false]],
    )
    assert.equal(visualItems[0].isGroupHead, true)
})

test('background work status item: none without lines', () => {
    assert.equal(makeBackgroundWorkStatusItem([], { kind: 'assistant_message' }), null)
    assert.equal(makeBackgroundWorkStatusItem(null, null), null)
})

test('background work status item: synthetic, last-row flags, lines in parsed content', () => {
    const lines = [{ kind: 'shells', text: '1 background shell still running' }]
    const item = makeBackgroundWorkStatusItem(lines, { kind: 'assistant_message', isBlockEnd: true })

    assert.equal(item.lineNum, SYNTHETIC_ITEM.BACKGROUND_WORK_STATUS.lineNum)
    assert.equal(item.syntheticKind, SYNTHETIC_ITEM.BACKGROUND_WORK_STATUS.kind)
    assert.equal(item.isBlockStart, false)
    assert.equal(item.isBlockEnd, true)
    assert.deepEqual(getParsedContent(item).lines, lines)

    // Right after a user message (or with nothing above), it opens its own card.
    assert.equal(makeBackgroundWorkStatusItem(lines, { kind: 'user_message' }).isBlockStart, true)
    assert.equal(makeBackgroundWorkStatusItem(lines, null).isBlockStart, true)
})

test('background work status item: the stabilizer sees a count change', () => {
    const one = [{ kind: 'shells', text: '1 background shell still running' }]
    const two = [{ kind: 'shells', text: '2 background shells still running' }]
    const previous = { kind: 'assistant_message' }

    assert.equal(visualItemEqual(makeBackgroundWorkStatusItem(one, previous), makeBackgroundWorkStatusItem(one, previous)), true)
    assert.equal(visualItemEqual(makeBackgroundWorkStatusItem(one, previous), makeBackgroundWorkStatusItem(two, previous)), false)
})

function vi(lineNum, kind = 'assistant_message', extra = {}) {
    return { lineNum, kind, isBlockStart: false, isBlockEnd: false, ...extra }
}

function anchors(items) {
    return items.filter(item => item.isLiveTimestampAnchor).map(item => item.lineNum)
}

test('live timestamp anchor: last real item before the working placeholder', () => {
    const working = SYNTHETIC_ITEM.WORKING_ASSISTANT_MESSAGE
    const items = [
        vi(1, 'user_message', { isBlockStart: true, isBlockEnd: true }),
        vi(2, 'assistant_message', { isBlockStart: true }),
        vi(3),
        vi(working.lineNum, 'assistant_message', { syntheticKind: working.kind, isBlockEnd: true }),
    ]
    markLiveTimestampAnchor(items)
    assert.deepEqual(anchors(items), [3])
})

test('live timestamp anchor: a streaming block carries the time', () => {
    const streaming = SYNTHETIC_ITEM.STREAMING_BLOCK
    const items = [
        vi(2, 'assistant_message', { isBlockStart: true }),
        vi(3, 'content_items', { isGroupHead: true, isExpanded: false }),
        vi(streaming.baseLineNum, 'assistant_message', { syntheticKind: streaming.kind, isBlockEnd: true }),
    ]
    markLiveTimestampAnchor(items)
    assert.deepEqual(anchors(items), [streaming.baseLineNum])
})

test('live timestamp anchor: skips collapsed group heads', () => {
    const working = SYNTHETIC_ITEM.WORKING_ASSISTANT_MESSAGE
    const items = [
        vi(2, 'assistant_message', { isBlockStart: true }),
        vi(3, 'content_items', { isGroupHead: true, isExpanded: false }),
        vi(working.lineNum, 'assistant_message', { syntheticKind: working.kind, isBlockEnd: true }),
    ]
    markLiveTimestampAnchor(items)
    assert.deepEqual(anchors(items), [2])
})

test('live timestamp anchor: an expanded group head can carry the time', () => {
    const working = SYNTHETIC_ITEM.WORKING_ASSISTANT_MESSAGE
    const items = [
        vi(2, 'assistant_message', { isBlockStart: true }),
        vi(3, 'content_items', { isGroupHead: true, isExpanded: true }),
        vi(working.lineNum, 'assistant_message', { syntheticKind: working.kind, isBlockEnd: true }),
    ]
    markLiveTimestampAnchor(items)
    assert.deepEqual(anchors(items), [3])
})

test('live timestamp anchor: never crosses the user message', () => {
    const starting = SYNTHETIC_ITEM.STARTING_ASSISTANT_MESSAGE
    const items = [
        vi(1, 'user_message', { isBlockStart: true, isBlockEnd: true }),
        vi(starting.lineNum, 'assistant_message', { syntheticKind: starting.kind, isBlockStart: true, isBlockEnd: true }),
    ]
    markLiveTimestampAnchor(items)
    assert.deepEqual(anchors(items), [])
})

test('live timestamp anchor: none when the block ends with a real item', () => {
    const items = [
        vi(2, 'assistant_message', { isBlockStart: true }),
        vi(3, 'assistant_message', { isBlockEnd: true }),
    ]
    markLiveTimestampAnchor(items)
    assert.deepEqual(anchors(items), [])
})

// Mid-turn bubbles sit between the live placeholders and the working row
// (docs/plans/2026-12-04-anchor-sent-message-design.md §A2).
const midTurnBubble = (lineNum, extra = {}) => vi(lineNum, 'user_message', { syntheticKind: SYNTHETIC_ITEM.MID_TURN_USER_MESSAGE.kind, ...extra })

test('live timestamp anchor skips trailing mid-turn bubbles and the working row', () => {
    const { STREAMING_BLOCK: streaming, WORKING_ASSISTANT_MESSAGE: working } = SYNTHETIC_ITEM
    const items = [
        vi(5, 'assistant_message', { isBlockStart: true }),
        vi(streaming.baseLineNum, 'assistant_message', { syntheticKind: streaming.kind, isBlockEnd: true }),
        midTurnBubble(-2001, { isBlockStart: true }),
        midTurnBubble(-2002, { isBlockEnd: true }),
        vi(working.lineNum, 'assistant_message', { syntheticKind: working.kind, isBlockStart: true, isBlockEnd: true }),
    ]
    markLiveTimestampAnchor(items)
    assert.deepEqual(anchors(items), [streaming.baseLineNum])
})

test('live timestamp anchor skips a trailing bubble when the working row is hidden', () => {
    const streaming = SYNTHETIC_ITEM.STREAMING_BLOCK
    const items = [
        vi(5, 'assistant_message', { isBlockStart: true }),
        vi(streaming.baseLineNum, 'assistant_message', { syntheticKind: streaming.kind, isBlockEnd: true }),
        midTurnBubble(-2001, { isBlockStart: true, isBlockEnd: true }),
    ]
    markLiveTimestampAnchor(items)
    assert.deepEqual(anchors(items), [streaming.baseLineNum])
})

test('live timestamp anchor: none when a real item precedes the trailing bubbles', () => {
    const working = SYNTHETIC_ITEM.WORKING_ASSISTANT_MESSAGE
    const items = [
        vi(4, 'assistant_message', { isBlockStart: true }),
        vi(5, 'content_items', { isBlockEnd: true }),
        midTurnBubble(-2001, { isBlockStart: true, isBlockEnd: true }),
        vi(working.lineNum, 'assistant_message', { syntheticKind: working.kind, isBlockStart: true, isBlockEnd: true }),
    ]
    markLiveTimestampAnchor(items)
    assert.deepEqual(anchors(items), [])
})

test('idle bubble before the working row keeps today\'s result', () => {
    const { OPTIMISTIC_USER_MESSAGE: optimistic, WORKING_ASSISTANT_MESSAGE: working } = SYNTHETIC_ITEM
    const items = [
        vi(5, 'assistant_message', { isBlockStart: true, isBlockEnd: true }),
        vi(optimistic.lineNum, 'user_message', { syntheticKind: optimistic.kind, isBlockStart: true, isBlockEnd: true }),
        vi(working.lineNum, 'assistant_message', { syntheticKind: working.kind, isBlockStart: true, isBlockEnd: true }),
    ]
    markLiveTimestampAnchor(items)
    assert.deepEqual(anchors(items), [])
})

test('both providers expose tool-interleaved output from transcript metadata alone', () => {
    for (const claude of [true, false]) {
        const row = (line_num, kind, model_output, group_head = null) => ({
            line_num, kind, model_output, group_head, group_tail: null, content: null,
            display_level: group_head == null ? DISPLAY_LEVEL.ALWAYS : DISPLAY_LEVEL.COLLAPSIBLE,
        })
        const rows = [
            row(1, 'user_message', 0),
            row(2, 'assistant_message', claude ? 1 : 9),
            row(3, claude ? 'content_items' : 'tool_use', claude ? 4 : 0, 3),
            row(4, claude ? 'content_items' : 'reasoning', claude ? 2 : 0, 3),
            row(5, 'assistant_message', claude ? 1 : 9),
            row(6, claude ? 'content_items' : 'tool_use', claude ? 4 : 0, 6),
            row(7, 'assistant_message', 17),
        ]
        for (const mode of Object.values(DISPLAY_MODE)) {
            const visible = computeVisualItems(rows, mode)
            assert.deepEqual(visible.filter(item => item.commentary).map(item => item.lineNum), [2, 5])
            assert.ok(visible.some(item => item.lineNum === 4), `${mode} exposes thinking`)
            assert.ok(visible.some(item => item.lineNum === 7 && !item.commentary), `${mode} retains the final reply`)
            assert.equal(visible.find(item => item.lineNum === 4).outputOnly || false,
                mode === DISPLAY_MODE.CONVERSATION || mode === DISPLAY_MODE.SIMPLIFIED)
        }
    }
})

test('live text and thinking rows survive filtering and are replaced by completed output', () => {
    const line = (line_num, kind, model_output, display_level = DISPLAY_LEVEL.ALWAYS) =>
        ({ line_num, kind, model_output, display_level, group_head: null })
    const items = [line(1, 'user_message', 0), line(2, 'assistant_message', 1)]
    for (const type of ['thinking', 'text']) {
        const stream = {
            ...line(SYNTHETIC_ITEM.STREAMING_BLOCK.baseLineNum, 'assistant_message', 0, DISPLAY_LEVEL.COLLAPSIBLE),
            syntheticKind: SYNTHETIC_ITEM.STREAMING_BLOCK.kind,
            group_head: SYNTHETIC_ITEM.STREAMING_BLOCK.baseLineNum,
            content: JSON.stringify({ message: { content: [{ type }] } }),
        }
        for (const mode of Object.values(DISPLAY_MODE)) {
            const running = computeVisualItems([...items, stream], mode, [], true)
            assert.equal(running.at(-1).lineNum, stream.line_num)
            assert.equal(running.at(-1).commentary || false, type === 'text')
            assert.equal(running.find(item => item.lineNum === 2).commentary, true)
        }
    }
    const completed = computeVisualItems([...items, line(3, 'tool_use', 0), line(4, 'assistant_message', 17)],
        DISPLAY_MODE.CONVERSATION)
    assert.deepEqual(completed.map(item => item.lineNum), [1, 2, 4])
    assert.equal(completed.find(item => item.lineNum === 2).commentary, true)
})
