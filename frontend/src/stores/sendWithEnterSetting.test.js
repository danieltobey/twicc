// settings.js uses extensionless imports, so Node tests check its registration
// points in the source. The sync key set is imported directly.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { SYNCED_SETTINGS_KEYS } from '../constants.js'

const source = readFileSync(new URL('./settings.js', import.meta.url), 'utf8')
const composer = readFileSync(new URL('../components/message/MessageInput.vue', import.meta.url), 'utf8')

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

test('the composer gates Enter with the send shortcut, the pickers and the hint', () => {
    assert.match(composer, /isShortcutEnabled\(SHORTCUT\.SEND\) && isComposerSendKey\(event, \{/)
    assert.match(composer, /pickerOpen: isAnyPickerOpen\(\)/)
    assert.match(composer, /filePickerRef\.value\?\.isOpen \|\| commandPickerRef\.value\?\.isOpen \|\| historyPickerRef\.value\?\.isOpen/)
    assert.match(composer, /:enterkeyhint="enterKeyHint"/)
    assert.match(composer, /sendWithEnter: settingsStore\.isSendWithEnterActive,/)
})
