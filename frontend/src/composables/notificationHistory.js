import { computed, shallowRef, watch } from 'vue'

// Keep only translation keys and safe parameters. Toasts can carry arbitrary
// HTML, provider errors, paths, credentials, chat previews and live actions.
function summary(type, props) {
    const content = props.contentProps
    const descriptor = props.titleMessage ?? props.messageMessage
    const key = descriptor?.key ?? props.titleKey
    if (key === 'session.notifications.updateAvailable') return { key: 'app.updateAvailable' }
    if (key?.startsWith('session.notifications.peer')) {
        return { key: content?.mode === 'request' ? 'session.notifications.peerRequest' : 'notificationPanel.peer' }
    }
    if (key?.startsWith('files.upload.')) return { key: 'notificationPanel.upload' }
    if (content?.extra) return { key: 'notificationPanel.usage' }
    if (content?.loginCommand || content?.episode) return { key: 'notificationPanel.provider' }
    if (key) {
        const params = descriptor?.params ?? props.titleParams ?? {}
        if (Object.entries(params).every(([name, value]) => name === 'provider'
            ? ['Claude', 'Claude Code', 'Codex'].includes(value)
            : ['count', 'n', 'status'].includes(name) && Number.isFinite(value))) {
            return { key, params: { ...params }, count: Number.isFinite(descriptor?.count) ? descriptor.count : undefined }
        }
    }
    return { key: `notificationPanel.${type}` }
}

export function createNotificationHistory() {
    const entries = shallowRef([])
    const unread = computed(() => entries.value.filter(entry => !entry.read).length)
    let sequence = 0

    function record(type, props) {
        if (props.contentProps?.isTipToast) return
        const entry = {
            id: ++sequence, time: Date.now(), read: false, type,
            sessionId: props.contentProps?.sessionId,
            summary: summary(type, props),
        }
        entries.value = [entry, ...entries.value.slice(0, 49)]
        return entry.id
    }

    function markRead(matches) {
        if (!unread.value) return
        if (entries.value.some(entry => !entry.read && matches(entry))) {
            entries.value = entries.value.map(entry => !entry.read && matches(entry) ? { ...entry, read: true } : entry)
        }
    }

    // Owned by App, so route changes still count with the rail unmounted.
    // Losing a chat's visibility must also remove its retained notifications.
    function connect(route, store) {
        watch(() => route.params.sessionId, id => {
            if (id) markRead(entry => entry.sessionId === id)
        })
        watch(() => entries.value.filter(entry => {
            if (!entry.sessionId) return false
            const session = store.getSession(entry.sessionId)
            return session?.hidden || (!session && !store.processStates[entry.sessionId])
        }), removed => {
            if (!removed.length) return
            const invisible = new Set(removed)
            entries.value = entries.value.filter(entry => !invisible.has(entry))
        }, { immediate: true })
    }

    return {
        entries, unread, record, connect,
        readOne: id => { if (id) markRead(entry => entry.id === id) },
        readAll: () => markRead(() => true),
    }
}

// Intentionally per tab. There is no persistence, polling or reconnect replay.
export const notificationHistory = createNotificationHistory()
