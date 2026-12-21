import { userMessageText } from '../providers/codex/canonical.js'

// Mirrors parent and child attribution in cli/_drop_request/sender_header.py.
// The marker owns the first line. A quotation, code block or incidental mention
// of the marker in user input must keep normal user presentation.
const senderHeader = /^:: message from your (spawned|parent) session (`([^`\r\n]+)`(?: \("\*\*([^\r\n]*)\*\*"\))?)(?:\r?\n|$)/

export function spawnedSessionSenderSuffix(line) {
    const match = senderHeader.exec(line)
    return match?.[1] === 'spawned' ? match[2] : null
}

// The scroller and the message component both read this. Their parsed input is
// shared and immutable, so classification costs one check per loaded message.
const senderByContent = new WeakMap()

function sessionSender(data) {
    if (!data || typeof data !== 'object') return null
    if (!senderByContent.has(data)) {
        const content = data.message?.content
        const text = Array.isArray(content)
            ? content.find(block => block?.type === 'text' && typeof block.text === 'string' && block.text.trim())?.text
            : typeof content === 'string' ? content : userMessageText(data)
        const match = typeof text === 'string' ? senderHeader.exec(text) : null
        senderByContent.set(data, match ? {
            isChild: match[1] === 'spawned',
            name: match[4]?.replace(/\\([\\`*_\[\]])/g, '$1') || match[3],
        } : null)
    }
    return senderByContent.get(data)
}

export function isSpawnedSessionReport(data) {
    return sessionSender(data)?.isChild === true
}

export function getRoutedSessionSender(data) {
    return sessionSender(data)?.name ?? null
}
