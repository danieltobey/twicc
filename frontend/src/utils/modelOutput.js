import { DISPLAY_LEVEL, SYNTHETIC_ITEM } from '../constants.js'
import { getParsedContent } from './parsedContent.js'

// Mirrors ModelOutput in src/twicc/core/enums.py.
const TEXT = 1
const THINKING = 2
const TOOL = 4
const INTERMEDIATE = 8
const FINAL = 16

// Claude can put the tool call and its stop reason on a separate line. Legacy
// Codex records can also lack phase. Walk backward to recognise text before
// a tool boundary using only the metadata already loaded for the transcript.
export function modelOutputRows(items, isAssistantTurn) {
    const rows = new Map()
    let toolFollows = false
    let inActiveTurn = isAssistantTurn

    for (let index = items.length - 1; index >= 0; index--) {
        const item = items[index]
        if (item.kind === 'user_message') {
            toolFollows = false
            inActiveTurn = false
            continue
        }
        if (item.display_level === DISPLAY_LEVEL.DEBUG_ONLY) continue
        if (item.syntheticKind === SYNTHETIC_ITEM.STREAMING_BLOCK.kind) {
            const thinking = getParsedContent(item)?.message?.content?.[0]?.type === 'thinking'
            rows.set(item.line_num, thinking ? { thinkingOnly: true } : { commentary: true })
            continue
        }
        const flags = item.model_output ?? 0
        const hasText = (flags & TEXT) !== 0
        const thinking = item.kind === 'reasoning' || (flags & THINKING) !== 0
        const tool = item.kind === 'tool_use' || (flags & TOOL) !== 0
        const final = (flags & FINAL) !== 0
        const commentary = hasText && !final && ((flags & INTERMEDIATE) !== 0 || tool || toolFollows || inActiveTurn)
        if (commentary || thinking || (inActiveTurn && final)) {
            rows.set(item.line_num, { commentary, final, thinkingOnly: thinking && !hasText && !tool })
        }
        if (final) toolFollows = false
        if (tool) toolFollows = true
    }
    return rows
}
