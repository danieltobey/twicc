/**
 * Send placement (fork spec F23) keeps a sent message visible until another
 * scroll takes over. The target is bounded by the transcript's natural end.
 *
 * - `apply()`: places the bubble within the reachable scroll range, once per anchor.
 * - `captureRows()` / `restoreRows()`: keep the view in place across a rows change.
 * - `writeKeepingApplied(write)`: runs a programmatic scroll write of the list without
 *   counting it as a user scroll since the apply.
 *
 * Values exposed by VirtualScroller arrive unwrapped through Vue's expose proxy: read
 * `scrollerRef.value?.totalHeight` (etc.) as plain values, never `.value` on them. The
 * geometry uses DOM values (`getScrollState()`); the scroller's reactive `totalHeight`,
 * `viewportHeight` and `positions` are the reactive triggers.
 */
import { computed, nextTick, watch } from 'vue'

import { captureEventScroll, planEventScrollRestore } from '../utils/chatEvents/scroll.js'

// Use the bubble edges, excluding its margins inside the virtual row. Before
// the row mounts, its estimated bounds give scrollToKey an initial target.
function sendTarget(scroller, row, placementHeight, scrollTop) {
    const bubble = scroller.$el?.querySelector(`.session-item[data-line-num="${row.key}"]`)
    const wrapper = bubble?.closest('.virtual-scroller-item')
    let top = row.top
    let bottom = top + row.height
    if (wrapper) {
        const rect = bubble.getBoundingClientRect()
        const origin = row.top - wrapper.getBoundingClientRect().top
        top = origin + rect.top
        bottom = origin + rect.bottom
    }
    // When the history cannot fill the upper half, leave a visible bubble in place.
    const midpointTarget = bottom - placementHeight / 2
    // A tall attachment or the first complete line can exceed the clamp budget.
    return Math.max(0, Math.min(top, midpointTarget < 0 ? scrollTop : midpointTarget))
}

/** The scroller cannot measure anything: KeepAlive detach, hidden tab, not mounted. */
function isHidden(scroller) {
    return !scroller || scroller.suspended || scroller.getScrollState().clientHeight === 0
}

/**
 * @param {Object} options
 * @param {import('vue').Ref<string>} options.sessionId
 * @param {import('vue').Ref<boolean>} options.enabled - True for a main chat. Subagents have no composer.
 * @param {import('vue').Ref<Object|null>} options.scrollerRef - The VirtualScroller instance.
 * @param {Object} options.store - The data store (localState.sendAnchors).
 */
export function useSendAnchor({ sessionId, enabled, scrollerRef, store }) {
    const anchor = computed(() => (enabled.value && store.localState.sendAnchors?.[sessionId.value]) || null)

    let appliedSeq = null
    let applyingSeq = null
    let releasedSeq = null
    let assistantPosition = null
    let placementViewport = null
    // Revision at the anchored position (input of scrolledSinceApply).
    let appliedRevision = null
    const anchorRow = computed(() => {
        const key = anchor.value?.rowLineNum
        return key != null ? scrollerRef.value?.positions?.findLast(row => row.key === key) : null
    })

    // Measure the available height once per send and per chat-stage resize.
    // Activity can resize the scrollport alone, even before the first text
    // arrives. Keep the same height for midpoint placement and bubble clamping.
    function getPlacementViewport(clientHeight) {
        const scroller = scrollerRef.value
        const current = anchor.value
        if (!current || !scroller) return null
        const stageHeight = scroller.$el?.closest?.('.chat-stage')?.clientHeight
        if (!stageHeight) return null
        if (placementViewport?.seq !== current.seq || placementViewport.stageHeight !== stageHeight) {
            const height = clientHeight ?? scroller.getScrollState().clientHeight
            if (!height) return null
            placementViewport = { seq: current.seq, stageHeight, height }
        }
        return placementViewport
    }

    function targetNow() {
        const scroller = scrollerRef.value
        const row = anchorRow.value
        if (!scroller || !row) return null
        const { clientHeight, scrollHeight, scrollTop } = scroller.getScrollState()
        if (!clientHeight) return null
        const end = Math.max(0, scrollHeight - clientHeight)
        const viewport = getPlacementViewport(clientHeight)
        if (assistantPosition?.seq === anchor.value.seq && assistantPosition.key === row.key
            && assistantPosition.stageHeight === viewport?.stageHeight) {
            // Only the activity footer changed. The assistant text follow handles it.
            return Math.min(end, Math.max(0, row.top + assistantPosition.offset))
        }
        return Math.min(end, sendTarget(scroller, row, viewport?.height ?? clientHeight, scrollTop))
    }

    function rememberAssistantPosition() {
        if (!isApplied() || isApplying() || scrolledSinceApply() || !anchorRow.value) return
        const scroller = scrollerRef.value
        const stageHeight = scroller.$el?.closest('.chat-stage')?.clientHeight
        if (!stageHeight) return
        assistantPosition = { seq: anchor.value.seq, key: anchorRow.value.key,
            stageHeight, offset: scroller.getScrollState().scrollTop - anchorRow.value.top }
    }

    function scrolledSinceApply() {
        return (anchor.value !== null && anchor.value.seq === releasedSeq)
            || scrollerRef.value?.getScrollRevision() !== appliedRevision
    }

    function isApplied() {
        return anchor.value !== null && appliedSeq === anchor.value.seq
    }

    function isApplying() {
        return applyingSeq !== null && applyingSeq === anchor.value?.seq
    }

    /**
     * A write keeps the "not scrolled since apply" state, never creates it. Exposed as
     * `writeKeepingApplied(write)` for the list's own position restores (streaming swap).
     */
    function writeKeepingApplied(scroller, write) {
        const kept = !scrolledSinceApply()
        write()
        if (kept) appliedRevision = scroller.getScrollRevision()
    }

    /** @returns {Promise<true|'missing'|'hidden'>} */
    async function apply() {
        const current = anchor.value
        if (!current) return 'missing'
        const scroller = scrollerRef.value
        if (isHidden(scroller)) return 'hidden'
        appliedSeq = current.seq
        applyingSeq = current.seq
        try {
            await nextTick()
            // The store may have followed the anchor (bubble -> real line) meanwhile, or ended it.
            if (anchor.value?.seq !== current.seq) return 'missing'
            const userRevision = scroller.getUserScrollRevision()
            const key = anchor.value.rowLineNum
            const initialTarget = targetNow()
            if (initialTarget === null || Math.abs(scroller.getScrollState().scrollTop - initialTarget) > 0.5) {
                const offset = initialTarget === null ? 0 : anchorRow.value.top - initialTarget
                await scroller.scrollToKey(key, { align: 'start', offset, isCurrent: () =>
                    anchor.value?.seq === current.seq && anchor.value.rowLineNum === key
                    && releasedSeq !== current.seq && scroller.getUserScrollRevision() === userRevision })
            }
            // A jump can end early when confirmation replaces its optimistic key.
            // Test the current rendered row to decide whether the send still exists.
            await nextTick()
            if (anchor.value?.seq !== current.seq) return 'missing'
            if (isHidden(scrollerRef.value)) {
                appliedSeq = null
                return 'hidden'
            }
            const target = targetNow()
            if (target === null) return 'missing'
            if (releasedSeq === current.seq || scroller.getUserScrollRevision() !== userRevision) {
                // The user scrolled during the settle: never undo it. The anchor stays applied,
                // the view counts as scrolled since apply.
                appliedRevision = null
                return true
            }
            // The rendered bubble and the live scrollport now give the exact position.
            if (Math.abs(scroller.getScrollState().scrollTop - target) > 0.5) scroller.setScrollTop(target)
            // Unconditional: apply defines the anchored position.
            appliedRevision = scroller.getScrollRevision()
            return true
        } finally {
            if (applyingSeq === current.seq) applyingSeq = null
        }
    }

    /**
     * Snapshot taken BEFORE a rows change (`rows`: the display rows before the change).
     */
    function captureRows(rows) {
        if (!enabled.value) return null
        const scroller = scrollerRef.value
        if (isHidden(scroller)) return null
        if (anchor.value && (isApplying() || !isApplied())) return null
        return captureEventScroll({ scroller, rows, intent: 0, follow: false })
    }

    /**
     * Restore after a rows change. Call it once the change is rendered (after nextTick);
     * `rows`: the display rows after the change.
     */
    function restoreRows(snapshot, rows) {
        if (!snapshot || !enabled.value) return
        const scroller = scrollerRef.value
        if (isHidden(scroller)) return
        const current = anchor.value
        if (current?.preservePosition && isApplied() && !isApplying() && !scrolledSinceApply()) {
            const target = targetNow()
            if (target !== null) {
                if (Math.abs(scroller.getScrollState().scrollTop - target) > 0.5) {
                    writeKeepingApplied(scroller, () => scroller.setScrollTop(target))
                }
                return
            }
        }
        // Keep the first visible rows ('bottom' cannot happen: captured with follow: false).
        const plan = planEventScrollRestore({ snapshot, rows, positions: scroller.positions,
            intent: 0, revision: scroller.getScrollRevision() })
        if (plan.action === 'anchor') writeKeepingApplied(scroller, () => scroller.scrollToAnchor(plan.anchor))
    }

    // Follow late row measurements and live viewport resizes while the send
    // owns the scroll. A manual scroll or assistant text follow takes it over.
    watch([anchorRow, () => anchor.value ? scrollerRef.value?.viewportHeight : null,
        () => anchor.value ? scrollerRef.value?.totalHeight : null], () => {
        const scroller = scrollerRef.value
        if (!anchor.value?.preservePosition || isHidden(scroller) || isApplying() || !isApplied() || scrolledSinceApply()) return
        const target = targetNow()
        if (target !== null && Math.abs(scroller.getScrollState().scrollTop - target) > 0.5) {
            writeKeepingApplied(scroller, () => scroller.setScrollTop(target))
        }
        if (assistantPosition?.seq === anchor.value.seq) rememberAssistantPosition()
    }, { flush: 'post' })

    return {
        anchor,
        getPlacementViewport,
        apply,
        captureRows,
        restoreRows,
        scrolledSinceApply,
        isApplied,
        isApplying,
        rememberAssistantPosition,
        releasePlacement() {
            releasedSeq = anchor.value?.seq ?? null
        },
        writeKeepingApplied: write => {
            const scroller = scrollerRef.value
            if (scroller) writeKeepingApplied(scroller, write)
            else write()
        },
    }
}
