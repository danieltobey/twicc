import { nextTick, onScopeDispose, unref, watch } from 'vue'
import { contentEndVisible } from '../utils/endVisibility.js'

/**
 * Hold the main chat at its content end across live updates and layout changes.
 * The scroll position can briefly be above the end while rows are measuring.
 * Keep ownership across that gap until a scroll or navigation takes over.
 */
export function useChatEndFollow({ scrollerRef, active, sessionId, canPlace, canCaptureScroll, onFollow }) {
    // A cached chat keeps the reader's choice when its scroller detaches.
    // The owner and its queued write belong to one visible scrollport.
    let stickToEnd = null
    let owner = null
    let lastScroll = null
    let inputScroll = null
    let touchY = null
    let resumePending = false
    let paused = false
    let pausedTop = null
    let resumeFrame = null

    function release() {
        owner = null
        lastScroll = null
        inputScroll = null
        touchY = null
        resumePending = false
        paused = false
        pausedTop = null
        if (resumeFrame !== null) cancelAnimationFrame(resumeFrame)
        resumeFrame = null
    }

    function stop() {
        stickToEnd = false
        release()
    }

    function pause(top = null) {
        stop()
        if (!active.value) return
        paused = true
        pausedTop = top
        // Input arrives before the browser moves the scrollport. A row update
        // in that interval must not see the old position and take scroll back.
        resumeFrame = requestAnimationFrame(() => {
            paused = false
            pausedTop = null
            resumeFrame = null
        })
    }

    function ready(scroller) {
        return active.value && scroller && !unref(scroller.suspended) && canPlace()
    }

    function isFollowing(scroller = scrollerRef.value) {
        if (!owner || !ready(scroller)) return false
        if (owner.scroller === scroller && owner.sessionId === sessionId.value
            && owner.revision === scroller.getScrollRevision()) return true
        owner = null
        return false
    }

    function movedAway(scroller, state) {
        const before = owner.state
        // A scrollbar or browser action can scroll without a DOM input event.
        // A layout clamp or virtualizer compensation keeps the existing owner.
        return state.scrollTop < before.scrollTop && state.clientHeight === before.clientHeight
            && state.scrollHeight === before.scrollHeight && scroller.anchorCorrectionSeq === owner.correction
            && !contentEndVisible(state)
    }

    function recordScroll(scroller, state) {
        const sample = { state, revision: scroller.getScrollRevision(), correction: scroller.anchorCorrectionSeq }
        lastScroll = sample
        return sample
    }

    function takeOwnership(scroller, state) {
        stickToEnd = true
        inputScroll = null
        owner = { ...recordScroll(scroller, state), scroller, sessionId: sessionId.value }
        onFollow()
    }

    function reachedEndByScrolling(scroller, state) {
        const revision = scroller.getScrollRevision()
        // A wheel or key can reach the end in the same frame as new row
        // measurements. Its movement still counts while the layout is changing.
        if (inputScroll && revision === inputScroll.revision && state.scrollTop > inputScroll.top
            && performance.now() - inputScroll.at <= 500) return true
        // Native scrollbar drags may have no input event on the scrollport.
        return lastScroll && state.scrollTop > lastScroll.state.scrollTop
            && state.scrollHeight === lastScroll.state.scrollHeight
            && state.clientHeight === lastScroll.state.clientHeight
            && revision === lastScroll.revision
            && scroller.anchorCorrectionSeq === lastScroll.correction
    }

    function capture(scroller = scrollerRef.value, state, explicit = false) {
        if (paused || !ready(scroller)) return false
        state ??= scroller.getScrollState()
        if (isFollowing(scroller)) {
            if (!movedAway(scroller, state)) return true
            stop()
            recordScroll(scroller, state)
            return false
        }
        if (!state.clientHeight || !contentEndVisible(state)) return false
        // A remembered reader can re-arm by scrolling down, or with Go Bottom.
        // A restored or clamped position at the end is just layout.
        if (stickToEnd === false && !explicit && !reachedEndByScrolling(scroller, state)) return false
        takeOwnership(scroller, state)
        return true
    }

    function onScroll() {
        const scroller = scrollerRef.value
        if (!ready(scroller)) return
        const state = scroller.getScrollState()
        if (pausedTop !== null && Math.abs(state.scrollTop - pausedTop) > 1) {
            paused = false
            pausedTop = null
        }
        if (isFollowing(scroller)) {
            if (movedAway(scroller, state)) {
                stop()
                recordScroll(scroller, state)
            }
            return
        }
        if (canCaptureScroll()) capture(scroller, state)
        recordScroll(scroller, state)
    }

    function onInput(event) {
        if (!active.value) return
        const scroller = scrollerRef.value
        const state = scroller?.getScrollState()
        if (!state) return
        const revision = scroller.getScrollRevision()
        // Compositor scrolling can already have moved the DOM by the time the
        // wheel or touch notification arrives on the main thread.
        const previousTop = lastScroll?.revision === revision - 1
            ? Math.min(lastScroll.state.scrollTop, state.scrollTop)
            : state.scrollTop
        const downwardKey = event.type === 'keydown'
            && (['ArrowDown', 'PageDown', 'End'].includes(event.key) || (event.key === ' ' && !event.shiftKey))
        const downwardWheel = event.type === 'wheel' && event.deltaY > 0
        const touchMove = event.type === 'touchmove'
        const currentTouchY = event.touches?.length === 1 ? event.touches[0].clientY : null
        // The finger moves up to scroll towards the transcript end.
        const touchTowardsEnd = touchMove && currentTouchY !== null && touchY !== null && currentTouchY < touchY
        const unchangedTouch = touchMove && currentTouchY === touchY
        if (touchMove || event.type === 'touchstart') touchY = currentTouchY
        if (event.type === 'touchstart' || event.type === 'pointerdown' || downwardKey
            || downwardWheel || touchTowardsEnd || unchangedTouch || state.scrollTop <= 0) {
            // The virtualizer counts clicks and touch starts before it knows
            // whether they pan. Keep following through a click or a tap.
            if (owner && owner.scroller === scroller && owner.revision === revision - 1) {
                owner.revision = revision
            }
            if (downwardWheel || downwardKey || touchTowardsEnd
                || (event.type === 'pointerdown' && event.target === scroller.$el)) {
                inputScroll = { top: previousTop, revision, at: performance.now() }
                if (!owner && canCaptureScroll() && state.scrollTop > previousTop) capture(scroller, state)
            }
            recordScroll(scroller, state)
            return
        }
        pause(previousTop)
        if (touchMove) {
            touchY = currentTouchY
            inputScroll = { top: previousTop, revision, at: performance.now() }
        }
        recordScroll(scroller, state)
    }

    let queuedOwner = null
    function layout() {
        if (!isFollowing() || queuedOwner === owner) return
        const requested = owner
        queuedOwner = requested
        nextTick(() => {
            if (queuedOwner !== requested) return
            queuedOwner = null
            const scroller = scrollerRef.value
            if (owner !== requested || !isFollowing(scroller)) return
            const state = scroller.getScrollState()
            if (!state.clientHeight) return
            const target = Math.max(0, state.scrollHeight - state.clientHeight)
            if (Math.abs(state.scrollTop - target) > 1) {
                scroller.setScrollTop(target)
                state.scrollTop = scroller.getScrollState().scrollTop
            }
            owner.state = state
            owner.revision = scroller.getScrollRevision()
            owner.correction = scroller.anchorCorrectionSeq
        })
    }

    function followArrival(scroller) {
        if (!capture(scroller)) return false
        layout()
        return true
    }

    function resume(scroller = scrollerRef.value) {
        resumePending = false
        if (paused || !canCaptureScroll() || !ready(scroller)) return
        if (!isFollowing(scroller)) {
            const state = scroller.getScrollState()
            if (!state.clientHeight) {
                resumePending = stickToEnd === true
                return
            }
            if (stickToEnd === true) takeOwnership(scroller, state)
            else if (stickToEnd === null) capture(scroller, state)
            recordScroll(scroller, state)
        }
        layout()
    }

    watch([active, sessionId, scrollerRef, () => unref(scrollerRef.value?.suspended)],
        ([visible, id, , suspended], [, previousId]) => {
        if (id !== previousId) stickToEnd = null
        release()
        if (visible && !suspended) resume()
    }, { flush: 'post' })

    watch(() => active.value
        ? [scrollerRef.value?.totalHeight, scrollerRef.value?.observedClientHeight]
        : null, () => {
        if (resumePending) resume()
        else layout()
    }, { flush: 'post' })

    onScopeDispose(release)
    return {
        capture, followArrival, isFollowing, layout, onInput, onScroll, pause, release, resume,
        reachedEnd: scroller => capture(scroller, undefined, true),
    }
}
