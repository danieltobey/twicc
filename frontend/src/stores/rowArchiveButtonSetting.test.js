// settings.js uses extensionless imports, so Node tests check its registration
// points in the source. The sync key set is imported directly.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { SYNCED_SETTINGS_KEYS } from '../constants.js'

const source = readFileSync(new URL('./settings.js', import.meta.url), 'utf8')

test('showRowArchiveButton defaults to false and accepts booleans', () => {
    assert.match(source, /showRowArchiveButton: false,/)
    assert.match(source, /showRowArchiveButton: \(v\) => typeof v === 'boolean'/)
})

test('showRowArchiveButton has a getter and validated setter', () => {
    assert.match(source, /isShowRowArchiveButton: \(state\) => state\.showRowArchiveButton/)
    assert.match(source, /setShowRowArchiveButton\(enabled\)/)
    assert.match(source, /SETTINGS_VALIDATORS\.showRowArchiveButton\(enabled\)/)
    assert.match(source, /this\.showRowArchiveButton = enabled/)
})

test('showRowArchiveButton persists locally without server sync', () => {
    assert.match(source, /showRowArchiveButton: store\.showRowArchiveButton,/)
    assert.equal(SYNCED_SETTINGS_KEYS.has('showRowArchiveButton'), false)
})

test('the settings panel offers the switch', () => {
    const popover = readFileSync(new URL('../components/app/SettingsPopover.vue', import.meta.url), 'utf8')
    assert.match(popover, /const showRowArchiveButton = computed\(\(\) => store\.isShowRowArchiveButton\)/)
    assert.match(popover, /\$t\('session\.list\.rowArchiveButton'\)[\s\S]*?:checked="showRowArchiveButton"[\s\S]*?@change="onShowRowArchiveButtonChange"/)
    assert.match(popover, /store\.setShowRowArchiveButton\(event\.target\.checked\)/)
})
