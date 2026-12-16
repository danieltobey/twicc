<script setup>
import { MESSAGE_SUMMARY_CONTEXT } from '../../../../composables/useMessageSummary.js'
import { computed, inject, onBeforeUnmount, ref } from 'vue'
import MarkdownContent from '../../../ui/MarkdownContent.vue'
import MessageTimestamp from './MessageTimestamp.vue'
import { displayInlineText } from '../../../../inline-artifacts/rendering.js'
import { LEADING_SLASH_COMMAND_RE } from '../../../../utils/markdown'

const props = defineProps({
    inlineContext: { type: Object, default: null },
    text: {
        type: String,
        required: true
    },
    // Also rendered as an attribute on the root element (styling hook).
    role: {
        type: String,
        default: null
    },
    // This text is the summary of the message (see MessageSummaryView).
    summaryActive: {
        type: Boolean,
        default: false
    }
})

const summary = inject(MESSAGE_SUMMARY_CONTEXT, null)
const summaryContext = computed(() => props.role === 'assistant' ? summary : null)
const transcriptControls = inject('transcriptMessageControls', null)
const useMessageControls = computed(() => transcriptControls?.enabled.value && ['user', 'assistant'].includes(props.role))
const arrivalFade = computed(() => {
    if (!useMessageControls.value) return null
    const timestamp = Date.parse(transcriptControls.timestamp.value)
    const age = Date.now() - timestamp
    if (!Number.isFinite(age) || age < 0 || age >= 120000) return null
    return { '--message-arrival-delay': `${-age}ms` }
})
const overlayRef = ref(null)
let scrollContainer = null
let anchorText = null
let anchorRow = null

function hideOverlay() {
    if (overlayRef.value?.matches(':popover-open')) overlayRef.value.hidePopover()
    scrollContainer?.removeEventListener('scroll', positionOverlay)
    anchorRow?.removeEventListener('pointerleave', onRowLeave)
    scrollContainer = null
    anchorText = null
    anchorRow = null
    globalThis.window?.removeEventListener('resize', positionOverlay)
}
onBeforeUnmount(hideOverlay)

function positionOverlay() {
    const overlay = overlayRef.value
    if (!overlay || !anchorText || !scrollContainer) return
    const bounds = scrollContainer.getBoundingClientRect()
    const line = anchorText.getBoundingClientRect()
    if (line.bottom <= bounds.top || line.top >= bounds.bottom) {
        hideOverlay()
        return
    }
    overlay.style.maxWidth = `${Math.min(bounds.width, 144)}px`
    const rowRight = anchorRow?.getBoundingClientRect().right ?? line.right
    // Overlap the row edge so the overlay covers the resize handle at this height
    // and remains reachable while crossing from the message into the controls.
    overlay.style.left = `${Math.max(bounds.left, Math.min(rowRight - 22, bounds.right - overlay.offsetWidth))}px`
    overlay.style.top = `${Math.max(bounds.top, Math.min(line.top, bounds.bottom - overlay.offsetHeight))}px`
}

function showOverlay(event) {
    const overlay = overlayRef.value
    if (!overlay || event.pointerType === 'touch' || overlay.matches(':popover-open')) return
    const text = event.currentTarget
    const scroller = text.closest('.virtual-scroller')
    if (!scroller) return
    anchorText = text
    anchorRow = text.closest('.virtual-scroller-item')
    scrollContainer = scroller
    // Use the top layer so a long, clamped bubble cannot clip its own overlay.
    overlay.showPopover()
    scroller.addEventListener('scroll', positionOverlay, { passive: true })
    anchorRow?.addEventListener('pointerleave', onRowLeave)
    window.addEventListener('resize', positionOverlay, { passive: true })
    positionOverlay()
}

function onPointerLeave(event) {
    if (!anchorRow?.contains(event.relatedTarget) && !overlayRef.value?.contains(event.relatedTarget)
        && !event.currentTarget.matches(':focus-within')) hideOverlay()
}

function onRowLeave(event) {
    if (!overlayRef.value?.contains(event.relatedTarget) && !anchorText?.matches(':focus-within')) hideOverlay()
}

function onFocusOut(event) {
    if (!event.currentTarget.contains(event.relatedTarget) && !event.currentTarget.matches(':hover')) hideOverlay()
}

const display = computed(() => displayInlineText(props.text, props.inlineContext))
const displayText = computed(() => display.value.source)

// User messages starting with a slash command (a real command converted by
// commandToText, or free text typed with a leading /word) get the command
// rendered as a tag.
const tagSlashCommand = computed(() =>
    props.role === 'user' && LEADING_SLASH_COMMAND_RE.test(displayText.value)
)
</script>

<template>
    <div class="text-content" :class="{ 'message-arrival': arrivalFade }" :style="arrivalFade" :role="role" :tabindex="useMessageControls ? 0 : undefined"
        @pointerenter="showOverlay" @pointerleave="onPointerLeave" @focusin="showOverlay" @focusout="onFocusOut">
        <MarkdownContent :source="displayText" :summary-context="summaryContext" :summary-active="summaryActive" :speakable="role === 'assistant'" :inline-context="display.inlineContext" :tag-slash-command="tagSlashCommand">
            <template v-if="useMessageControls" #message-controls="{ showRaw, toggleRaw, copySource }">
                <div ref="overlayRef" class="message-hover-controls" popover="manual" @pointerleave="onPointerLeave">
                    <MessageTimestamp :timestamp="transcriptControls.timestamp.value" inline />
                    <wa-button appearance="plain" size="small"
                        :title="$t(showRaw ? 'markdown.tools.showRenderedMessage' : 'markdown.tools.showMarkdownMessage')"
                        :aria-label="$t(showRaw ? 'markdown.tools.showRenderedMessage' : 'markdown.tools.showMarkdownMessage')"
                        @click="toggleRaw">
                        <wa-icon :name="showRaw ? 'eye' : 'code'"></wa-icon>
                    </wa-button>
                    <wa-button appearance="plain" size="small" :title="$t('markdown.tools.copyRaw')"
                        :aria-label="$t('markdown.tools.copyRaw')" @click="copySource">
                        <wa-icon name="copy"></wa-icon>
                    </wa-button>
                </div>
            </template>
        </MarkdownContent>
    </div>
</template>

<style scoped>
.text-content {
    word-break: break-word;
    font-family: var(--wa-font-sans);
}

.message-arrival {
    position: relative;
    isolation: isolate;
}
.message-arrival::before {
    content: '';
    position: absolute;
    inset: -0.4rem;
    z-index: -1;
    pointer-events: none;
    background: var(--wa-color-brand-fill-quiet, var(--wa-color-brand-90));
    animation: message-arrival-fade 120s linear both;
    animation-delay: var(--message-arrival-delay);
}
@keyframes message-arrival-fade {
    from { opacity: 0.5; }
    to { opacity: 0; }
}

.message-hover-controls:popover-open {
    position: fixed;
    inset: auto;
    margin: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-start;
    gap: var(--wa-space-2xs);
    width: max-content;
    padding: var(--wa-space-3xs) var(--wa-space-2xs);
    border: 0;
    background: transparent;
    color: var(--wa-color-text-normal);
    font-size: var(--wa-font-size-xs);
}

/* In user messages, code blocks should wrap instead of scrolling horizontally,
   so that the full content is visible (and selectable for text comments). */
.text-content[role="user"] :deep(.markdown-body pre) {
    &, & code {
        white-space: pre-wrap;
        word-wrap: break-word;
    }
}

/* Leading /command of a user message, rendered as a tag (see the
   slash_command_tag rule in utils/markdown.js). The tag look itself lives in
   MarkdownContent.vue, shared with `::` line blocks; only the spacing is
   specific here: the source keeps the space after the command (copy fidelity),
   so a sliver of extra margin next to the chip's padding is enough. */
.text-content :deep(.slash-command-tag) {
    margin-right: 0.1em;
}
</style>
