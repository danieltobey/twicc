// Centered chat column (Settings › Display): the conversation and the footer below it
// (pending request, goal, message box) share one column of a maximum width, centered in
// the chat panel. The width is a number of characters (`ch`), so it follows the font
// size. Both settings are synced across devices; the backend owns their defaults
// (`chatColumnCentered`: false, `chatColumnWidth`: 80 in twicc/synced_settings.py).

export const CHAT_COLUMN_WIDTH_MIN = 40
export const CHAT_COLUMN_WIDTH_MAX = 120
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
 * The width while one edge is dragged. The column stays centered, so moving an edge
 * outwards by N pixels widens it by 2N: outwards is to the right for the right edge and
 * to the left for the left edge.
 * @param {number} startChars - width when the drag started
 * @param {number} deltaPx - pointer movement since the drag started (positive: to the right)
 * @param {number} chPx - width of one `ch` in the chat's font, in pixels
 * @param {'left'|'right'} side
 * @returns {number} whole characters, within the range
 */
export function chatColumnDragWidth(startChars, deltaPx, chPx, side) {
    if (!(chPx > 0)) return clampChatColumnWidth(startChars)
    const outwards = side === 'left' ? -deltaPx : deltaPx
    return clampChatColumnWidth(startChars + (2 * outwards) / chPx)
}

/**
 * The width after an arrow key on a focused handle: the key moves that edge, so the arrow
 * pointing outwards widens the column by one step and the other narrows it.
 * @param {number} chars - current width
 * @param {string} key - KeyboardEvent.key
 * @param {'left'|'right'} side
 * @returns {number|null} the new width, or null for another key
 */
export function chatColumnKeyWidth(chars, key, side) {
    if (key !== 'ArrowLeft' && key !== 'ArrowRight') return null
    const outwards = (key === 'ArrowRight') === (side === 'right')
    return clampChatColumnWidth(chars + (outwards ? CHAT_COLUMN_KEY_STEP : -CHAT_COLUMN_KEY_STEP))
}
