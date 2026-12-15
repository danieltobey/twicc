// Keep complete placeholder messages in the catalog. Lists contain independent
// shortcut labels; the locale controls their conjunctions and message order.
const alternativesFor = locale => new Intl.ListFormat(locale, { type: 'disjunction' })

// Working hint naming the mode a send key uses ("Queue Send" / "Interrupt Send").
// `sendMode` null = no mode information (the plain hint). Touch devices and a
// disabled send shortcut have no keys to name, so they keep the plain hint.
function workingKey(sendMode, { showKeys, sendWithEnter }) {
    if (!showKeys || (sendMode !== 'queue' && sendMode !== 'interrupt')) return 'composer.shortcuts.sendWhileWorking'
    const suffix = sendMode === 'queue' ? 'Queue' : 'Interrupt'
    return `composer.shortcuts.sendWhileWorking${suffix}${sendWithEnter ? 'Keys' : 'Only'}`
}

// `keys` = the keys that send in the chosen mode, `otherKeys` = the ones for the other mode.
function workingKeys(alternatives, { isMac, sendWithEnter }) {
    const modified = alternatives.format(isMac ? ['⌘↵', 'Ctrl↵'] : ['Ctrl↵', 'Meta↵'])
    return sendWithEnter ? { keys: '↵', otherKeys: modified } : { keys: modified, otherKeys: '' }
}

export function getComposerPlaceholder(t, locale, {
    state, provider, workingMessageKey, commandChars = [],
    isDraft = false, isTouchDevice = false, isMac = false,
    sendEnabled = true, atEnabled = true, historyHintEnabled = true,
    sendWithEnter = false, endKeyJump = false, sendMode = null,
}) {
    if (state === 'starting') return t('composer.status.startingProvider', { provider })
    if (state === 'assistant_turn') {
        const working = t(workingMessageKey ?? workingKey(sendMode, { showKeys: !isTouchDevice && sendEnabled, sendWithEnter }), {
            provider,
            ...workingKeys(alternativesFor(locale), { isMac, sendWithEnter }),
        })
        // The End key works while the agent is working too, so its hint stays.
        return endKeyJump && !isTouchDevice ? t('composer.shortcuts.endLatestReplyAppend', { shortcuts: working }) : working
    }

    const alternatives = new Intl.ListFormat(locale, { type: 'disjunction' })
    const startHints = []
    if (commandChars.length) {
        startHints.push(t('composer.shortcuts.commands', { chars: alternatives.format(commandChars) }))
    }
    if (!isDraft && historyHintEnabled) {
        startHints.push(t(isTouchDevice ? 'composer.shortcuts.historyTouch' : 'composer.shortcuts.historyKeyboard'))
    }
    const hints = new Intl.ListFormat(locale, { type: 'unit' }).format(startHints)
    const hasStart = startHints.length > 0
    // Touch devices have no send keys, so a disabled send shortcut changes nothing there.
    const showKeys = !isTouchDevice && sendEnabled
    // "Send with Enter": a bare Enter sends and Shift+Enter inserts a new line.
    let keys = ''
    if (showKeys) keys = sendWithEnter ? '↵' : alternatives.format(isMac ? ['⌘↵', 'Ctrl↵'] : ['Ctrl↵', 'Meta↵'])
    const params = { startHints: hints, keys, newLineKeys: 'Shift↵' }
    const shortcuts = () => {
        if (atEnabled) {
            if (showKeys && sendWithEnter) {
                return t(hasStart ? 'composer.shortcuts.keyboardEnterWithStart' : 'composer.shortcuts.keyboardEnter', params)
            }
            if (showKeys) return t(hasStart ? 'composer.shortcuts.keyboardWithStart' : 'composer.shortcuts.keyboard', params)
            return t(hasStart ? 'composer.shortcuts.touchWithStart' : 'composer.shortcuts.touch', params)
        }
        if (showKeys && sendWithEnter) {
            return t(hasStart ? 'composer.shortcuts.keyboardEnterStartOnlyWithSend' : 'composer.shortcuts.keyboardEnterSendOnly', params)
        }
        if (showKeys) return t(hasStart ? 'composer.shortcuts.keyboardStartOnlyWithSend' : 'composer.shortcuts.keyboardSendOnly', params)
        return hasStart ? t('composer.shortcuts.touchStartOnly', params) : ''
    }
    const base = shortcuts()
    // "End = latest reply": only with a keyboard (touch devices have no End key).
    if (!endKeyJump || isTouchDevice) return base
    return base ? t('composer.shortcuts.endLatestReplyAppend', { shortcuts: base }) : t('composer.shortcuts.endLatestReply')
}
