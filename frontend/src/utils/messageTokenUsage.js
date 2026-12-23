import { DISPLAY_LEVEL } from '../constants.js'

const messageLabels = new Map([
    ['api_call', 'session.messageTokens.apiCall'],
    ['message_output', 'session.messageTokens.messageOutput'],
])

function isCount(total) {
    return Number.isSafeInteger(total) && total >= 0
}

export function messageTokenUsage(usage) {
    const messageLabel = messageLabels.get(usage?.message?.kind)
    const messageTotal = messageLabel && isCount(usage.message.total) ? usage.message.total : null
    const sinceUser = usage?.since_user
    const sinceTotal = isCount(sinceUser?.total) ? sinceUser.total : null
    if (messageTotal === null && sinceTotal === null) return null
    return {
        messageLabel: messageLabel ?? 'session.messageTokens.message',
        messageTotal,
        sinceLabel: sinceTotal !== null && sinceUser.status !== 'complete'
            ? 'session.messageTokens.sinceUserPartial'
            : 'session.messageTokens.sinceUser',
        sinceTotal,
    }
}

// A range or gap response can have been serialized before a live update to
// the same assistant row. The provider report line orders cumulative facts.
export function latestMessageTokenUsage(current, incoming) {
    if (current == null) return incoming
    if (incoming == null) return current
    const currentLine = current.since_user?.reported_through_line ?? -1
    const incomingLine = incoming.since_user?.reported_through_line ?? -1
    if (incomingLine > currentLine) return incoming
    if (incomingLine < currentLine) return current
    return current.message == null && incoming.message != null ? incoming : current
}

export function trackMessageTokenUsageAnchor(cursor, item) {
    if (item.line_num <= cursor.lineNum) return
    if (item.kind === 'user_message') {
        cursor.lineNum = item.line_num
        cursor.assistantLine = null
    } else if (item.kind === 'assistant_message' && item.display_level !== DISPLAY_LEVEL.DEBUG_ONLY) {
        cursor.lineNum = item.line_num
        cursor.assistantLine = item.line_num
    }
}
