import test from 'node:test'
import assert from 'node:assert/strict'
import { effectScope, nextTick, reactive, ref, shallowRef } from 'vue'
import { useChatEndFollow } from './useChatEndFollow.js'

function fixture(t, { scrollTop = 400, sendOwnsScroll = false } = {}) {
    let revision = 0
    const state = { scrollTop, scrollHeight: 800, clientHeight: 400 }
    const writes = []
    const active = ref(false)
    const scroller = reactive({
        totalHeight: 800,
        observedClientHeight: 400,
        getScrollState: () => ({ ...state }),
        getScrollRevision: () => revision,
        setScrollTop(top) {
            revision++
            state.scrollTop = top
            writes.push(top)
        },
    })
    const scope = effectScope()
    t.after(() => scope.stop())
    const sessionId = ref('s')
    const follow = scope.run(() => useChatEndFollow({
        scrollerRef: shallowRef(scroller), active, sessionId,
        canPlace: () => true,
        canCaptureScroll: () => !sendOwnsScroll,
        onFollow: () => { sendOwnsScroll = false },
    }))
    active.value = true
    return {
        state, scroller, writes, follow, active, sessionId,
        navigate: () => revision++,
        acquireSend: () => { sendOwnsScroll = true },
    }
}

async function settle() {
    await nextTick()
    await nextTick()
}

test('keeps the end visible across rapid arrivals, late row measurements and a viewport shrink', async t => {
    const { state, scroller, writes, follow } = fixture(t)
    await settle()
    for (let i = 0; i < 3; i++) {
        assert.equal(follow.followArrival(scroller), true)
        state.scrollHeight += 70
        await settle()
    }

    state.scrollHeight += 140
    scroller.totalHeight += 140
    await settle()
    state.clientHeight -= 80
    scroller.observedClientHeight = state.clientHeight
    await settle()
    assert.deepEqual(writes, [470, 540, 610, 750, 830])
})

test('a newer navigation cancels a queued write, and returning to the end re-arms follow', async t => {
    const { state, scroller, writes, follow, navigate } = fixture(t)
    await settle()
    assert.equal(follow.followArrival(scroller), true)
    state.scrollHeight += 80
    navigate()
    state.scrollTop = 210
    follow.onScroll()
    await settle()
    assert.deepEqual(writes, [])
    assert.equal(follow.followArrival(scroller), false)

    state.scrollTop = 480
    follow.onScroll()
    state.scrollHeight += 50
    follow.layout()
    await settle()
    assert.deepEqual(writes, [530])
})

test('a scrollbar move without an input notification stops following', async t => {
    const { state, scroller, writes, follow } = fixture(t)
    await settle()
    state.scrollTop -= 30
    assert.equal(follow.followArrival(scroller), false, 'the native scroll event may still be pending')
    state.scrollHeight += 100
    follow.layout()
    await settle()
    assert.deepEqual(writes, [])
})

test('touch movement towards the end preserves following even when the scrollport cannot move', async t => {
    const { state, scroller, writes, follow, navigate } = fixture(t)
    await settle()
    navigate()
    follow.onInput({ type: 'touchstart', touches: [{ clientY: 100 }] })
    navigate()
    follow.onInput({ type: 'touchmove', touches: [{ clientY: 45 }] })
    assert.equal(follow.isFollowing(), true)

    state.clientHeight = 320
    scroller.observedClientHeight = 320
    await settle()
    assert.deepEqual(writes, [480])
})

test('a temporarily collapsed viewport keeps its end follow on resume', async t => {
    const { state, scroller, writes, follow } = fixture(t)
    await settle()
    scroller.suspended = true
    scroller.observedClientHeight = 40
    state.clientHeight = 40
    await settle()
    assert.deepEqual(writes, [])

    state.clientHeight = 370
    scroller.suspended = false
    await settle()
    assert.equal(follow.isFollowing(), true)
    assert.deepEqual(writes, [430])
})

test('cached chats remember their own follow choices through hidden growth and a clamp', async t => {
    const pinned = fixture(t)
    const reading = fixture(t)
    await settle()
    reading.state.scrollTop = 240
    reading.follow.onScroll()
    pinned.active.value = false
    reading.active.value = false
    await settle()

    pinned.state.scrollHeight += 300
    pinned.scroller.totalHeight += 300
    pinned.scroller.suspended = true
    pinned.active.value = true
    await settle()
    assert.deepEqual(pinned.writes, [], 'waits for a visible scroller')
    pinned.scroller.suspended = false
    await settle()
    assert.deepEqual(pinned.writes, [700])

    reading.state.clientHeight = 560 // browser clamp makes the old position the end
    reading.active.value = true
    await settle()
    reading.follow.onScroll()
    assert.equal(reading.follow.followArrival(reading.scroller), false)
    assert.deepEqual(reading.writes, [])

    reading.state.scrollHeight += 80
    // The browser reports a compositor scroll to JS after the DOM has moved.
    reading.state.scrollTop = 320
    reading.navigate()
    reading.follow.onInput({ type: 'wheel', deltaY: 200 })
    assert.equal(reading.follow.isFollowing(), true)

    reading.state.scrollTop = 240
    reading.follow.onScroll()
    reading.navigate()
    reading.follow.onInput({ type: 'wheel', deltaY: 200 })
    // Row measurements can land during the wheel.
    reading.state.scrollHeight += 20
    reading.state.scrollTop = 340
    reading.follow.onScroll()
    assert.equal(reading.follow.isFollowing(), true)
})

test('a new session identity does not reuse the previous visible owner', async t => {
    const { state, writes, follow, active, sessionId } = fixture(t)
    await settle()
    active.value = false
    await settle()
    sessionId.value = 'new'
    state.scrollHeight += 100
    active.value = true
    await settle()
    assert.deepEqual(writes, [])
    assert.equal(follow.isFollowing(), false)
})

test('visible chat waits for the scrollport to become measurable again', async t => {
    const { state, scroller, writes, follow, active } = fixture(t)
    await settle()
    active.value = false
    await settle()
    state.scrollHeight += 100
    state.clientHeight = 0
    active.value = true
    await settle()
    assert.deepEqual(writes, [])

    state.clientHeight = 380
    scroller.observedClientHeight = 380
    await settle()
    assert.equal(follow.isFollowing(), true)
    assert.deepEqual(writes, [520])
})

test('a pending send takes precedence over restoring the remembered end', async t => {
    const { state, writes, follow, active, acquireSend } = fixture(t)
    await settle()
    active.value = false
    await settle()
    acquireSend()
    state.scrollHeight += 100
    active.value = true
    await settle()
    assert.deepEqual(writes, [])
    assert.equal(follow.isFollowing(), false)
})

test('a send stays placed until an arrival and the follow stops at the natural end', async t => {
    const { state, scroller, writes, follow } = fixture(t, { sendOwnsScroll: true })
    await settle()
    follow.onScroll()
    assert.equal(follow.isFollowing(), false)
    assert.equal(follow.followArrival(scroller), true)
    state.scrollHeight += 75
    await settle()
    assert.deepEqual(writes, [475])
})
