// Main chat wiring. The composable tests cover the scroll geometry.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { nextTick, ref, shallowRef, watch, unref } from 'vue'
import { contentEndVisible } from '../../../utils/endVisibility.js'

const source = readFileSync(new URL('./SessionItemsList.vue', import.meta.url), 'utf8')

/** The body of the function `name` (from its declaration to the first line `}` at column 0). */
function functionSource(name) {
    const start = source.search(new RegExp(`\\n(async )?function ${name}\\(`))
    assert.ok(start >= 0, `function ${name} exists`)
    const end = source.indexOf('\n}', start + 1)
    return source.slice(start, end + 2)
}

/** The source from `marker` to the first `endMarker` after it (included). */
function blockFrom(marker, endMarker) {
    const start = source.indexOf(marker)
    assert.ok(start >= 0, marker)
    const end = source.indexOf(endMarker, start)
    assert.ok(end > start, endMarker)
    return source.slice(start, end + endMarker.length)
}

test('only main chats anchor sends and follow assistant text', () => {
    assert.ok(source.includes('const isMainChat = computed(() => !props.parentSessionId)'))
    assert.ok(source.includes('const followsBottom = () => !isMainChat.value'))
    for (const helper of ['useSendAnchor', 'useAssistantTextFollow']) {
        assert.match(blockFrom(helper + '({', '})'), /enabled: isMainChat/)
    }
})

test('placements go through placeAtBottomOrAnchor', () => {
    for (const name of ['onScrollerBecameVisible', 'handleRetry', 'onComputeCompleted']) {
        const body = functionSource(name)
        assert.match(body, /placeAtBottomOrAnchor\(/, name)
        assert.doesNotMatch(body, /scrollToBottomUntilStable\(/, name)
    }
    const sessionWatcher = blockFrom('watch([() => props.sessionId, session', '}, { immediate: true })')
    assert.match(sessionWatcher, /await placeAtBottomOrAnchor\(\{ isInitial: isFirstLoad \}\)/)
    assert.doesNotMatch(sessionWatcher, /scrollToBottomUntilStable\(/)
    assert.ok(sessionWatcher.includes('if (!isFirstLoad && !sessionChanged) return'))
})

test('placeAtBottomOrAnchor keeps a scrolled anchor, applies a live one, and falls back to the bottom', () => {
    const body = functionSource('placeAtBottomOrAnchor')
    assert.match(body, /sendAnchor\.isApplied\(\) && sendAnchor\.scrolledSinceApply\(\)/)
    assert.match(body, /await sendAnchor\.apply\(\)/)
    assert.match(body, /store\.endSendAnchor\(props\.sessionId\)/)
    assert.match(body, /pendingScrollToBottom = \{ isInitial: !!options\.isInitial \}/)
    assert.match(body, /await scrollToBottomUntilStable\(options\)/)
})

test('a send applies the anchor after stopping every bottom-follow operation', () => {
    const watcher = blockFrom('watch(() => sendAnchor.anchor.value?.seq,', '\n})')
    assert.match(watcher, /stopBottomFollowOperations\(\)[\s\S]*await placeAtBottomOrAnchor\(\)/)
    assert.match(functionSource('onUserScroll'), /stopBottomFollowOperations\(\)/)
    const stop = functionSource('stopBottomFollowOperations')
    for (const part of ['edgeScrollOperation.cancelled = true', 'isAutoScrollingToBottom.value = false',
        'pendingScrollToBottom = null', 'resolveStability()']) {
        assert.ok(stop.includes(part), part)
    }
})

test('a send made while the list is inactive is applied on return', () => {
    const body = functionSource('handlePostResume')
    assert.match(body, /followsBottom\(\)\s+&& itemCountAtDeactivation !== null/,
        'only subagents follow the bottom on return')
    assert.match(body, /mainChatEndFollow\.resume\(scroller\)/)
    assert.match(body, /isMainChat\.value && !sendAnchor\.isApplying\(\) && sendAnchor\.anchor\.value && !sendAnchor\.isApplied\(\)/)
    assert.match(body, /placeAtBottomOrAnchor\(\)/)
})

test('scroll events reach the end follower and row changes reach the send anchor', () => {
    assert.match(functionSource('onGapScroll'), /mainChatEndFollow\.onScroll\(\)/)
    assert.match(source, /const snapshot = sendAnchor\.captureRows\(previous\)/)
    assert.match(source, /sendAnchor\.restoreRows\(snapshot, displayItems\.value\)/)
})

test('search navigation expands the matching message before scrolling', () => {
    assert.match(functionSource('handleSearchNavigate'), /userMessageClamp\.expandForSearch\(lineNum\)[\s\S]*scrollToLineNum\(lineNum\)/)
    assert.doesNotMatch(functionSource('scrollToLineNum'), /expandForSearch/)
})

test('the message row gets its own clamp and expansion state', () => {
    assert.ok(source.includes(':clamp-max-height="userMessageClamp.budgetFor(item)"'))
    assert.ok(source.includes(':clamp-expanded="userMessageClamp.isExpanded(item.lineNum)"'))
    assert.ok(source.includes('@toggle-clamp="userMessageClamp.toggle(item.lineNum, $event)"'))
    assert.match(functionSource('rowMemo'), /userMessageClamp\.budgetFor\(item\)/)
    assert.match(functionSource('rowMemo'), /userMessageClamp\.isExpanded\(item\.lineNum\)/)
})

test('the transcript bounds use the actual rows and preserve the follow switch', () => {
    const template = source.slice(source.indexOf('<template>'))
    assert.doesNotMatch(template, /:tail-(?:height|content-below)=/)
    assert.ok(source.includes(':follow-bottom="!isMainChat"'))
})

test('the event transaction is skipped in the main chat', () => {
    const transaction = blockFrom('// Event structural scroll transaction.', '// End event structural scroll transaction.')
    const watcherStart = transaction.indexOf('watch(displayItems, (next, previous) => {')
    assert.ok(watcherStart >= 0)
    const firstLine = transaction.slice(watcherStart).split('\n')[1].trim()
    assert.equal(firstLine, 'if (isMainChat.value) return')
})

test('unmount keeps an optimistic main-chat anchor until the store can confirm its row', () => {
    const cleanup = blockFrom('onBeforeUnmount(() => {\n    if (!props.parentSessionId', '\n})')
    assert.match(cleanup, /if \(!props\.parentSessionId && !isOptimisticUserLineNum\(sendAnchor\.anchor\.value\?\.rowLineNum\)\)/)
    assert.match(cleanup, /store\.endSendAnchor\(props\.sessionId\)/)
})

test('the streaming swap restore keeps the anchor applied in the main chat', () => {
    const hook = blockFrom("if (name !== '_retireStreamingBlocks') return", '\n})')
    assert.ok(hook.includes('if (isMainChat.value) sendAnchor.writeKeepingApplied(() => scroller.setScrollTop(saved))'))
    assert.equal(hook.split('setScrollTop(').length - 1, 2, 'no other write in the swap restore')
})

// placeAtBottomOrAnchor, run from the real source with fakes.
function placement({ anchor = { seq: 1 }, applied = false, scrolled = false, applying = false, result = true,
    follow = false, state, during } = {}) {
    const calls = []
    const anchorRef = ref(anchor)
    const sendAnchor = {
        anchor: anchorRef,
        isApplying: () => applying,
        isApplied: () => applied,
        scrolledSinceApply: () => scrolled,
        releasePlacement: () => calls.push('release placement'),
        apply: async () => { calls.push('apply'); during?.(anchorRef); return result },
    }
    const deps = {
        sendAnchor, isInitialScrolling: ref(true), props: { sessionId: 's' },
        followMainChat: ref(follow), scrollerRef: ref(state && { getScrollState: () => state }), contentEndVisible,
        mainChatEndFollow: { reachedEnd: () => calls.push('follow end') },
        assistantTextFollow: { onLayout: () => calls.push('check assistant text') },
        store: { endSendAnchor: id => { calls.push(`end ${id}`); anchorRef.value = null } },
        scrollToBottomUntilStable: async options => calls.push(['bottom', options]),
    }
    const api = new Function(...Object.keys(deps), `let pendingScrollToBottom = null
        let scrollIntent = 0
        ${functionSource('placeAtBottomOrAnchor')}
        return { place: placeAtBottomOrAnchor, pending: () => pendingScrollToBottom }`)(...Object.values(deps))
    return { ...api, calls, isInitialScrolling: deps.isInitialScrolling }
}

test('placeAtBottomOrAnchor: no anchor places at the bottom', async () => {
    const v = placement({ anchor: null })
    await v.place({ isInitial: true })
    assert.deepEqual(v.calls, [['bottom', { isInitial: true }]])
})

test('placeAtBottomOrAnchor: an apply in flight owns the placement and the reveal', async () => {
    const v = placement({ applying: true, applied: true, scrolled: true })
    await v.place({ isInitial: true })
    assert.deepEqual(v.calls, [])
    assert.equal(v.isInitialScrolling.value, true)
})

test('placeAtBottomOrAnchor: an anchor scrolled away from stays put and ends the reveal', async () => {
    const v = placement({ applied: true, scrolled: true })
    await v.place({ isInitial: true })
    assert.deepEqual(v.calls, [])
    assert.equal(v.isInitialScrolling.value, false)
})

test('placeAtBottomOrAnchor: an applied anchor ends the reveal', async () => {
    const v = placement({ result: true })
    await v.place()
    assert.deepEqual(v.calls, ['apply', 'check assistant text'])
    assert.equal(v.isInitialScrolling.value, false)
})

test('a send at the natural end hands off to follow before acknowledgement', async () => {
    const state = { scrollHeight: 1000, clientHeight: 400, scrollTop: 600 }
    const short = placement({ follow: true, state })
    await short.place()
    assert.deepEqual(short.calls, ['apply', 'release placement', 'follow end', 'check assistant text'])

    const long = placement({ follow: true, state: { ...state, scrollTop: 450 } })
    await long.place()
    assert.deepEqual(long.calls, ['apply', 'check assistant text'])

    const moved = placement({ follow: true, state, scrolled: true })
    await moved.place()
    assert.deepEqual(moved.calls, ['apply', 'check assistant text'])
})

test('placeAtBottomOrAnchor: a hidden panel defers the placement and keeps the anchor', async () => {
    const v = placement({ result: 'hidden' })
    v.isInitialScrolling.value = false
    await v.place({ isInitial: true })
    assert.deepEqual(v.calls, ['apply'])
    assert.deepEqual(v.pending(), { isInitial: true })
    assert.equal(v.isInitialScrolling.value, true, 'the list stays hidden until the anchor applies')
})

test('placeAtBottomOrAnchor: a missing row ends the anchor, then places at the bottom', async () => {
    const v = placement({ result: 'missing' })
    await v.place({ isInitial: true })
    assert.deepEqual(v.calls, ['apply', 'end s', ['bottom', { isInitial: true }]])
})

test('placeAtBottomOrAnchor: a superseded apply leaves the newer anchor alone', async () => {
    const v = placement({ result: 'missing', during: anchor => { anchor.value = { seq: 2 } } })
    await v.place()
    assert.deepEqual(v.calls, ['apply'], 'neither ends the new anchor nor scrolls')
})

test('the main chat rows watcher skips history restoration when row keys are unchanged', () => {
    assert.ok(source.includes('next === previous || sameRowKeys(previous, next)'))
    const sameRowKeys = new Function(`${functionSource('sameRowKeys')}; return sameRowKeys`)()
    const rows = keys => keys.map(lineNum => ({ lineNum }))
    assert.equal(sameRowKeys(rows([1, 2, -2001]), rows([1, 2, -2001])), true)
    assert.equal(sameRowKeys(rows([1, 2, -2001]), rows([1, 2, 3])), false)
    assert.equal(sameRowKeys(rows([1, 2]), rows([1, 2, 3])), false)
    assert.equal(sameRowKeys(undefined, rows([1])), false)
})

test('main chat routes new transcript lines and stream growth to content end follow', async () => {
    const displayItems = shallowRef([{ lineNum: 1 }])
    const latestTranscriptLine = ref(1), latestStream = shallowRef(null), followMainChat = ref(true)
    const state = { scrollTop: 400, scrollHeight: 800, clientHeight: 400 }
    const scrollerRef = shallowRef({ getScrollState: () => state })
    const calls = []
    const props = { sessionId: 's', viewActive: true }
    const sendAnchor = {
        anchor: ref(null), isApplying: () => false, releasePlacement() {},
        captureRows: () => ({}), restoreRows: () => calls.push('restore'),
    }
    const init = new Function('deps', `
        const { watch, nextTick, unref, displayItems, latestTranscriptLine, latestStream,
            scrollerRef, props, sendAnchor, sessionActive, isMainChat, mainChatEndFollow } = deps
        ${functionSource('sameRowKeys')}
        const readTranscriptLine = () => latestTranscriptLine.value
        let publishedTranscriptLine = readTranscriptLine()
        return ${blockFrom('watch([displayItems, latestStream,', "}, { flush: 'pre' })")}
    `)
    const stop = init({
        watch, nextTick, unref, displayItems, latestTranscriptLine, latestStream,
        followMainChat, scrollerRef, props, sendAnchor, sessionActive: ref(true), isMainChat: ref(true),
        mainChatEndFollow: {
            isFollowing: () => false,
            followArrival(scroller) {
                if (!contentEndVisible(scroller.getScrollState())) return false
                calls.push('follow')
                return true
            },
        },
    })
    async function append(lineNum) {
        latestTranscriptLine.value = lineNum
        displayItems.value = [...displayItems.value, { lineNum }]
        await nextTick()
        await nextTick()
    }
    try {
        await append(2)
        assert.deepEqual(calls.splice(0), ['follow'])
        latestStream.value = { text: 'New text in the same row' }
        await nextTick()
        await nextTick()
        assert.deepEqual(calls.splice(0), ['follow'])

        state.scrollTop -= 20
        await append(3)
        assert.deepEqual(calls.splice(0), ['restore'])

        state.scrollTop += 20
        latestTranscriptLine.value = 4
        await nextTick()
        displayItems.value = displayItems.value.map(row => ({ ...row }))
        await nextTick()
        assert.deepEqual(calls.splice(0), ['follow'], 'a tool grouped into an existing row keeps the same row keys')

        sendAnchor.anchor.value = { seq: 2 }
        await append(5)
        assert.deepEqual(calls.splice(0), ['restore'], 'a new send retains authority over its placement')
        sendAnchor.anchor.value = { seq: 2, rowLineNum: 6 }
        await append(6)
        assert.deepEqual(calls.splice(0), ['restore'], 'acknowledging the send preserves its placement')
        await append(7)
        assert.deepEqual(calls, ['follow'])
    } finally {
        stop()
    }
})
