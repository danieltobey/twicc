import { i18n } from '../i18n/index.js'

// The session's latest user message or assistant text (plain, at most 300 characters, computed by
// the backend), or '' when it has none (a draft, an empty session).
export function getLatestMessagePreview(session) {
    return session?.latest_message_preview || ''
}

export function getLatestMessageAuthor(session) {
    const { t } = i18n.global
    switch (session?.latest_message_role) {
        case 'user': return t('session.list.latestMessage.you')
        case 'subagent': return t('session.list.latestMessage.subagent')
        case 'agent': return t('session.list.latestMessage.agent')
        default: return ''
    }
}
