// Run with: node --test src/utils/visualItems.test.js (from the frontend dir)
import test from 'node:test'
import assert from 'node:assert/strict'

import { DISPLAY_LEVEL, DISPLAY_MODE, SYNTHETIC_ITEM } from '../constants.js'
import { agentMessageText } from '../providers/codex/canonical.js'
import { AGENT_MESSAGE_OUTPUT, isAgentMessageRow, modelOutputToolCount } from './modelOutput.js'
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
    assert.deepEqual(visualItems.filter(item => item.insideThinkingGroup).map(item => item.lineNum), [1, 2])
    assert.equal(computeVisualItems(items, DISPLAY_MODE.SIMPLIFIED, []).some(item => item.insideThinkingGroup), false)
    assert.equal(computeVisualItems(items, DISPLAY_MODE.NORMAL, [1]).some(item => item.insideThinkingGroup), false)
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

const outputRow = (line_num, kind, model_output, display_level = DISPLAY_LEVEL.ALWAYS, group_head = null) =>
    ({ line_num, kind, model_output, display_level, group_head, group_tail: null, content: null })
const compactModes = [DISPLAY_MODE.CONVERSATION, DISPLAY_MODE.SIMPLIFIED]

test('both providers show inline commentary while compact modes keep their tool visibility', () => {
    for (const claude of [true, false]) {
        const tool = (line, head) => outputRow(line, claude ? 'content_items' : 'tool_use',
            claude ? 4 : 0, DISPLAY_LEVEL.COLLAPSIBLE, head)
        const rows = [
            outputRow(1, 'user_message', 0),
            outputRow(2, 'assistant_message', claude ? 1 : 9),
            tool(3, 3),
            outputRow(4, claude ? 'content_items' : 'reasoning', claude ? 2 : 0, DISPLAY_LEVEL.COLLAPSIBLE, 3),
            outputRow(5, 'assistant_message', claude ? 1 : 9),
            tool(6, 6),
            outputRow(7, 'assistant_message', 17),
        ]
        for (const mode of compactModes) {
            const closed = computeVisualItems(rows, mode)
            const simplified = mode === DISPLAY_MODE.SIMPLIFIED
            assert.deepEqual(closed.map(item => item.lineNum), simplified ? [1, 2, 3, 4, 5, 6, 7] : [1, 2, 4, 5, 7])
            assert.deepEqual(closed.filter(row => row.commentary).map(row => row.lineNum), [2, 5])
            assert.deepEqual(closed.filter(row => row.isGroupHead).map(row => [row.lineNum, row.groupSize, row.isExpanded]),
                simplified ? [[3, 1, false], [6, 1, false]] : [])
            assert.ok(!closed.find(row => row.lineNum === 4).isGroupHead, 'thinking stays separate')
            if (!simplified) assert.equal(closed[1].detailToggleFor, 1)
        }

        for (const [mode, blocks] of [[DISPLAY_MODE.NORMAL], [DISPLAY_MODE.DEBUG], [DISPLAY_MODE.CONVERSATION, new Set([1])]]) {
            const visible = computeVisualItems(rows, mode, [], false, blocks)
            assert.deepEqual(visible.filter(item => item.commentary).map(item => item.lineNum), [2, 5])
            assert.ok(visible.every(item => !item.isGroupHead))
            assert.ok(visible.some(item => item.lineNum === 7 && !item.commentary))
        }
    }
})

test('tool counts stay exact in Simplified and tool-only turns use Show Details in Conversation', () => {
    const user = outputRow(1, 'user_message', 0)
    const progress = outputRow(2, 'assistant_message', 1 | 8 | 32 | 64)
    const tools = outputRow(3, 'content_items', 4 + 32 + 39 * 2 ** 29, DISPLAY_LEVEL.COLLAPSIBLE, 3)
    const final = outputRow(4, 'assistant_message', 17)
    for (const mode of compactModes) {
        const rows = computeVisualItems([user, progress, tools, final], mode)
        assert.equal(rows[1].commentary, true)
        assert.equal(rows[1].isGroupHead, undefined)
        assert.equal(rows.find(row => row.lineNum === 3)?.groupSize, mode === DISPLAY_MODE.SIMPLIFIED ? 40 : undefined)
        const commentaryOnly = computeVisualItems([user, progress, final], mode)
        assert.equal(commentaryOnly[1].commentary, true)
        assert.equal(commentaryOnly.some(row => row.isGroupHead), false)

        const toolOnly = computeVisualItems([user, tools, final], mode)
        assert.equal(toolOnly[1].lineNum, mode === DISPLAY_MODE.CONVERSATION ? 4 : 3)
        if (mode === DISPLAY_MODE.SIMPLIFIED) assert.equal(toolOnly[1].groupSize, 40)
    }
    const legacy = { ...tools, model_output: 4, content: JSON.stringify({ message: { content: [
        { type: 'tool_use' }, { type: 'tool_use' }, { type: 'thinking' },
    ] } }) }
    assert.equal(computeVisualItems([user, progress, legacy, final], DISPLAY_MODE.SIMPLIFIED)[2].groupSize, 2)
})

test('live commentary is visible once, thinking stays visible, and explicit final text keeps normal contrast', () => {
    const { baseLineNum, kind } = SYNTHETIC_ITEM.STREAMING_BLOCK
    const stream = (type, flags = 0) => ({
        ...outputRow(baseLineNum, 'assistant_message', flags),
        syntheticKind: kind,
        content: JSON.stringify({ message: { content: [{ type }] } }),
    })
    const user = outputRow(1, 'user_message', 0)
    const progress = outputRow(2, 'assistant_message', 9)
    const tool = outputRow(3, 'tool_use', 0, DISPLAY_LEVEL.COLLAPSIBLE, 3)
    const settled = outputRow(4, 'assistant_message', 9)
    for (const mode of compactModes) {
        const live = computeVisualItems([user, progress, tool, stream('text')], mode, [], true)
        const toolLines = mode === DISPLAY_MODE.SIMPLIFIED ? [3] : []
        assert.deepEqual(live.map(item => item.lineNum), [1, 2, ...toolLines, baseLineNum])
        assert.equal(live.at(-1).commentary, true)
        const completed = computeVisualItems([user, progress, tool, settled], mode)
        assert.deepEqual(completed.map(item => item.lineNum), [1, 2, ...toolLines, 4])
        assert.deepEqual(completed.filter(row => row.commentary).map(row => row.lineNum), [2, 4])
        for (const otherStream of [stream('thinking'), stream('text', 16)]) {
            const running = computeVisualItems([user, progress, tool, otherStream], mode, [], true)
            assert.equal(running[1].commentary, true)
            assert.equal(running.at(-1).lineNum, baseLineNum)
            assert.ok(!running.at(-1).commentary)
        }
    }
})

test('a notice and commentary each separate nearby tool and agent groups', () => {
    const user = outputRow(1, 'user_message', 0)
    const rows = [user, outputRow(2, 'user_message', AGENT_MESSAGE_OUTPUT),
        outputRow(3, 'tool_use', 0, DISPLAY_LEVEL.COLLAPSIBLE, 3),
        outputRow(4, 'assistant_message', 9), outputRow(5, 'user_message', AGENT_MESSAGE_OUTPUT)]
    const result = computeVisualItems(rows, DISPLAY_MODE.SIMPLIFIED, [2], false, new Set(), [{ beforeLine: 3 }])
    assert.deepEqual(result.filter(item => item.isGroupHead).map(item => [item.lineNum, item.groupSize, item.agentMessageCount]),
        [[2, 0, 1], [3, 1, undefined], [5, 0, 1]])
    assert.deepEqual(result.map(item => item.lineNum), [1, 2, 3, 4, 5])
})

function asyncSource(line, id, source, text) {
    const record = source === 'call'
        ? { type: 'response_item', payload: { type: 'function_call', name: 'send_message_to_user_async',
            call_id: id, arguments: JSON.stringify({ message: text }) } }
        : { type: 'event_msg', payload: { type: 'item_completed', item: { type: 'AgentMessage', id,
            phase: 'final_answer', delivery: 'async', content: [{ type: 'Text', text }] } } }
    return { ...outputRow(line, 'assistant_message', 17), async_message_id: id, async_message_source: source,
        content: text == null ? null : JSON.stringify(record) }
}

test('Codex async deliveries stay in order in all modes and count neither as a tool nor as commentary', () => {
    const user = outputRow(1, 'user_message', 0)
    const before = outputRow(2, 'assistant_message', 9)
    const firstTool = outputRow(3, 'tool_use', 0, DISPLAY_LEVEL.COLLAPSIBLE, 3)
    const call = asyncSource(4, 'call_first', 'call', 'call text')
    const after = outputRow(5, 'assistant_message', 9)
    const secondTool = outputRow(6, 'tool_use', 0, DISPLAY_LEVEL.COLLAPSIBLE, 6)
    const delivery = asyncSource(7, 'call_first', 'delivery', 'delivered text')
    const identical = asyncSource(8, 'call_again', 'delivery', 'delivered text')
    const final = outputRow(9, 'assistant_message', 17)
    const source = [user, before, firstTool, call, after, secondTool, delivery, identical, final]
    for (const mode of Object.values(DISPLAY_MODE)) {
        const rows = computeVisualItems(source, mode, [], true)
        const messages = rows.filter(row => row.asyncMessageId)
        assert.deepEqual(messages.map(row => [row.lineNum, row.asyncMessageId, agentMessageText(getParsedContent(row))]),
            [[4, 'call_first', 'delivered text'], [8, 'call_again', 'delivered text']])
        assert.deepEqual(messages.map(row => row.contentLineNum), [7, 8])
        assert.ok(messages.every(row => !row.commentary && !row.externallyGrouped && !row.isGroupHead && row.kind === 'assistant_message'))
        assert.equal(rows.at(-1).lineNum, 9)
        if (compactModes.includes(mode)) {
            const simplified = mode === DISPLAY_MODE.SIMPLIFIED
            assert.deepEqual(rows.map(row => row.lineNum), simplified ? [1, 2, 3, 4, 5, 6, 8, 9] : [1, 2, 4, 5, 8, 9])
            assert.deepEqual(rows.filter(row => row.isGroupHead).map(row => [row.lineNum, row.groupSize]),
                simplified ? [[3, 1], [6, 1]] : [])
        }
    }
})

test('a lone call renders immediately and indexed canonical text replaces it at the same line', () => {
    const call = asyncSource(20, 'call_lone', 'call', 'call fallback')
    const delivery = asyncSource(24, 'call_lone', 'delivery', null)
    const projected = (items, asyncRecords) => computeVisualItems(items, DISPLAY_MODE.CONVERSATION, [], true, new Set(), [], asyncRecords)
    const [first] = projected([call])
    assert.equal(agentMessageText(getParsedContent(first)), 'call fallback')
    assert.equal(first.contentLineNum, null)
    assert.strictEqual(getParsedContent(projected([call])[0]), getParsedContent(first), 'unrelated updates reuse the fallback payload')
    const records = [{ id: 'call_lone', source: 'delivery', line_num: 20, text: 'hydrated delivery' }]
    const rows = projected([call, delivery], records)
    assert.deepEqual(rows.map(row => row.lineNum), [20])
    assert.equal(agentMessageText(getParsedContent(rows[0])), 'hydrated delivery')
    const [bodyless] = projected([asyncSource(20, 'call_lone', 'call', null), delivery], records)
    assert.equal(agentMessageText(getParsedContent(bodyless)), 'hydrated delivery')
})

test('agent exchanges group with tools and commentary without creating a user boundary', () => {
    const user = outputRow(1, 'user_message', 0)
    const send = outputRow(2, 'tool_use', 0, DISPLAY_LEVEL.COLLAPSIBLE, 2)
    const report = outputRow(3, 'user_message', AGENT_MESSAGE_OUTPUT)
    const progress = outputRow(4, 'assistant_message', 9)
    const otherTool = outputRow(5, 'tool_use', 0, DISPLAY_LEVEL.COLLAPSIBLE, 5)
    const question = asyncSource(6, 'call_human', 'delivery', 'Would you like this?')
    const reply = outputRow(7, 'user_message', AGENT_MESSAGE_OUTPUT)
    const genuine = outputRow(8, 'user_message', 0)
    const final = outputRow(9, 'assistant_message', 17)
    const source = [user, send, report, progress, otherTool, question, reply, genuine, final]
    for (const mode of compactModes) {
        const rows = computeVisualItems(source, mode)
        const simplified = mode === DISPLAY_MODE.SIMPLIFIED
        assert.deepEqual(rows.map(row => row.lineNum), simplified ? [1, 2, 4, 5, 6, 7, 8, 9] : [1, 2, 4, 6, 7, 8, 9])
        assert.deepEqual(rows.filter(row => row.isGroupHead).map(row =>
            [row.lineNum, row.groupSize, row.agentMessageCount, row.isExpanded]),
        simplified ? [[2, 1, 1, false], [5, 1, undefined, false], [7, 0, 1, false]] : [[2, 1, 1, false], [7, 0, 1, false]])
        const expanded = computeVisualItems(source, mode, [2, 7])
        assert.deepEqual(expanded.map(row => row.lineNum), simplified ? [1, 2, 3, 4, 5, 6, 7, 8, 9] : [1, 2, 3, 4, 6, 7, 8, 9])
        assert.deepEqual(expanded.filter(row => row.agentMessage).map(row => [row.lineNum, row.kind, row.externallyGrouped]),
            [[3, 'user_message', true], [7, 'user_message', true]])
    }
    for (const [mode, details] of [[DISPLAY_MODE.NORMAL], [DISPLAY_MODE.DEBUG], [DISPLAY_MODE.CONVERSATION, new Set([1])]]) {
        const rows = computeVisualItems(source, mode, [], false, details)
        assert.deepEqual(rows.filter(row => row.agentMessage).map(row => [row.lineNum, row.externallyGrouped]), [[3, false], [7, false]])
    }
})

test('agent flag leaves packed and legacy tool counts intact', () => {
    const fullCounts = outputRow(1, 'content_items', Number.MAX_SAFE_INTEGER)
    assert.ok(isAgentMessageRow(fullCounts))
    assert.equal(modelOutputToolCount(fullCounts), 2 ** 23)
    const legacy = { ...outputRow(2, 'content_items', AGENT_MESSAGE_OUTPUT + 4), content: JSON.stringify({
        message: { content: [{ type: 'tool_use' }, { type: 'tool_use' }] },
    }) }
    assert.equal(modelOutputToolCount(legacy), 2)
    assert.equal(modelOutputToolCount(outputRow(3, 'content_items', 4)), 1)
})

test('mixed Claude commentary leaves tool controls on both sides with stable external heads', () => {
    const foldable = DISPLAY_LEVEL.COLLAPSIBLE
    const [user, prefix, mixed, suffix, secondTool, final] = [
        outputRow(1, 'user_message', 0),
        { ...outputRow(2, 'content_items', 4, foldable, 2), group_tail: 3 },
        { ...outputRow(3, 'assistant_message', 1 | 2 | 4 | 8, DISPLAY_LEVEL.ALWAYS, 2), group_tail: 5 },
        { ...outputRow(4, 'content_items', 4, foldable, 3), group_tail: 5 },
        { ...outputRow(5, 'content_items', 4, foldable, 3), group_tail: 5 },
        outputRow(6, 'assistant_message', 17),
    ]
    const source = [user, prefix, mixed, suffix, secondTool, final]
    const rows = computeVisualItems(source, DISPLAY_MODE.SIMPLIFIED, [2])
    assert.deepEqual(rows.filter(row => row.isGroupHead).map(row => [row.lineNum, row.groupSize, row.isExpanded]), [[2, 1, true], [4, 2, false]])
    const middle = rows.find(row => row.lineNum === 3)
    assert.deepEqual([middle.commentary, middle.externallyGrouped, middle.groupHead, middle.groupTail], [true, false, null, null])
    assert.deepEqual(computeVisualItems(source, DISPLAY_MODE.SIMPLIFIED, [4]).map(row => row.lineNum), [1, 2, 3, 4, 5, 6])
    const conversation = computeVisualItems(source, DISPLAY_MODE.CONVERSATION)
    assert.deepEqual(conversation.map(row => row.lineNum), [1, 3, 6])
    assert.equal(conversation[1].outputOnly, true)
})
