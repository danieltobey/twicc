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
const overlayRef = ref(null)
let scrollContainer = null
let anchorText = null

function hideOverlay() {
    if (overlayRef.value?.matches(':popover-open')) overlayRef.value.hidePopover()
    scrollContainer?.removeEventListener('scroll', positionOverlay)
    scrollContainer = null
    anchorText = null
    globalThis.window?.removeEventListener('resize', positionOverlay)
}
onBeforeUnmount(hideOverlay)

function positionOverlay() {
    const overlay = overlayRef.value
    if (!overlay || !anchorText || !scrollContainer) return
    const handle = anchorText.closest('.chat-stage')?.querySelector('.chat-column-handle-left')
    const bounds = scrollContainer.getBoundingClientRect()
    const leftBoundary = Math.max(bounds.left, handle?.getBoundingClientRect().right ?? 0)
    const line = anchorText.getBoundingClientRect()
    if (line.bottom <= bounds.top || line.top >= bounds.bottom) {
        hideOverlay()
        return
    }
    overlay.style.maxWidth = `${bounds.width}px`
    const outsideLeft = line.left - overlay.offsetWidth
    const left = outsideLeft >= leftBoundary + 2 ? outsideLeft : line.left
    overlay.style.left = `${Math.max(leftBoundary, Math.min(left, bounds.right - overlay.offsetWidth))}px`
    overlay.style.top = `${Math.max(bounds.top, Math.min(line.top, bounds.bottom - overlay.offsetHeight))}px`
}

function showOverlay(event) {
    const overlay = overlayRef.value
    if (!overlay || event.pointerType === 'touch' || overlay.matches(':popover-open')) return
    const text = event.currentTarget
    const scroller = text.closest('.virtual-scroller')
    if (!scroller) return
    anchorText = text
    scrollContainer = scroller
    // Use the top layer so a long, clamped bubble cannot clip its own overlay.
    overlay.showPopover()
    scroller.addEventListener('scroll', positionOverlay, { passive: true })
    window.addEventListener('resize', positionOverlay, { passive: true })
    positionOverlay()
}

function onPointerLeave(event) {
    if (!event.currentTarget.matches(':focus-within') && !event.currentTarget.contains(event.relatedTarget)) hideOverlay()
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
    <div class="text-content" :role="role" :tabindex="useMessageControls ? 0 : undefined"
        @pointerenter="showOverlay" @pointerleave="onPointerLeave" @focusin="showOverlay" @focusout="onFocusOut">
        <MarkdownContent :source="displayText" :summary-context="summaryContext" :summary-active="summaryActive" :speakable="role === 'assistant'" :inline-context="display.inlineContext" :tag-slash-command="tagSlashCommand">
            <template v-if="useMessageControls" #message-controls="{ showRaw, toggleRaw }">
                <div ref="overlayRef" class="message-hover-controls" popover="manual">
                    <MessageTimestamp :timestamp="transcriptControls.timestamp.value" inline />
                    <wa-button appearance="outlined" size="small" @click="toggleRaw">
                        {{ $t(showRaw ? 'markdown.tools.showRenderedMessage' : 'markdown.tools.showMarkdownMessage') }}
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

.message-hover-controls:popover-open {
    position: fixed;
    inset: auto;
    margin: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: var(--wa-space-2xs);
    width: max-content;
    padding: var(--wa-space-3xs) var(--wa-space-2xs);
    border: 1px solid var(--divider-color);
    border-radius: var(--wa-border-radius-s);
    background: var(--wa-color-surface-raised, var(--wa-color-surface-default));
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
