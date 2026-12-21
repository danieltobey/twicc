import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { getLatestMessageAuthor, getLatestMessagePreview } from './latestMessage.js'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const listItem = read('../components/session/list/SessionListItem.vue')
const list = read('../components/session/list/SessionList.vue')

test('the preview is empty for a session without a message', () => {
    assert.equal(getLatestMessagePreview({ latest_message_preview: null }), '')
    assert.equal(getLatestMessagePreview({ draft: true }), '')
    assert.equal(getLatestMessagePreview(null), '')
    assert.equal(getLatestMessagePreview({ latest_message_preview: 'Hello' }), 'Hello')
})

test('human, subagent and parent messages have distinct author labels', () => {
    assert.equal(getLatestMessageAuthor({ latest_message_role: 'user' }), 'You:')
    assert.equal(getLatestMessageAuthor({ latest_message_role: 'subagent' }), 'Subagent:')
    assert.equal(getLatestMessageAuthor({ latest_message_role: 'agent' }), 'Agent:')
    assert.equal(getLatestMessageAuthor({ latest_message_role: 'assistant' }), '')
    assert.equal(getLatestMessageAuthor({ latest_message_role: null }), '')
})

test('the row shows the preview line only in normal view, when enabled', () => {
    assert.match(listItem, /v-if="showLatestMessage && latestMessagePreview"/)
    assert.match(list, /:show-latest-message="settingsStore\.isShowLatestMessagePreview"/)
})

test('the row tooltip shows the latest message, else the title', () => {
    const tooltip = listItem.slice(listItem.indexOf(':for="rowId(\'session-button\')"'))
    const body = tooltip.slice(0, tooltip.indexOf('</AppTooltip>'))
    assert.match(body, /v-if="latestMessagePreview"/)
    assert.match(body, /getSessionDisplayName\(session\)/)
})
