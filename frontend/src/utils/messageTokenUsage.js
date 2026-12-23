import { DISPLAY_LEVEL } from '../constants.js'

const messageLabels = new Map([
    ['api_call', 'session.messageTokens.apiCall'],
    ['message_output', 'session.messageTokens.messageOutput'],
])

function isCount(total) {
    return Number.isSafeInteger(total) && total >= 0
}

function count(value) {
    return isCount(value) ? value : null
}

function normalizeBreakdown(breakdown) {
    const output = count(breakdown?.output)
    const reasoning = count(breakdown?.reasoning)
    return {
        new_input: count(breakdown?.new_input),
        cached_input: count(breakdown?.cached_input),
        output,
        reasoning: output !== null && reasoning !== null && reasoning <= output ? reasoning : null,
    }
}

export function messageTokenUsage(usage) {
    const messageLabel = messageLabels.get(usage?.message?.kind)
    const messageTotal = messageLabel ? count(usage.message.total) : null
    const sinceUser = usage?.since_user
    const sinceTotal = count(sinceUser?.total)
    if (messageTotal === null && sinceTotal === null) return null
    const messageBreakdown = usage.message?.kind === 'message_output'
        ? normalizeBreakdown({ output: messageTotal })
        : normalizeBreakdown(messageTotal === null ? null : usage.message.breakdown)
    return [
        {
            scope: 'message', label: messageLabel ?? 'session.messageTokens.message',
            total: messageTotal, breakdown: messageBreakdown,
        },
        {
            scope: 'since-user',
            label: sinceTotal !== null && sinceUser.status !== 'complete'
                ? 'session.messageTokens.sinceUserPartial'
                : 'session.messageTokens.sinceUser',
            total: sinceTotal, breakdown: normalizeBreakdown(sinceTotal === null ? null : sinceUser.breakdown),
        },
    ]
}

// A range or gap response can have been serialized before a live update to
// the same assistant row. The provider report line orders cumulative facts.
export function latestMessageTokenUsage(current, incoming) {
    if (current == null) return incoming
    if (incoming == null) return current
    const earlier = current.since_user
    const next = incoming.since_user
    const currentLine = earlier?.reported_through_line ?? -1
    const incomingLine = next?.reported_through_line ?? -1
    const richerSinceUser = incomingLine === currentLine && earlier?.total === next?.total
        && earlier?.breakdown == null && next?.breakdown != null
    const sinceUser = incomingLine > currentLine || richerSinceUser
        ? next : earlier
    const currentMessage = current.message
    const nextMessage = incoming.message
    const sameMessage = currentMessage?.kind === nextMessage?.kind && currentMessage?.total === nextMessage?.total
        && currentMessage?.id === nextMessage?.id
    const message = currentMessage ?? nextMessage
    const messageWithBreakdown = sameMessage && message?.breakdown == null && nextMessage?.breakdown != null
        ? nextMessage : message
    if (sinceUser === earlier && messageWithBreakdown === currentMessage) return current
    if (sinceUser === next && messageWithBreakdown === nextMessage) return incoming
    return { ...current, message: messageWithBreakdown, since_user: sinceUser }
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
