import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { dismissPendingRequest, isPendingRequestDismissed, undismissPendingRequest } from './dismissedPendingRequests.js'

test('a dismissal is per session and per request, and can be undone', () => {
    assert.equal(isPendingRequestDismissed('s1', 'r1'), false)
    dismissPendingRequest('s1', 'r1')
    assert.equal(isPendingRequestDismissed('s1', 'r1'), true)
    // A new request, or the same id in another session, shows its popup.
    assert.equal(isPendingRequestDismissed('s1', 'r2'), false)
    assert.equal(isPendingRequestDismissed('s2', 'r1'), false)
    undismissPendingRequest('s1', 'r1')
    assert.equal(isPendingRequestDismissed('s1', 'r1'), false)
})

test('missing ids are never dismissed', () => {
    dismissPendingRequest('s1', null)
    assert.equal(isPendingRequestDismissed('s1', null), false)
    assert.equal(isPendingRequestDismissed(null, 'r1'), false)
})

test('the footer hides a dismissed popup, shows the marker, and the goto path brings it back', () => {
    const list = readFileSync(new URL('../components/session/detail/SessionItemsList.vue', import.meta.url), 'utf8')
    const form = readFileSync(new URL('../components/message/PendingRequestForm.vue', import.meta.url), 'utf8')
    assert.match(form, /@click="\$emit\('request-dismiss'\)"[\s\S]*?<wa-icon name="xmark"/)
    assert.equal(list.match(/v-if="hasPendingRequest && !pendingDismissed"/g)?.length, 2)
    assert.equal(list.match(/@request-dismiss="dismissPendingPopup"/g)?.length, 2)
    assert.equal(list.match(/<div v-if="pendingDismissed" class="pending-dismissed-marker"/g)?.length, 2)
    // The accordion follows the visible request, so Dismiss/Show ride the resolve/arrive paths.
    assert.match(list, /watch\(visiblePendingRequestId, \(id, oldId\) => \{/)
    assert.match(list, /if \(pendingDismissed\.value\) \{\s*showPendingPopup\(\)/)
    // The composer lock still follows every pending request, dismissed or not.
    assert.match(list, /hasPendingRequest: hasPendingRequest\.value,/)
})
