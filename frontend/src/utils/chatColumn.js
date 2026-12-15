// Centered chat column (Settings › Display): the conversation and the footer below it
// (pending request, goal, message box) share one column of a maximum width, centered in
// the chat panel. The width is a number of characters (`ch`), so it follows the font
// size. The set width is remembered; a narrower panel shows the column at the panel's
// width without changing it. Both settings are synced across devices; the backend owns their defaults
// (`chatColumnCentered`: false, `chatColumnWidth`: 80 in twicc/synced_settings.py).

export const CHAT_COLUMN_WIDTH_MIN = 40
export const CHAT_COLUMN_WIDTH_MAX = 600
export const CHAT_COLUMN_WIDTH_STEP = 5
export const CHAT_COLUMN_WIDTH_DEFAULT = 80

/**
 * Whether a value is a valid column width: an integer number of characters within the
 * slider's range. Off-step values (set through the CLI) are accepted as they are.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isChatColumnWidth(value) {
    return Number.isInteger(value) && value >= CHAT_COLUMN_WIDTH_MIN && value <= CHAT_COLUMN_WIDTH_MAX
}

/**
 * The inline style that turns the column on for the chat list's root, or null when the
 * column is off (upstream layout: the conversation spans the whole panel). One custom
 * property, read by the list's CSS: no per-row work.
 * @param {boolean} enabled
 * @param {unknown} width - characters; an invalid value falls back to the default
 * @returns {{ '--chat-column-max-width': string }|null}
 */
export function chatColumnStyle(enabled, width) {
    if (enabled !== true) return null
    const chars = isChatColumnWidth(width) ? width : CHAT_COLUMN_WIDTH_DEFAULT
    return { '--chat-column-max-width': `${chars}ch` }
}

// Drag handles on the column's edges (SessionItemsList › ChatColumnResizeHandles).

/** Width change, in characters, of one Left/Right arrow press on a focused handle. */
export const CHAT_COLUMN_KEY_STEP = 5

/**
 * A width rounded to whole characters and clamped to the column's range.
 * @param {number} chars
 * @returns {number}
 */
export function clampChatColumnWidth(chars) {
    return Math.min(CHAT_COLUMN_WIDTH_MAX, Math.max(CHAT_COLUMN_WIDTH_MIN, Math.round(chars)))
}

/**
 * The chat panel as measured when an edge starts moving.
 * @typedef {object} ChatColumnGeometry
 * @property {number} chPx - width of one `ch` in the chat's font, in pixels
 * @property {number} roomPx - width the conversation can fill (the panel without the scrollbar's gutter)
 * @property {number} panelPx - the panel's full width (the message box can fill it)
 */

/**
 * The set width after moving an edge to `target` characters. From the point where the
 * column fills the panel, it is the panel's width rounded up, so no thin gap is left;
 * a set width that already fills the panel stays as it is (nothing changes on screen).
 * @param {number} target - characters, may be fractional
 * @param {number} setChars - the set width before the change
 * @param {ChatColumnGeometry} geometry
 * @returns {number} whole characters, within the range
 */
function fitChatColumnWidth(target, setChars, { chPx, roomPx, panelPx }) {
    const chars = clampChatColumnWidth(target)
    if (chars * chPx < roomPx) return chars
    return Math.max(setChars, clampChatColumnWidth(Math.ceil(panelPx / chPx)))
}

/**
 * The set width while one edge is dragged. The column stays centered, so moving an edge
 * outwards by N pixels widens it by 2N: outwards is to the right for the right edge and
 * to the left for the left edge. The drag starts from the width shown, which is the
 * panel's when the set width is larger, and stops at the panel's edges.
 * @param {number} setChars - the set width when the drag started
 * @param {number} deltaPx - pointer movement since the drag started (positive: to the right)
 * @param {'left'|'right'} side
 * @param {ChatColumnGeometry} geometry
 * @param {boolean} [atPanelEdge] - the pointer reached the panel's edge on that side: the
 *   column fills the panel, even if the handle was grabbed a few pixels off the column
 * @returns {number} whole characters, within the range
 */
export function chatColumnDragWidth(setChars, deltaPx, side, geometry, atPanelEdge = false) {
    const { chPx, roomPx } = geometry
    if (!(chPx > 0)) return setChars
    const outwards = side === 'left' ? -deltaPx : deltaPx
    const change = (2 * outwards) / chPx
    // A click, or less than half a character of movement, keeps the set width.
    if (Math.abs(change) < 0.5) return setChars
    if (atPanelEdge && outwards > 0) return fitChatColumnWidth(Infinity, setChars, geometry)
    return fitChatColumnWidth(Math.min(setChars, roomPx / chPx) + change, setChars, geometry)
}

/**
 * The set width after an arrow key on a focused handle: the key moves that edge, so the
 * arrow pointing outwards widens the column by one step and the other narrows it. Like a
 * drag, it starts from the width shown and stops at the panel's edges.
 * @param {number} setChars - the set width
 * @param {string} key - KeyboardEvent.key
 * @param {'left'|'right'} side
 * @param {ChatColumnGeometry} geometry
 * @returns {number|null} the new width, or null for another key
 */
export function chatColumnKeyWidth(setChars, key, side, geometry) {
    if (key !== 'ArrowLeft' && key !== 'ArrowRight') return null
    const { chPx, roomPx } = geometry
    if (!(chPx > 0)) return setChars
    const outwards = (key === 'ArrowRight') === (side === 'right')
    const shownChars = Math.min(setChars, roomPx / chPx)
    return fitChatColumnWidth(shownChars + (outwards ? CHAT_COLUMN_KEY_STEP : -CHAT_COLUMN_KEY_STEP), setChars, geometry)
}
