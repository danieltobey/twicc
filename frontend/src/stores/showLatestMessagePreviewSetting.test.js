// settings.js uses extensionless imports, so Node tests check its registration
// points in the source. The sync key set is imported directly.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { SYNCED_SETTINGS_KEYS } from '../constants.js'

const source = readFileSync(new URL('./settings.js', import.meta.url), 'utf8')
const popover = readFileSync(new URL('../components/app/SettingsPopover.vue', import.meta.url), 'utf8')

test('showLatestMessagePreview defaults to false, is validated and persists locally', () => {
    assert.match(source, /showLatestMessagePreview: false,/)
    assert.match(source, /showLatestMessagePreview: \(v\) => typeof v === 'boolean'/)
    assert.match(source, /isShowLatestMessagePreview: \(state\) => state\.showLatestMessagePreview/)
    assert.match(source, /SETTINGS_VALIDATORS\.showLatestMessagePreview\(enabled\)/)
    assert.match(source, /showLatestMessagePreview: store\.showLatestMessagePreview,/)
    assert.equal(SYNCED_SETTINGS_KEYS.has('showLatestMessagePreview'), false)
})

test('the setting has its switch in the session list settings', () => {
    assert.match(popover, /:checked="showLatestMessagePreview"/)
    assert.match(popover, /store\.setShowLatestMessagePreview\(event\.target\.checked\)/)
})
