/**
 * Pending requests the user dismissed on this device (the popup's Dismiss button).
 *
 * Dismissing only hides the pending-request popup: nothing is sent to the agent,
 * which keeps waiting, and every other waiting marker (sidebar, notifications,
 * other devices) is unchanged. The memory is per request and per page load: it
 * lives in this module, so a reload forgets it, and a new request (another id)
 * shows the popup again.
 */

import { reactive } from 'vue'

const dismissed = reactive(new Set())

function keyOf(sessionId, requestId) {
    return `${sessionId}\u0000${requestId}`
}

/**
 * @param {string} sessionId
 * @param {string|null|undefined} requestId
 * @returns {boolean} whether the user dismissed this request's popup
 */
export function isPendingRequestDismissed(sessionId, requestId) {
    if (!sessionId || !requestId) return false
    return dismissed.has(keyOf(sessionId, requestId))
}

/**
 * Hide this request's popup until it is shown again or the page reloads.
 * @param {string} sessionId
 * @param {string} requestId
 */
export function dismissPendingRequest(sessionId, requestId) {
    if (!sessionId || !requestId) return
    dismissed.add(keyOf(sessionId, requestId))
}

/**
 * Show this request's popup again (no-op when it was not dismissed).
 * @param {string} sessionId
 * @param {string|null|undefined} requestId
 */
export function undismissPendingRequest(sessionId, requestId) {
    if (!sessionId || !requestId) return
    dismissed.delete(keyOf(sessionId, requestId))
}
