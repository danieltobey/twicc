/**
 * "Send with Enter" composer behaviour.
 *
 * Pure module: no imports. Two synced settings choose whether a bare Enter
 * sends the message: one for hardware keyboards, one for on-screen (touch)
 * keyboards. The device's touch detection picks which of the two applies
 * (`settingsStore.isSendWithEnterActive`). Ctrl/Meta+Enter always sends.
 */

/**
 * Value of the textarea `enterkeyhint` attribute: on-screen keyboards show a
 * send arrow instead of the return key when Enter sends.
 * @param {boolean} sendWithEnter - Whether a bare Enter sends (touch setting on a touch device).
 * @returns {'send' | 'enter'}
 */
export function composerEnterKeyHint(sendWithEnter) {
    return sendWithEnter ? 'send' : 'enter'
}

/**
 * True while an input method editor (IME) is composing text, or while an
 * on-screen keyboard composes a word suggestion: Enter then commits the
 * composition and must never send. Keydown events of a composition report
 * `isComposing`, and some browsers (Chrome on Android, Safari) only report
 * the legacy `keyCode` 229.
 * @param {KeyboardEvent} event
 * @returns {boolean}
 */
export function isComposingKeyEvent(event) {
    return event.isComposing === true || event.keyCode === 229
}

/**
 * Whether a composer keydown sends the message.
 *
 * - Ctrl/Meta+Enter always sends (the historical shortcut).
 * - With `sendWithEnter`, a bare Enter sends. Shift+Enter (new line) and
 *   Alt+Enter (layout shortcuts use Alt+Shift+Enter) never do.
 * - Never while an IME composition is active, nor while a picker (`/`, `!`,
 *   `$`, `@`) is open: Enter then belongs to the picker.
 * The caller gates the whole result with the `send` shortcut toggle.
 *
 * @param {KeyboardEvent} event
 * @param {{ sendWithEnter?: boolean, pickerOpen?: boolean }} [options]
 * @returns {boolean}
 */
export function isComposerSendKey(event, { sendWithEnter = false, pickerOpen = false } = {}) {
    if (event.key !== 'Enter' || isComposingKeyEvent(event)) return false
    if (event.metaKey || event.ctrlKey) return true
    if (!sendWithEnter || pickerOpen) return false
    return !event.shiftKey && !event.altKey
}

export function isComposerListEnter(event, { sendWithEnter = false, pickerOpen = false } = {}) {
    return event.key === 'Enter' && !isComposingKeyEvent(event) && !pickerOpen
        && !event.ctrlKey && !event.metaKey && !event.altKey && Boolean(event.shiftKey) === sendWithEnter
}
