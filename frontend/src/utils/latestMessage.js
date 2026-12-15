import { i18n } from '../i18n/index.js'

// The session's latest user message or assistant text (plain, at most 300 characters, computed by
// the backend), or '' when it has none (a draft, an empty session).
export function getLatestMessagePreview(session) {
    return session?.latest_message_preview || ''
}

// Who wrote the latest message: "You:" for the user, "<provider>:" for the agent.
// `providerLabel` is the provider's display name (`getProviderLabel`).
export function getLatestMessageAuthor(session, providerLabel) {
    return session?.latest_message_role === 'user'
        ? i18n.global.t('session.list.latestMessage.you')
        : i18n.global.t('session.list.latestMessage.provider', { provider: providerLabel })
}
