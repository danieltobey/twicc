import { nextTick, onScopeDispose, unref, watch } from 'vue'
import { contentEndVisible } from '../utils/endVisibility.js'

/**
 * Hold the main chat at its content end across live updates and layout changes.
 * The scroll position can briefly be above the end while rows are measuring.
 * Keep ownership across that gap until a scroll or navigation takes over.
 */
export function useChatEndFollow({ scrollerRef, active, sessionId, tailHeight, canPlace, canCaptureScroll, onFollow }) {
    let owner = null
    let paused = false
    let pausedTop = null
    let resumeFrame = null

    function stop() {
        owner = null
        paused = false
        pausedTop = null
        if (resumeFrame !== null) cancelAnimationFrame(resumeFrame)
        resumeFrame = null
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
            && !contentEndVisible(state, scroller.getTailHeight())
    }

    function capture(scroller = scrollerRef.value, state) {
        if (paused || !ready(scroller)) return false
        state ??= scroller.getScrollState()
        if (isFollowing(scroller)) {
            if (!movedAway(scroller, state)) return true
            stop()
            return false
        }
        if (!state.clientHeight || !contentEndVisible(state, scroller.getTailHeight())) return false
        owner = { scroller, state, sessionId: sessionId.value,
            revision: scroller.getScrollRevision(), correction: scroller.anchorCorrectionSeq }
        onFollow()
        return true
    }

    function onScroll() {
        const scroller = scrollerRef.value
        if (!ready(scroller)) return
        const state = scroller.getScrollState()
        if (pausedTop !== null && Math.abs(state.scrollTop - pausedTop) > 1) stop()
        if (isFollowing(scroller)) {
            if (movedAway(scroller, state)) stop()
            return
        }
        if (canCaptureScroll()) capture(scroller, state)
    }

    function onInput(event) {
        if (!active.value) return
        const scroller = scrollerRef.value
        if (event.type === 'touchstart'
            || (event.type === 'pointerdown' && event.target !== scroller?.$el)
            || (event.type === 'wheel' && (event.deltaY >= 0 || scroller?.getScrollState().scrollTop <= 0))) {
            // The virtualizer counts clicks and touch starts before it knows
            // whether they pan. Keep following through a click or a tap.
            if (owner && owner.scroller === scroller && owner.revision === scroller.getScrollRevision() - 1) {
                owner.revision++
            }
            return
        }
        pause(scroller?.getScrollState().scrollTop)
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
            const target = Math.max(0, state.scrollHeight - state.clientHeight - scroller.getTailHeight())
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

    watch([active, sessionId, scrollerRef], ([visible]) => {
        stop()
        if (visible && canCaptureScroll()) capture()
    }, { flush: 'post' })

    watch(() => active.value
        ? [scrollerRef.value?.totalHeight, scrollerRef.value?.observedClientHeight, tailHeight.value]
        : null, layout, { flush: 'post' })

    onScopeDispose(stop)
    return { capture, followArrival, isFollowing, layout, onInput, onScroll, pause, stop }
}
