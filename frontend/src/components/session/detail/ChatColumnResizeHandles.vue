<script setup>
// Drag handles on both edges of the centered chat column (Settings › Display). Each
// handle sits in the gap just outside one edge, or just inside the panel's edge when the
// column leaves no gap, over the whole conversation area. It shows a thin grip line only
// when hovered, dragged or focused. Dragging resizes the column symmetrically, up to the
// panel's width, live through the `live-width` event (the chat list binds the width it
// emits on its root while a drag runs: no store write per pixel), and saves the synced
// width once on release. Esc cancels a drag, a double-click resets the default width,
// Left/Right arrows step by 5.
import { ref, computed, watch, nextTick, onBeforeUnmount } from 'vue'
import { useI18n } from 'vue-i18n'
import { useResizeObserver } from '@vueuse/core'
import { useSettingsStore } from '../../../stores/settings'
import {
    CHAT_COLUMN_WIDTH_DEFAULT,
    CHAT_COLUMN_WIDTH_MAX,
    CHAT_COLUMN_WIDTH_MIN,
    chatColumnDragWidth,
    chatColumnKeyWidth,
} from '../../../utils/chatColumn.js'

const props = defineProps({
    // The element carrying --chat-column-max-width (the chat list's root).
    columnRoot: { type: Object, default: null },
    // The conversation's scroller: the column is centered in its content box, left of
    // its scrollbar gutter; wheel events over a handle are passed on to it.
    scrollerEl: { type: Object, default: null },
})

// The width shown during a drag (chars), or null when no drag runs. The parent binds it on
// the column's root: a DOM write here would be undone by the parent's next render, which
// patches the root's bound style back to the saved width.
const emit = defineEmits(['live-width'])

const PROPERTY = '--chat-column-max-width'
// Room left for a scrollbar drawn over the content (no gutter, e.g. Firefox on Linux), so
// that the right handle never covers it.
const OVERLAY_SCROLLBAR_PX = 12

const { t } = useI18n()
const settingsStore = useSettingsStore()

const wrapperRef = ref(null)
const gutterPx = ref(0)
const overlayScrollbarPx = computed(() => gutterPx.value > 0 ? 0 : OVERLAY_SCROLLBAR_PX)
// False when the panel is not wider than the narrowest column: no width would show.
const canResize = ref(false)
// Width shown while dragging (aria-valuenow); null when idle.
const dragChars = ref(null)
const dragSide = ref(null)

const currentChars = computed(() => dragChars.value ?? settingsStore.getChatColumnWidth)

/** The column's width in pixels, as computed on its root (the property is a registered length). */
function columnPx() {
    const root = props.columnRoot
    if (!root) return 0
    return parseFloat(getComputedStyle(root).getPropertyValue(PROPERTY)) || 0
}

/**
 * The panel around the idle column (outside a drag, the root carries the saved width).
 * @returns {import('../../../utils/chatColumn.js').ChatColumnGeometry & { leftX: number }}
 */
function readGeometry() {
    const panel = wrapperRef.value?.parentElement?.getBoundingClientRect()
    const panelPx = panel?.width ?? 0
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
    const margin = panelPx >= 40 * rem ? 9 * rem : 0
    return {
        chPx: columnPx() / settingsStore.getChatColumnWidth,
        roomPx: panelPx - gutterPx.value - 2 * margin,
        panelPx,
        leftX: (panel?.left ?? 0) + margin,
    }
}

function measure() {
    if (!wrapperRef.value || dragChars.value !== null) return
    const scroller = props.scrollerEl
    gutterPx.value = scroller ? Math.max(0, scroller.offsetWidth - scroller.clientWidth) : 0
    const { chPx, roomPx } = readGeometry()
    canResize.value = chPx > 0 && roomPx > CHAT_COLUMN_WIDTH_MIN * chPx
}

// The stage's width, the column's width and the font size (the width is in `ch`) are the
// only inputs: measure on those, never per frame.
useResizeObserver(() => wrapperRef.value?.parentElement, measure)
watch(
    () => [settingsStore.getChatColumnWidth, settingsStore.getFontSize, props.columnRoot, props.scrollerEl],
    () => nextTick(measure),
    { immediate: true },
)

let drag = null

function setLiveWidth(chars) {
    emit('live-width', chars)
}

function onPointerDown(event, side) {
    if (event.button !== 0 || drag || !props.columnRoot) return
    // No text selection starts from the handle.
    event.preventDefault()
    const startChars = settingsStore.getChatColumnWidth
    const handle = event.currentTarget
    handle.setPointerCapture(event.pointerId)
    drag = {
        side,
        handle,
        pointerId: event.pointerId,
        startX: event.clientX,
        startChars,
        geometry: readGeometry(),
    }
    dragChars.value = startChars
    dragSide.value = side
    document.documentElement.classList.add('chat-column-resizing')
    window.addEventListener('keydown', onDragKeyDown, true)
}

function onPointerMove(event) {
    if (!drag || event.pointerId !== drag.pointerId) return
    const { side, startX, startChars, geometry } = drag
    const atPanelEdge = side === 'left'
        ? event.clientX <= geometry.leftX
        // The last pixel inside: the pointer cannot go further when the panel ends the screen.
        : event.clientX >= geometry.leftX + geometry.roomPx - 1
    const chars = chatColumnDragWidth(startChars, event.clientX - startX, side, geometry, atPanelEdge)
    if (chars === dragChars.value) return
    dragChars.value = chars
    setLiveWidth(chars)
}

function endDrag(commit) {
    if (!drag) return
    const { handle, pointerId, startChars } = drag
    const chars = dragChars.value
    drag = null
    window.removeEventListener('keydown', onDragKeyDown, true)
    document.documentElement.classList.remove('chat-column-resizing')
    if (handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId)
    if (commit && chars !== startChars) {
        // One synced write per drag; the root's bound style then carries the same value.
        settingsStore.setChatColumnWidth(chars)
    }
    // Back to the bound width: the saved one, just updated on a committed drag.
    setLiveWidth(null)
    dragChars.value = null
    dragSide.value = null
    nextTick(measure)
}

function onPointerUp(event) {
    if (drag && event.pointerId === drag.pointerId) endDrag(true)
}

function onPointerCancel(event) {
    if (drag && event.pointerId === drag.pointerId) endDrag(false)
}

function onDragKeyDown(event) {
    if (event.key !== 'Escape') return
    // The Esc belongs to the drag: nothing else (dialogs, search bar) closes.
    event.preventDefault()
    event.stopPropagation()
    endDrag(false)
}

function onDoubleClick() {
    settingsStore.setChatColumnWidth(CHAT_COLUMN_WIDTH_DEFAULT)
}

function onKeyDown(event, side) {
    if (drag || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const chars = chatColumnKeyWidth(settingsStore.getChatColumnWidth, event.key, side, readGeometry())
    if (chars === null) return
    event.preventDefault()
    settingsStore.setChatColumnWidth(chars)
}

// The handles are outside the scroller: hand their wheel input to it, so scrolling with
// the pointer over a handle still scrolls the conversation. The re-dispatched event lets
// the scroller count it as user input; being untrusted it does not scroll by itself.
function onWheel(event) {
    const scroller = props.scrollerEl
    if (!scroller) return
    scroller.dispatchEvent(new WheelEvent('wheel', event))
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? scroller.clientHeight : 1
    scroller.scrollBy(event.deltaX * unit, event.deltaY * unit)
}

onBeforeUnmount(() => endDrag(false))

const handles = computed(() => [
    { side: 'left', label: t('session.chatColumn.resizeLeft') },
    { side: 'right', label: t('session.chatColumn.resizeRight') },
])
</script>

<template>
    <div
        ref="wrapperRef"
        class="chat-column-handles"
        :style="{ right: `${gutterPx}px`, '--overlay-scrollbar': `${overlayScrollbarPx}px` }"
    >
        <template v-if="canResize || dragSide">
            <div
                v-for="handle in handles"
                :key="handle.side"
                class="chat-column-handle"
                :class="[`chat-column-handle-${handle.side}`, { dragging: dragSide === handle.side }]"
                role="separator"
                aria-orientation="vertical"
                tabindex="0"
                :aria-label="handle.label"
                :aria-valuemin="CHAT_COLUMN_WIDTH_MIN"
                :aria-valuemax="CHAT_COLUMN_WIDTH_MAX"
                :aria-valuenow="currentChars"
                :aria-valuetext="t('session.chatColumn.width', { count: currentChars })"
                @pointerdown="onPointerDown($event, handle.side)"
                @pointermove="onPointerMove"
                @pointerup="onPointerUp"
                @pointercancel="onPointerCancel"
                @lostpointercapture="onPointerCancel"
                @dblclick="onDoubleClick"
                @keydown="onKeyDown($event, handle.side)"
                @wheel.passive="onWheel"
            ></div>
        </template>
    </div>
</template>

<style scoped>
/* Laid over the chat stage, left of the scroller's gutter, so its 50% is the column's
   center. Only the handles take pointer input. */
.chat-column-handles {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    pointer-events: none;
    z-index: 3;
}

/* A hover zone along each column edge, pulled in by --handle-inset so its grip line sits
   next to the text (the column's own 16px side padding is empty), not out in the margin.
   Without room for it (the column fills the panel, or nearly), it stays against the
   panel's edge, over the column. */
.chat-column-handle {
    --handle-zone: 10px;
    --handle-inset: 12px;
    position: absolute;
    top: 0;
    bottom: 0;
    width: var(--handle-zone);
    pointer-events: auto;
    cursor: ew-resize;
    touch-action: none;
    user-select: none;
    outline: none;
}

.chat-column-handle-left {
    right: min(50% + var(--chat-column-max-width) / 2 - var(--handle-inset), 100% - var(--handle-zone));
}

.chat-column-handle-right {
    left: min(50% + var(--chat-column-max-width) / 2 - var(--handle-inset), 100% - var(--handle-zone) - var(--overlay-scrollbar));
}

@container session-items-list (min-width: 40rem) {
    .chat-column-handle-left {
        right: min(50% + var(--chat-column-max-width) / 2 - var(--handle-inset), 100% - 9rem - var(--handle-inset));
    }
    .chat-column-handle-right {
        left: min(50% + var(--chat-column-max-width) / 2 - var(--handle-inset), 100% - 9rem - var(--handle-inset));
    }
}

/* The grip line, on the column's side of the zone: hidden while just reading. */
.chat-column-handle::after {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    width: 2px;
    border-radius: 1px;
    background: var(--wa-color-neutral-border-loud);
    opacity: 0;
    transition: opacity var(--motion-dur-2, 150ms) var(--motion-ease, ease);
}

.chat-column-handle-left::after {
    right: 2px;
}

.chat-column-handle-right::after {
    left: 2px;
}

.chat-column-handle:hover::after,
.chat-column-handle.dragging::after {
    opacity: 1;
}

.chat-column-handle:focus-visible::after {
    opacity: 1;
    background: var(--wa-color-focus);
}
</style>

<style>
/* While a column edge is dragged: no text gets selected and the resize cursor stays,
   wherever the pointer goes. */
.chat-column-resizing,
.chat-column-resizing * {
    user-select: none !important;
    cursor: ew-resize !important;
}
</style>
