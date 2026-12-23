<script setup>
import { MESSAGE_SUMMARY_CONTEXT } from '../../../../composables/useMessageSummary.js'
import { computed, inject, ref, useId } from 'vue'
import MarkdownContent from '../../../ui/MarkdownContent.vue'
import MessageHoverControls from './MessageHoverControls.vue'
import { TRANSCRIPT_ENTRY_MARKDOWN } from '../../../../composables/useTranscriptEntryControls.js'
import { displayInlineText } from '../../../../inline-artifacts/rendering.js'
import { LEADING_SLASH_COMMAND_RE } from '../../../../utils/markdown'

const props = defineProps({
    commentary: Boolean,
    tokenUsageAnchor: { type: Boolean, default: true },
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
const entry = inject(TRANSCRIPT_ENTRY_MARKDOWN, null)
const useMessageControls = computed(() => transcriptControls?.enabled.value && !entry?.enabled.value
    && ['user', 'assistant'].includes(props.role))
const textRef = ref(null)
const usageId = `message-token-usage-${useId()}`
const tokenUsage = computed(() => useMessageControls.value && props.role === 'assistant' && props.tokenUsageAnchor
    ? transcriptControls.tokenUsage?.value : null)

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
    <div ref="textRef" class="text-content" :class="{ 'assistant-presentation': transcriptControls?.assistantPresentation?.value, 'text-content--commentary': commentary }"
        :role="role" :tabindex="useMessageControls ? 0 : undefined" :aria-describedby="tokenUsage ? usageId : undefined">
        <MarkdownContent :source="displayText" :summary-context="summaryContext" :summary-active="summaryActive" :speakable="role === 'assistant'" :inline-context="display.inlineContext" :tag-slash-command="tagSlashCommand"
            :spawned-session-report="transcriptControls?.assistantPresentation?.value">
            <template v-if="useMessageControls" #message-controls="{ showRaw, toggleRaw, copySource }">
                <MessageHoverControls v-if="tokenUsage || toggleRaw || copySource" :anchor="textRef"
                    :timestamp="toggleRaw || copySource ? transcriptControls.timestamp.value : null"
                    :token-usage="tokenUsage" :token-usage-id="usageId" :token-usage-target="textRef"
                    :show-raw="showRaw" :toggle-raw="toggleRaw" :copy-source="copySource" />
            </template>
        </MarkdownContent>
    </div>
</template>

<style scoped>
.text-content {
    word-break: break-word;
    font-family: var(--wa-font-sans);
}

.text-content--commentary :deep(.markdown-body),
.text-content--commentary :deep(.markdown-raw) {
    font-size: 0.92rem;
}

.text-content--commentary :deep(.markdown-body) {
    color: color-mix(in oklab, var(--fgColor-default) 60%, var(--fgColor-muted));
}

.text-content--commentary :deep(.markdown-raw) {
    color: color-mix(in oklab, var(--wa-color-text-normal) 60%, var(--wa-color-text-quiet));
}

/* In user messages, code blocks should wrap instead of scrolling horizontally,
   so that the full content is visible (and selectable for text comments). */
.text-content[role="user"]:not(.assistant-presentation) :deep(.markdown-body pre) {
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
