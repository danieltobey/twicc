// The centered chat column is pure CSS keyed on one class and one custom property on
// the list's root; these checks pin the wiring in the sources.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const list = readFileSync(new URL('./SessionItemsList.vue', import.meta.url), 'utf8')
const popover = readFileSync(new URL('../../app/SettingsPopover.vue', import.meta.url), 'utf8')

test('the list root carries the column class and custom property only when on', () => {
    assert.match(list, /chatColumnStyle\(settingsStore\.isChatColumnCentered, settingsStore\.getChatColumnWidth\)/)
    assert.match(list, /'chat-column-centered': !!chatColumnRootStyle/)
    assert.match(list, /:style="chatColumnRootStyle"/)
})

test('rows, activity, skeleton, footer and jump buttons follow the column', () => {
    assert.match(list, /\.chat-column-centered \.session-items :deep\(\.virtual-scroller-item\),/)
    assert.match(list, /\.chat-column-centered \.chat-activity,/)
    assert.match(list, /\.chat-column-centered \.chat-skeleton-overlay \{/)
    assert.match(list, /\.chat-column-centered \.session-footer > :deep\(\*:not\(\.pending-request-block\)\) \{/)
    assert.match(list, /\.chat-column-centered :deep\(\.chat-nav-toolbar\) \{\s*right: max\(0px, calc\(\(100% - var\(--chat-column-max-width\)\) \/ 2\)\);/)
    assert.match(list, /<style>[\s\S]*?@property --chat-column-max-width \{\s*syntax: '<length>';\s*inherits: true;/)
})

test('the pending request form spans the whole panel, outside the column', () => {
    const form = readFileSync(new URL('../../message/PendingRequestForm.vue', import.meta.url), 'utf8')
    assert.match(form, /<div ref="wrapperRef" class="footer-block pending-request-block">/)
})

test('the width slider shows only when the column is on', () => {
    assert.match(popover, /:checked="chatColumnCentered"[\s\S]*?@change="onChatColumnCenteredChange"/)
    assert.match(popover, /<div v-if="chatColumnCentered" class="setting-group">[\s\S]*?:step\.prop="CHAT_COLUMN_WIDTH_STEP"[\s\S]*?@input="onChatColumnWidthChange"/)
})
