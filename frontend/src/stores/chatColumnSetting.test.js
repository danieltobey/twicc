// settings.js uses extensionless imports, so Node tests check its registration
// points in the source. The sync key set is imported directly.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { SYNCED_SETTINGS_KEYS } from '../constants.js'

const source = readFileSync(new URL('./settings.js', import.meta.url), 'utf8')

test('chat column settings are synced, with backend defaults', () => {
    assert.equal(SYNCED_SETTINGS_KEYS.has('chatColumnCentered'), true)
    assert.equal(SYNCED_SETTINGS_KEYS.has('chatColumnWidth'), true)
    assert.match(source, /chatColumnCentered: null,/)
    assert.match(source, /chatColumnWidth: null,/)
})

test('chat column settings are validated', () => {
    assert.match(source, /chatColumnCentered: \(v\) => typeof v === 'boolean',/)
    assert.match(source, /chatColumnWidth: isChatColumnWidth,/)
    assert.match(source, /SETTINGS_VALIDATORS\.chatColumnCentered\(enabled\)/)
    assert.match(source, /SETTINGS_VALIDATORS\.chatColumnWidth\(numWidth\)/)
})

test('chat column getters resolve unset values to off and the default width', () => {
    assert.match(source, /isChatColumnCentered: \(state\) => state\.chatColumnCentered === true,/)
    assert.match(source, /getChatColumnWidth: \(state\) => isChatColumnWidth\(state\.chatColumnWidth\) \? state\.chatColumnWidth : CHAT_COLUMN_WIDTH_DEFAULT,/)
})

test('chat column settings persist locally too', () => {
    assert.match(source, /chatColumnCentered: store\.chatColumnCentered,/)
    assert.match(source, /chatColumnWidth: store\.chatColumnWidth,/)
})
