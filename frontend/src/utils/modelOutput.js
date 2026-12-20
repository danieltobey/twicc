import { DISPLAY_LEVEL, SYNTHETIC_ITEM } from '../constants.js'
import { getParsedContent } from './parsedContent.js'

// Mirrors ModelOutput in src/twicc/core/enums.py.
const TEXT = 1
const THINKING = 2
const TOOL = 4
const INTERMEDIATE = 8
const FINAL = 16
const COUNTS_KNOWN = 32
const TEXT_UNIT = 2 ** 6
const BLOCK_COUNT_BASE = 2 ** 23
const TOOL_UNIT = TEXT_UNIT * BLOCK_COUNT_BASE
export const AGENT_MESSAGE_OUTPUT = 2 ** 52
export const STREAM_FINAL_OUTPUT = FINAL

export function isAgentMessageRow(item) {
    return (item.model_output ?? 0) >= AGENT_MESSAGE_OUTPUT
}

export function isUserMessageBoundary(item) {
    return item.kind === 'user_message' && !isAgentMessageRow(item)
}

// Claude can put the tool call and its stop reason on a separate line. Legacy
// Codex records can also lack phase. Walk backward to recognise text before
// a tool boundary using only the metadata already loaded for the transcript.
export function modelOutputRows(items, isAssistantTurn) {
    const rows = new Map()
    const asyncRows = new Map()
    let toolFollows = false
    let inActiveTurn = isAssistantTurn

    for (let index = items.length - 1; index >= 0; index--) {
        const item = items[index]
        if (item.async_message_id) {
            let pair = asyncRows.get(item.async_message_id)
            if (!pair) asyncRows.set(item.async_message_id, pair = {})
            pair[item.async_message_source] = item
            continue
        }
        if (isUserMessageBoundary(item)) {
            toolFollows = false
            inActiveTurn = false
            continue
        }
        if (item.display_level === DISPLAY_LEVEL.DEBUG_ONLY) continue
        const flags = item.model_output ?? 0
        if (isAgentMessageRow(item)) {
            rows.set(item.line_num, { agentMessage: true })
            continue
        }
        if (item.syntheticKind === SYNTHETIC_ITEM.STREAMING_BLOCK.kind) {
            const thinking = getParsedContent(item)?.message?.content?.[0]?.type === 'thinking'
            const final = (flags & FINAL) !== 0
            rows.set(item.line_num, { thinking, thinkingOnly: thinking, final, liveFinal: final, commentary: !thinking && !final })
            continue
        }
        const hasText = (flags & TEXT) !== 0
        const thinking = item.kind === 'reasoning' || (flags & THINKING) !== 0
        const tool = item.kind === 'tool_use' || (flags & TOOL) !== 0
        const final = (flags & FINAL) !== 0
        const commentary = hasText && !final && ((flags & INTERMEDIATE) !== 0 || tool || toolFollows || inActiveTurn)
        if (commentary || thinking || final) {
            rows.set(item.line_num, { commentary, final, liveFinal: final && inActiveTurn, thinking, thinkingOnly: thinking && !hasText && !tool })
        }
        if (final) toolFollows = false
        if (tool) toolFollows = true
    }
    return { rows, asyncRows }
}

export function modelOutputToolCount(item) {
    if (item.kind === 'tool_use') return 1
    const flags = item.model_output ?? 0
    if (!(flags & TOOL)) return 0
    if (flags & COUNTS_KNOWN) return 1 + Math.floor(flags / TOOL_UNIT) % BLOCK_COUNT_BASE
    return countLegacyBlocks(item, block => block?.type === 'tool_use')
}

export function modelOutputCommentaryCount(item) {
    const flags = item.model_output ?? 0
    if (flags & COUNTS_KNOWN) return 1 + Math.floor(flags / TEXT_UNIT) % BLOCK_COUNT_BASE
    if (item.syntheticKind === SYNTHETIC_ITEM.STREAMING_BLOCK.kind) return 1
    return countLegacyBlocks(item, block => block?.type === 'text' && !!block.text)
}

// A loaded legacy Claude line supplies its own counts while the metadata
// backfill runs. Unloaded legacy rows retain the single-entry flag estimate.
function countLegacyBlocks(item, includes) {
    const blocks = getParsedContent(item)?.message?.content
    if (!Array.isArray(blocks)) return 1
    let count = 0
    for (const block of blocks) if (includes(block)) count++
    return count || 1
}
