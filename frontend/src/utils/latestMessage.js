import { i18n } from '../i18n/index.js'

// The session's latest user message or assistant text (plain, at most 300 characters, computed by
// the backend), or '' when it has none (a draft, an empty session).
export function getLatestMessagePreview(session) {
    return session?.latest_message_preview || ''
}

// Only user messages need an author label in the preview.
export function getLatestMessageAuthor(session) {
    return session?.latest_message_role === 'user'
        ? i18n.global.t('session.list.latestMessage.you')
        : ''
}
