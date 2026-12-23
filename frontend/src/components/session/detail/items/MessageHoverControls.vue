<script>
const activeControls = new WeakMap()
</script>

<script setup>
import { computed, inject, onBeforeUnmount, ref, watch } from 'vue'
import { useSettingsStore } from '../../../../stores/settings'
import MessageTimestamp from './MessageTimestamp.vue'
import MessageTokenUsage from './MessageTokenUsage.vue'

const props = defineProps({
    anchor: { type: Object, default: null },
    timestamp: { type: String, default: null },
    showRaw: Boolean,
    toggleRaw: { type: Function, default: null },
    copySource: { type: Function, default: null },
    entry: Boolean,
    tokenUsage: { type: Array, default: null },
    tokenUsageId: { type: String, default: null },
    tokenUsageTarget: { type: Object, default: null },
})

const settings = useSettingsStore()
const holdScrollPosition = inject('holdTranscriptScrollPosition', null)
const inline = computed(() => props.entry && settings.isTouchDevice)
const hasControls = computed(() => !!props.tokenUsage || !!props.toggleRaw || !!props.copySource || Number.isFinite(Date.parse(props.timestamp)))
const touchUsage = computed(() => !!props.tokenUsage && settings.isTouchDevice && !props.entry)
const overlay = ref(null)
const openedByTouch = ref(false)
let scroller = null
let row = null

function hide() {
    if (overlay.value?.matches(':popover-open')) overlay.value.hidePopover()
    if (scroller && activeControls.get(scroller)?.hide === hide) activeControls.delete(scroller)
    scroller?.removeEventListener('scroll', position)
    row?.removeEventListener('pointerleave', leave)
    if (openedByTouch.value) {
        document.removeEventListener('click', dismissTouchOverlay, true)
        openedByTouch.value = false
    }
    globalThis.window?.removeEventListener('resize', position)
    scroller = row = null
}

function position() {
    if (!overlay.value || !props.anchor || !scroller) return
    const bounds = scroller.getBoundingClientRect()
    const anchor = props.anchor.getBoundingClientRect()
    if (anchor.bottom <= bounds.top || anchor.top >= bounds.bottom) {
        hide()
        return
    }
    overlay.value.style.setProperty('--message-hover-available-width', `${bounds.width}px`)
    if (props.tokenUsage) {
        overlay.value.style.setProperty('--message-hover-available-height', `${bounds.bottom - bounds.top}px`)
    }
    // Overlap the row edge so the controls remain reachable across the width handle.
    const right = row?.getBoundingClientRect().right ?? anchor.right
    const start = props.entry ? Math.min(right - 22, anchor.right - 4) : right - 22
    overlay.value.style.left = `${Math.max(bounds.left, Math.min(start, bounds.right - overlay.value.offsetWidth))}px`
    // A details card adds padding above its first line. Use the summary label
    // as the vertical anchor so opening the body cannot move this reference.
    const summaryLabel = props.entry && props.anchor.querySelector(':scope > [slot="summary"] .items-details-summary-name')
    const top = summaryLabel ? summaryLabel.getBoundingClientRect().top : anchor.top
    overlay.value.style.top = `${Math.max(bounds.top, Math.min(top, bounds.bottom - overlay.value.offsetHeight))}px`
}

function show(event) {
    if (!overlay.value || event?.pointerType === 'touch' || overlay.value.matches(':popover-open')) return
    const container = props.anchor?.closest('.virtual-scroller')
    if (!container) return
    const previous = activeControls.get(container)
    // Touch focusing a second message precedes its click. Closing the first
    // readout at focus time would move the target before the click fires.
    if (event?.type === 'focusin' && (touchUsage.value || previous?.openedByTouch.value)
        && !props.anchor.matches(':focus-visible')) return
    previous?.hide()
    activeControls.set(container, { hide, openedByTouch })
    scroller = container
    row = props.anchor.closest('.virtual-scroller-item')
    overlay.value.showPopover()
    scroller.addEventListener('scroll', position, { passive: true })
    if (!props.entry) row?.addEventListener('pointerleave', leave)
    window.addEventListener('resize', position, { passive: true })
    position()
    if (touchUsage.value && event?.type === 'focusin' && event.target === props.anchor
        && props.anchor.matches(':focus-visible')) revealTouchUsage()
}

function dismissTouchOverlay(event) {
    const path = event.composedPath()
    if (!path.includes(props.anchor) && !path.includes(overlay.value)) hide()
}

function revealTouchUsage() {
    if (openedByTouch.value || !overlay.value?.matches(':popover-open')) return
    holdScrollPosition?.()
    openedByTouch.value = true
    // Close after pointer release so removing the readout cannot shift the
    // target the user is about to activate.
    document.addEventListener('click', dismissTouchOverlay, true)
}

function tapMessage(event) {
    const path = event.composedPath()
    const anchorIndex = path.indexOf(props.anchor)
    if (event.defaultPrevented || anchorIndex < 0 || window.getSelection()?.isCollapsed === false
        || path.slice(0, anchorIndex).some(node => node.matches?.('a, button, input, summary, wa-button, [role="button"]'))) return
    show()
    revealTouchUsage()
}

function leave(event) {
    if (openedByTouch.value) return
    const next = event.relatedTarget
    if (overlay.value?.contains(next) || (props.entry ? props.anchor : row)?.contains(next)
        || props.anchor?.matches(':focus-within')) return
    hide()
}

function blur(event) {
    if (openedByTouch.value) return
    if (!props.anchor?.contains(event.relatedTarget) && !overlay.value?.contains(event.relatedTarget)
        && !props.anchor?.matches(':hover') && !overlay.value?.matches(':hover')) hide()
}

function dismissWithEscape(event) {
    if (event.key === 'Escape' && props.tokenUsage) hide()
}

watch([() => props.anchor, inline, hasControls, touchUsage], ([anchor, isInline, available, canTap], _, cleanup) => {
    if (!anchor || isInline || !available) return
    anchor.addEventListener('pointerenter', show)
    anchor.addEventListener('pointerleave', leave)
    anchor.addEventListener('focusin', show)
    anchor.addEventListener('focusout', blur)
    if (canTap) anchor.addEventListener('click', tapMessage)
    anchor.addEventListener('keydown', dismissWithEscape)
    cleanup(() => {
        anchor.removeEventListener('pointerenter', show)
        anchor.removeEventListener('pointerleave', leave)
        anchor.removeEventListener('focusin', show)
        anchor.removeEventListener('focusout', blur)
        if (canTap) anchor.removeEventListener('click', tapMessage)
        anchor.removeEventListener('keydown', dismissWithEscape)
        hide()
    })
}, { immediate: true })
watch([() => props.timestamp, () => props.toggleRaw, () => props.copySource, () => props.tokenUsage], position, { flush: 'post' })
onBeforeUnmount(hide)
</script>

<template>
    <div v-if="hasControls" ref="overlay" class="message-hover-controls"
        :class="{ 'message-hover-controls--entry': entry, 'message-hover-controls--inline': inline, 'message-hover-controls--usage': tokenUsage && !touchUsage }"
        :popover="inline ? null : 'manual'" @pointerleave="leave" @focusout="blur" @click.stop.prevent @keydown.stop="dismissWithEscape">
        <MessageTimestamp :timestamp="timestamp" inline />
        <wa-button v-if="toggleRaw" appearance="plain" size="small"
            :title="$t(showRaw ? 'markdown.tools.showRenderedMessage' : 'markdown.tools.showMarkdownMessage')"
            :aria-label="$t(showRaw ? 'markdown.tools.showRenderedMessage' : 'markdown.tools.showMarkdownMessage')"
            @click="toggleRaw">
            <wa-icon :name="showRaw ? 'eye' : 'code'"></wa-icon>
        </wa-button>
        <wa-button v-if="copySource" appearance="plain" size="small" :title="$t('markdown.tools.copyRaw')"
            :aria-label="$t('markdown.tools.copyRaw')" @click="copySource">
            <wa-icon name="copy"></wa-icon>
        </wa-button>
        <MessageTokenUsage v-if="tokenUsage && !touchUsage" :id="tokenUsageId" :usage="tokenUsage" />
    </div>
    <!-- Touch expands the readout after the message, leaving the right-column
         actions in place and keeping neighboring messages unobstructed. -->
    <Teleport v-if="touchUsage && tokenUsageTarget" :to="tokenUsageTarget">
        <MessageTokenUsage v-show="openedByTouch" :id="tokenUsageId" :usage="tokenUsage" inline />
    </Teleport>
</template>

<style scoped>
.message-hover-controls:popover-open,
.message-hover-controls--inline {
    display: flex;
    align-items: center;
    gap: var(--wa-space-2xs);
    color: var(--wa-color-text-normal);
    font-size: var(--wa-font-size-xs);
}

.message-hover-controls:popover-open {
    position: fixed;
    inset: auto;
    margin: 0;
    flex-wrap: wrap;
    width: max-content;
    max-width: min(var(--message-hover-available-width, 100vw), 144px);
    padding: var(--wa-space-3xs) var(--wa-space-2xs);
    border: 0;
    background: transparent;
}

.message-hover-controls--entry:popover-open {
    max-width: min(var(--message-hover-available-width, 100vw), 11rem);
}

.message-hover-controls--usage:popover-open {
    max-width: min(var(--message-hover-available-width, 100vw), 15rem);
}

.message-hover-controls--inline {
    flex: none;
    height: 0;
    margin-inline-start: auto;
}
</style>
