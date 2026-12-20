export function applySessionItemsAdded(store, message) {
    const session = store.getSession(message.session_id)
    if (session?.compute_version_up_to_date === false) return false

    if (message.items?.length) {
        store.markItemsLive(message.session_id, message.items.map(item => item.line_num))
    }
    if (store.areSessionItemsFetched(message.session_id)) {
        store.addSessionItems(message.session_id, message.items, message.updated_metadata)
    } else if (message.items?.some(item => item.async_message_id || item.async_message_reply_to)) {
        // A live delivery can arrive while the transcript is still opening.
        store.noteCodexAsyncMessageItems(message.session_id, message.items)
    }
    return true
}
