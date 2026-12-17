import test from 'node:test'
import assert from 'node:assert/strict'
import { effectScope, nextTick, reactive, ref, shallowRef } from 'vue'
import { useChatEndFollow } from './useChatEndFollow.js'

function fixture(t, { scrollTop = 400, tail = 0, sendOwnsScroll = false } = {}) {
    let revision = 0
    const state = { scrollTop, scrollHeight: 800 + tail, clientHeight: 400 }
    const writes = []
    const tailHeight = ref(0)
    const active = ref(false)
    const scroller = reactive({
        totalHeight: 800,
        observedClientHeight: 400,
        getScrollState: () => ({ ...state }),
        getTailHeight: () => tail,
        getScrollRevision: () => revision,
        setScrollTop(top) {
            revision++
            state.scrollTop = top
            writes.push(top)
        },
    })
    const scope = effectScope()
    t.after(() => scope.stop())
    const follow = scope.run(() => useChatEndFollow({
        scrollerRef: shallowRef(scroller), active, sessionId: ref('s'), tailHeight,
        canPlace: () => true,
        canCaptureScroll: () => !sendOwnsScroll,
        onFollow: () => { sendOwnsScroll = false },
    }))
    active.value = true
    return { state, scroller, writes, follow, navigate: () => revision++ }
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
    assert.equal(follow.isFollowing(), true)
    follow.layout()
    await settle()
    assert.deepEqual(writes, [430])
})

test('a send stays placed until an arrival and the follow stops at the end of content above its tail', async t => {
    const { state, scroller, writes, follow } = fixture(t, { scrollTop: 450, tail: 100, sendOwnsScroll: true })
    await settle()
    follow.onScroll()
    assert.equal(follow.isFollowing(), false)
    assert.equal(follow.followArrival(scroller), true)
    state.scrollHeight += 75
    await settle()
    assert.deepEqual(writes, [475])
})
