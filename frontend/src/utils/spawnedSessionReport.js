import { userMessageText } from '../providers/codex/canonical.js'

// Mirrors the child-to-parent relation in cli/_drop_request/sender_header.py.
// The marker owns the first line. A quotation, code block or incidental mention
// of the marker in user input must keep normal user presentation.
const childSenderHeader = /^:: message from your spawned session (`[^`\r\n]+`(?: \("\*\*[^\r\n]*\*\*"\))?)(?:\r?\n|$)/

export function spawnedSessionSenderSuffix(line) {
    return childSenderHeader.exec(line)?.[1] ?? null
}

// The scroller and the message component both read this. Their parsed input is
// shared and immutable, so classification costs one check per loaded message.
const isReportByContent = new WeakMap()

export function isSpawnedSessionReport(data) {
    if (!data || typeof data !== 'object') return false
    let result = isReportByContent.get(data)
    if (result === undefined) {
        const content = data.message?.content
        const text = Array.isArray(content)
            ? content.find(block => block?.type === 'text' && typeof block.text === 'string' && block.text.trim())?.text
            : typeof content === 'string' ? content : userMessageText(data)
        result = typeof text === 'string' && childSenderHeader.test(text)
        isReportByContent.set(data, result)
    }
    return result
}
