import { getParsedContent } from '../../utils/parsedContent.js'
import { agentMessageText } from './canonical.js'

export const EMPTY_ASYNC_MESSAGES = Object.freeze([])
const asyncMessageRecords = new WeakMap()

/** The two rollout records for one delivery use the same Codex call ID. */
export function readCodexAsyncMessage(item) {
    const id = item.async_message_id
    if (!id) return null
    const source = item.async_message_source
    const data = getParsedContent(item)
    if (!data) return null
    if (asyncMessageRecords.has(data)) return asyncMessageRecords.get(data)
    let text
    if (source === 'delivery') {
        text = agentMessageText(data)
    } else if (source === 'call') {
        const args = data?.payload?.arguments
        try {
            text = (typeof args === 'string' ? JSON.parse(args) : args)?.message
        } catch {
            // A matching canonical delivery can still supply the text.
        }
    }
    const message = typeof text === 'string' && text.trim() ? { id, text, source, line_num: item.line_num } : null
    asyncMessageRecords.set(data, message)
    return message
}

/** Join only sparse deliveries. A stale HTTP snapshot cannot replace a live delivery. */
export function mergeCodexAsyncMessages(previous, incoming) {
    if (!incoming?.length) return previous
    const byId = new Map(previous.map(message => [message.id, message]))
    let changed = false
    for (const message of incoming) {
        if (!message?.id || typeof message.text !== 'string' || !message.text.trim()
            || !Number.isSafeInteger(message.line_num) || message.line_num < 1
            || (message.source !== 'call' && message.source !== 'delivery')) continue
        const existing = byId.get(message.id)
        if (!existing) {
            byId.set(message.id, message)
            changed = true
            continue
        }
        const preferred = message.source === 'delivery' && existing.source === 'call' ? message : existing
        const line_num = Math.min(existing.line_num, message.line_num)
        if (preferred !== existing || line_num !== existing.line_num) {
            byId.set(message.id, { ...preferred, line_num })
            changed = true
        }
    }
    return changed ? [...byId.values()].sort((a, b) => a.line_num - b.line_num) : previous
}

const fallbackPayloads = new WeakMap()

/** Adapt a call-only or unloaded row to the ordinary Codex assistant renderer. */
export function asyncMessagePayload(anchor, text) {
    const cached = fallbackPayloads.get(anchor)
    if (cached?.text === text) return cached.payload
    const payload = {
        type: 'event_msg',
        payload: {
            type: 'item_completed',
            item: {
                type: 'AgentMessage', id: anchor.async_message_id, delivery: 'async',
                content: [{ type: 'Text', text }],
            },
        },
    }
    fallbackPayloads.set(anchor, { text, payload })
    return payload
}
