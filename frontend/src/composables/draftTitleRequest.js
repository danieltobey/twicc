// Home and the session page share the first-message title choice. Home navigates
// after sending, so the session page opens any requested dialog once it appears.

import { useSettingsStore } from '../stores/settings'

/**
 * Generate and Use start of message leave the title to the backend.
 * @param {() => void} openRenameDialog - Opens the rename dialog in Ask mode.
 */
export function handleDraftNeedsTitle(openRenameDialog) {
    if (useSettingsStore().getTitleMode === 'ask') openRenameDialog()
}

// Sessions whose page opens the rename dialog when it shows them: the home
// composer module sent them, then navigated. One-shot, in memory only.
const renameDialogRequests = new Set()

/** Ask the session page to open the rename dialog when it shows `sessionId`. */
export function requestRenameDialog(sessionId) {
    renameDialogRequests.add(sessionId)
}

/** Consume the request for `sessionId`: true once if there was one. */
export function takeRenameDialogRequest(sessionId) {
    return renameDialogRequests.delete(sessionId)
}
