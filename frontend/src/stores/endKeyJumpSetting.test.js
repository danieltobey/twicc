// settings.js uses extensionless imports, so Node tests check its registration
// points in the source. The sync key set is imported directly.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { SYNCED_SETTINGS_KEYS } from '../constants.js'

const source = readFileSync(new URL('./settings.js', import.meta.url), 'utf8')
const composer = readFileSync(new URL('../components/message/MessageInput.vue', import.meta.url), 'utf8')
const list = readFileSync(new URL('../components/session/detail/SessionItemsList.vue', import.meta.url), 'utf8')
const key = 'endKeyJumpsToLatestReply'

test('endKeyJumpsToLatestReply is a synced boolean, off until the backend default applies', () => {
    assert.ok(SYNCED_SETTINGS_KEYS.has(key))
    assert.match(source, new RegExp(`${key}: null,`))
    assert.match(source, new RegExp(`${key}: \\(v\\) => typeof v === 'boolean'`))
    assert.match(source, new RegExp(`${key}: store\\.${key},`))
    assert.match(source, new RegExp(`SETTINGS_VALIDATORS\\.${key}\\(enabled\\)`))
    assert.match(source, /isEndKeyJumpsToLatestReply: \(state\) => state\.endKeyJumpsToLatestReply === true/)
})

test('the composer handles End through the chat-provided jump and shows the hint only with it', () => {
    assert.match(composer, /isEndKeyJump\(event, \{/)
    assert.match(composer, /props\.jumpToLatestReply\(\)\) \{\s+event\.preventDefault\(\)/)
    assert.match(composer, /endKeyJump: settingsStore\.isEndKeyJumpsToLatestReply && !!props\.jumpToLatestReply,/)
    assert.match(list, /:jump-to-latest-reply="jumpToLatestReply"/)
})
