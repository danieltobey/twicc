// frontend/src/utils/sendAnchor.js
// Pure helpers for the per-session send anchor: the message the user sent from
// this tab, which the chat view places in its upper half. The anchor
// follows the message's row (bubble → real line, → failed bubble) and ends when
// that row disappears with no replacement
// (docs/plans/2026-12-04-anchor-sent-message-design.md §B2, §B3).

/**
 * @typedef {Object} SendAnchor
 * @property {number} seq - Send sequence: a new anchor has a new value
 * @property {number} rowLineNum - Line number of the row the anchor follows
 * @property {string} requestId - The send's request id: a failure follows only its own send
 * @property {boolean} preservePosition - Keep the anchor offset while its row follows the send
 */

/**
 * Create the anchor of a new send.
 * @param {number} seq
 * @param {number} rowLineNum - The bubble's line number
 * @param {string} requestId
 * @returns {SendAnchor}
 */
export function createSendAnchor(seq, rowLineNum, requestId) {
    return { seq, rowLineNum, requestId, preservePosition: true }
}

/**
 * Whether a send creates a send anchor (the chat view then places the sent message in its
 * upper half). A send that shows no bubble never anchors; with "scroll on send" off the view
 * is left alone (it still follows the bottom when it was already there).
 * @param {Object} send
 * @param {boolean} send.scrollOnSend - The per-device "Scroll the chat when I send" setting
 * @param {boolean} send.midTurnShown - The send shows a mid-turn bubble
 * @param {boolean} send.optimisticShown - The send shows the optimistic message
 * @returns {boolean}
 */
export function shouldAnchorSend({ scrollOnSend, midTurnShown, optimisticShown }) {
    return scrollOnSend !== false && !!(midTurnShown || optimisticShown)
}

/**
 * With "scroll on send" off: a view that was at the very bottom when a message was sent stays
 * at the bottom (the sent message does not leave it behind); a view higher up never moves.
 * @param {Object} change
 * @param {boolean} change.scrollOnSend - The per-device "Scroll the chat when I send" setting
 * @param {boolean} change.sendPinChanged - A send of this tab is part of the rows change
 * @param {boolean} change.atBottom - The view was at the very bottom before the rows change
 * @returns {boolean}
 */
export function shouldPinBottomOnSend({ scrollOnSend, sendPinChanged, atBottom }) {
    return scrollOnSend === false && !!sendPinChanged && !!atBottom
}

/**
 * Move the entry of `fromId` to `toId` in a session-keyed map, when present.
 * @param {Object|undefined} map
 * @param {string} fromId
 * @param {string} toId
 */
export function moveSessionKeyed(map, fromId, toId) {
    if (!map || map[fromId] === undefined) return
    map[toId] = map[fromId]
    delete map[fromId]
}

/**
 * Carry an anchor from a removed row to the row that replaces it.
 * @param {SendAnchor|null|undefined} anchor
 * @param {number|null|undefined} fromLineNum - The removed row's line number
 * @param {number|null} toLineNum - The replacing row's line number, or null when none replaces it
 * @param {{ preservePosition?: boolean }} [options] - Failed sends use the normal reading-position restore
 * @returns {SendAnchor|null|undefined} The same anchor when it is on another row,
 *   null when the anchor ends, else a new anchor on `toLineNum`
 */
export function followSendAnchor(anchor, fromLineNum, toLineNum, { preservePosition } = {}) {
    if (!anchor || anchor.rowLineNum !== fromLineNum) return anchor
    if (toLineNum === null) return null
    return { ...anchor, rowLineNum: toLineNum, preservePosition: preservePosition ?? anchor.preservePosition }
}
