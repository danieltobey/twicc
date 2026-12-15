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
