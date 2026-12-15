/**
 * "End key jumps to the agent's latest message" (fork spec F22).
 *
 * Pure decisions for the composer: when a bare End jumps the chat, and which
 * row starts the agent's latest text block.
 */
import { isComposingKeyEvent } from './sendWithEnter.js'
import { endsAssistantTextBlock, isAssistantTextRow } from './chatBlocks.js'

/**
 * Whether a composer keydown is an End key that should jump to the latest reply.
 * It jumps from an empty box, or with the caret at the very end of the text and
 * nothing selected. Never with a modifier (Shift+End selects), during an IME
 * composition, or while a `/ $ ! @` picker is open.
 *
 * @param {KeyboardEvent} event
 * @param {{ enabled?: boolean, pickerOpen?: boolean, value?: string,
 *   selectionStart?: number, selectionEnd?: number }} [state]
 * @returns {boolean}
 */
export function isEndKeyJump(event, {
    enabled = false, pickerOpen = false, value = '', selectionStart = 0, selectionEnd = 0,
} = {}) {
    if (!enabled || pickerOpen || event.key !== 'End' || isComposingKeyEvent(event)) return false
    if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return false
    if (value.length === 0) return true
    return selectionStart === value.length && selectionEnd === value.length
}

/**
 * Line number of the row that starts the agent's latest text block: the last
 * assistant text, joined with the assistant text rows right before it that no
 * tool call or user message separates (same block notion as the chat navigation).
 * A user message after the reply does not hide it.
 *
 * @param {Array<Object>} rows - The visual rows, without the docked live row.
 * @returns {number|null} Null when the chat has no assistant text.
 */
export function latestReplyStartLineNum(rows) {
    if (!rows) return null
    let first = -1
    for (let i = rows.length - 1; i >= 0; i--) {
        if (rows[i] && isAssistantTextRow(rows[i])) { first = i; break }
    }
    if (first === -1) return null
    if (!rows[first].hasToolPrefix) {
        for (let i = first - 1; i >= 0; i--) {
            const row = rows[i]
            if (!row || row.isSessionEvent || row.isDaySeparator) continue
            if (row.kind === 'user_message' || endsAssistantTextBlock(row)) break
            if (isAssistantTextRow(row)) first = i
            if (row.hasToolPrefix) break
        }
    }
    return rows[first].lineNum
}
