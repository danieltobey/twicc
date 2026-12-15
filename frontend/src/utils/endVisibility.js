// frontend/src/utils/endVisibility.js
// "Is the end of the chat visible?" for the main chat of a session (fork feature F23).
// The chat view registers a probe that reads the scroller's geometry. A send or an arrival asks
// BEFORE its rows change the layout, so the answer is the state the reader was in. Plain
// registry, not reactive: nothing renders from it.

const probes = new Map()

/**
 * Register the probe of a session's mounted main chat.
 * @param {string} sessionId
 * @param {() => (boolean|null)} probe - true/false, or null when the chat cannot be measured
 * @returns {() => void} Unregister (only removes this probe)
 */
export function registerEndProbe(sessionId, probe) {
    probes.set(sessionId, probe)
    return () => { if (probes.get(sessionId) === probe) probes.delete(sessionId) }
}

/**
 * Whether the end of the session's chat is visible. With no chat mounted or measurable there is
 * no reader position to protect: true (upstream behaviour).
 * @param {string} sessionId
 * @returns {boolean}
 */
export function isEndVisible(sessionId) {
    const result = probes.get(sessionId)?.()
    return result == null ? true : result
}

/**
 * The end of the content is within `tolerance` px of the viewport's bottom edge. The empty tail
 * the scroller keeps after the content (send anchor room) does not count as content.
 * @param {{scrollTop: number, scrollHeight: number, clientHeight: number}} state
 * @param {number} tailHeight
 * @param {number} [tolerance=5]
 * @returns {boolean}
 */
export function contentEndVisible(state, tailHeight = 0, tolerance = 5) {
    return state.scrollHeight - Math.max(0, tailHeight) - state.scrollTop - state.clientHeight <= tolerance
}
