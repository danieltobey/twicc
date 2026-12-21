// settings.js uses extensionless imports, so Node tests check its registration
// points in the source. The sync key set is imported directly.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { SYNCED_SETTINGS_KEYS } from '../constants.js'

const source = readFileSync(new URL('./settings.js', import.meta.url), 'utf8')
const composer = readFileSync(new URL('../components/message/MessageInput.vue', import.meta.url), 'utf8')
const popover = readFileSync(new URL('../components/app/SettingsPopover.vue', import.meta.url), 'utf8')

for (const key of ['sendWithEnterKeyboard', 'sendWithEnterTouch']) {
    test(`${key} is a synced boolean, off until the backend default applies`, () => {
        assert.ok(SYNCED_SETTINGS_KEYS.has(key))
        assert.match(source, new RegExp(`${key}: null,`))
        assert.match(source, new RegExp(`${key}: \\(v\\) => typeof v === 'boolean'`))
        assert.match(source, new RegExp(`${key}: store\\.${key},`))
        assert.match(source, new RegExp(`SETTINGS_VALIDATORS\\.${key}\\(enabled\\)`))
    })
}

test('the touch detection picks which setting applies', () => {
    assert.match(source, /isSendWithEnterActive: \(state\) => \(state\._isTouchDevice\s+\? state\.sendWithEnterTouch === true\s+: state\.sendWithEnterKeyboard === true\)/)
})

test('the composer shares the effective Enter setting and picker state between send and list continuation', () => {
    const keydown = composer.match(/^function onKeydown\(event\) \{[\s\S]*?^\}/m)?.[0] ?? ''
    assert.match(keydown, /const sendEnabled = isShortcutEnabled\(SHORTCUT\.SEND\)/)
    assert.match(keydown, /const options = \{\s+sendWithEnter: sendEnabled && settingsStore\.isSendWithEnterActive,\s+pickerOpen: isAnyPickerOpen\(\),\s+\}/)
    assert.match(keydown, /if \(sendEnabled && isComposerSendKey\(event, options\)\) \{\s+event\.preventDefault\(\)\s+handleSend\(/)
    assert.match(keydown, /if \(isComposerListEnter\(event, options\) && markdown\.continueList\(/)
    assert.match(composer, /filePickerRef\.value\?\.isOpen \|\| commandPickerRef\.value\?\.isOpen \|\| historyPickerRef\.value\?\.isOpen/)
})

test('both composer editors advertise Send only with the touch Enter setting and Send shortcut enabled', () => {
    assert.match(composer, /composerEnterKeyHint\(\s+settingsStore\.isTouchDevice && settingsStore\.isSendWithEnterActive && isShortcutEnabled\(SHORTCUT\.SEND\),/)
    assert.match(composer, /:enterkeyhint="enterKeyHint"/)
    assert.match(composer, /:enter-key-hint="enterKeyHint"/)
})

test('the keyboard switch describes its own shortcut hint before the touch switch', () => {
    assert.match(popover, /<wa-switch\s+:checked="sendWithEnterKeyboard"\s+:hint="\$t\('settings\.sessions\.sendWithEnter\.hint'\)"[^>]+>[^<]+<\/wa-switch>\s+<wa-switch\s+:checked="sendWithEnterTouch"/)
})
