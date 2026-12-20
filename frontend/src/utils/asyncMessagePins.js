import { reactive } from 'vue'

const STORAGE_PREFIX = 'twicc-async-message-pins:'

function readClearedIds(storage, key) {
    try {
        const ids = JSON.parse(storage?.getItem(key) ?? '[]')
        return Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : []
    } catch {
        return []
    }
}

// The messages come from session history. Persist only which IDs were cleared,
// so dismissals survive reload without storing another copy of the messages.
export function createAsyncMessagePinState(getStorage = () => globalThis.window?.localStorage) {
    const bySession = reactive(new Map())

    function clearedFor(sessionId) {
        if (!bySession.has(sessionId)) {
            let ids = []
            try {
                ids = readClearedIds(getStorage(), STORAGE_PREFIX + sessionId)
            } catch { /* Browser storage is optional. */ }
            bySession.set(sessionId, new Set(ids))
        }
        return bySession.get(sessionId)
    }

    return {
        visible(sessionId, messages) {
            if (!messages?.length) return []
            const cleared = clearedFor(sessionId)
            return messages.filter(message => !cleared.has(message.id))
        },
        clear(sessionId, messageId) {
            if (!sessionId || !messageId) return
            const cleared = clearedFor(sessionId)
            if (cleared.has(messageId)) return
            cleared.add(messageId)
            try {
                // Merge previous writes from other tabs before replacing the saved set.
                const storage = getStorage()
                const key = STORAGE_PREFIX + sessionId
                for (const id of readClearedIds(storage, key)) cleared.add(id)
                storage?.setItem(key, JSON.stringify([...cleared]))
            } catch { /* Keep the dismissal for this page if storage is unavailable. */ }
        },
    }
}

export const asyncMessagePins = createAsyncMessagePinState()

// The quoted context travels in the ordinary user message. This also lets the
// agent distinguish two identical prompts with different call IDs.
export function formatAsyncMessageReply(message, reply) {
    const quote = message.text.split(/\r?\n/).map(line => `> ${line}`).join('\n')
    return `Replying to your asynchronous message (${message.id}):\n\n${quote}\n\n${reply}`
}
