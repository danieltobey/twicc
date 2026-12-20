// The centered chat column is pure CSS keyed on one class and one custom property on
// the list's root; these checks pin the wiring in the sources.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const list = readFileSync(new URL('./SessionItemsList.vue', import.meta.url), 'utf8')
const handles = readFileSync(new URL('./ChatColumnResizeHandles.vue', import.meta.url), 'utf8')
const popover = readFileSync(new URL('../../app/SettingsPopover.vue', import.meta.url), 'utf8')

test('the list root carries the column class and custom property only when on', () => {
    assert.match(list, /chatColumnStyle\(\s*settingsStore\.isChatColumnCentered,\s*liveChatColumnWidth\.value \?\? settingsStore\.getChatColumnWidth,\s*\)/)
    assert.match(list, /'chat-column-centered': !!chatColumnRootStyle/)
    assert.match(list, /:style="chatColumnRootStyle"/)
})

test('rows, activity, skeleton, footer and jump buttons follow the column', () => {
    assert.match(list, /\.chat-column-centered \.session-items :deep\(\.virtual-scroller-item\),/)
    assert.match(list, /\.chat-column-centered \.chat-activity,/)
    assert.match(list, /\.chat-column-centered \.chat-skeleton-overlay \{/)
    const centeredFooter = '.chat-column-centered .session-footer > :deep(*:not(.pending-question-block)) {'
    assert.ok(list.includes(`${centeredFooter}\n    width: 100%;\n    max-width: var(--chat-column-max-width);`))
    assert.ok(list.includes(`${centeredFooter}\n        width: calc(100% - 18rem);`))
    assert.match(list, /\.chat-column-centered :deep\(\.chat-nav-toolbar\) \{\s*right: max\(0px, calc\(\(100% - var\(--chat-column-max-width\)\) \/ 2\)\);/)
    assert.match(list, /<style>[\s\S]*?@property --chat-column-max-width \{\s*syntax: '<length>';\s*inherits: true;/)
})

test('questions are exempt from the composer width and the maximized request still overlays the session', () => {
    const form = readFileSync(new URL('../../message/PendingRequestForm.vue', import.meta.url), 'utf8')
    assert.match(form, /class="footer-block pending-request-block" :class="\{ 'pending-question-block': requestType === 'ask_user_question' \}"/)
    assert.match(form, /&\.maximized \{\s*max-height: unset;\s*position: absolute;\s*inset: 0;/)
})

test('the approval panel takes space below activity and above the composer in a scrollable footer', () => {
    const activity = list.indexOf('ref="activityRef"')
    const footer = list.indexOf('<div class="session-footer"')
    const composer = list.indexOf('<MessageInput', footer)
    const request = list.lastIndexOf('<PendingRequestForm', composer)
    assert.ok(activity >= 0 && activity < footer && footer < request && request < composer)
    assert.match(list, /\.session-footer \{\s*position: relative;\s*overflow-y: auto;/)
    assert.match(list, /\.session-footer:has\(> \.pending-request-block:not\(\.pending-question-block\)\) \{\s*max-height: 75%;/)
})

test('the width slider shows only when the column is on', () => {
    assert.match(popover, /:checked="chatColumnCentered"[\s\S]*?@change="onChatColumnCenteredChange"/)
    assert.match(popover, /<div v-if="chatColumnCentered" class="setting-group">[\s\S]*?:step\.prop="CHAT_COLUMN_WIDTH_STEP"[\s\S]*?@input="onChatColumnWidthChange"/)
})

test('drag handles show only with the column on, after load, on pointer devices', () => {
    assert.match(list, /<ChatColumnResizeHandles\s+v-if="chatColumnRootStyle && showVirtualScroller && !settingsStore\.isTouchDevice"\s+:column-root="rootRef"/)
})

test('a drag updates the root property live and saves the width once, on release', () => {
    // The live width goes through the root's bound style: a direct DOM write would be
    // patched back to the saved width by the list's next render.
    assert.match(handles, /function setLiveWidth\(chars\) \{\s*emit\('live-width', chars\)/)
    assert.doesNotMatch(handles, /style\.setProperty\(/)
    assert.match(list, /@live-width="liveChatColumnWidth = \$event"/)
    // The store is written only in endDrag (commit), the double-click reset and the arrows.
    assert.equal((handles.match(/settingsStore\.setChatColumnWidth\(/g) || []).length, 3)
    assert.match(handles, /if \(commit && chars !== startChars\) \{[\s\S]*?settingsStore\.setChatColumnWidth\(chars\)[\s\S]*?\}[\s\S]*?setLiveWidth\(null\)/)
    assert.match(handles, /if \(event\.key !== 'Escape'\) return[\s\S]*?endDrag\(false\)/)
    assert.match(handles, /settingsStore\.setChatColumnWidth\(CHAT_COLUMN_WIDTH_DEFAULT\)/)
    assert.match(handles, /setPointerCapture\(event\.pointerId\)/)
})

test('handles are focusable vertical separators valued in characters', () => {
    assert.match(handles, /role="separator"\s+aria-orientation="vertical"\s+tabindex="0"/)
    assert.match(handles, /:aria-valuemin="CHAT_COLUMN_WIDTH_MIN"\s+:aria-valuemax="CHAT_COLUMN_WIDTH_MAX"\s+:aria-valuenow="currentChars"/)
})
