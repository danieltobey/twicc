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

/** Merge only server evidence. An older HTTP result cannot undo a live resolution. */
export function mergeCodexAsyncPinEvidence(previous, messages = [], replyItems = [], resolvedCallId = null) {
    let next = previous
    function update(id, evidence) {
        if (next === previous) next = new Map(previous)
        next.set(id, evidence)
    }
    for (const message of messages) {
        if (typeof message?.id !== 'string' || !message.id || typeof message.pin_eligible !== 'boolean'
            || !Number.isSafeInteger(message.line_num) || message.line_num < 1) continue
        const before = next?.get(message.id)
        const earlier = before?.line == null || message.line_num < before.line
        const sameLine = before?.line === message.line_num
        const line = earlier ? message.line_num : before.line
        const eligible = earlier ? message.pin_eligible : before.eligible && (!sameLine || message.pin_eligible)
        const resolved = !!(before?.resolved || message.resolved === true)
        if (before?.line !== line || before?.eligible !== eligible || before?.resolved !== resolved) {
            update(message.id, { ...before, line, eligible, resolved })
        }
    }
    for (const item of replyItems) {
        const id = item.async_message_reply_to
        if (typeof id !== 'string' || !id || !Number.isSafeInteger(item.line_num) || item.line_num < 1) continue
        const before = next?.get(id)
        if (item.line_num > (before?.replyLine ?? 0)) update(id, { ...before, replyLine: item.line_num })
    }
    if (typeof resolvedCallId === 'string' && resolvedCallId.trim()) {
        const before = next?.get(resolvedCallId)
        if (!before?.resolved) update(resolvedCallId, { ...before, resolved: true })
    }
    return next
}

export function openCodexAsyncMessagePins(messages, evidence) {
    if (!evidence?.size) return EMPTY_ASYNC_MESSAGES
    return messages.filter(message => {
        const state = evidence.get(message.id)
        return state?.eligible === true && state.line === message.line_num
            && !state.resolved && !(state.replyLine > state.line)
    })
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
