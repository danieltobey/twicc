/**
 * Find the next conversation in the sidebar order before the archive. Only
 * chats still visible and eligible after concurrent updates may be opened.
 */
export function archiveSuccessor(sessionId, previousRows, visibleRows) {
    const candidates = new Map()
    for (const row of visibleRows) {
        if (row.id !== sessionId && !row.archived && !row.hidden && !row.parent_session_id && !row.virtual) {
            candidates.set(row.id, row)
        }
    }
    const index = previousRows.findIndex(row => row.id === sessionId)
    if (index >= 0) {
        for (let i = index + 1; i < previousRows.length; i++) {
            const next = candidates.get(previousRows[i].id)
            if (next) return next
        }
        for (let i = index - 1; i >= 0; i--) {
            const next = candidates.get(previousRows[i].id)
            if (next) return next
        }
    }
    return candidates.values().next().value ?? null
}
