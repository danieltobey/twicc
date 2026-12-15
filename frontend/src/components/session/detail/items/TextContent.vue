<script setup>
import { MESSAGE_SUMMARY_CONTEXT } from '../../../../composables/useMessageSummary.js'
import { computed, inject } from 'vue'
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
const transcriptTimestamp = inject('transcriptMessageTimestamp', null)
const useMessageControls = computed(() => transcriptTimestamp !== null && ['user', 'assistant'].includes(props.role))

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
    <div class="text-content" :role="role">
        <MarkdownContent :source="displayText" :summary-context="summaryContext" :summary-active="summaryActive" :speakable="role === 'assistant'" :inline-context="display.inlineContext" :tag-slash-command="tagSlashCommand">
            <template v-if="useMessageControls" #message-controls="{ showRaw, toggleRaw }">
                <div class="message-hover-controls">
                    <MessageTimestamp :timestamp="transcriptTimestamp" inline />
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

.message-hover-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: var(--wa-space-2xs);
    margin-block-end: var(--wa-space-2xs);
    font-size: var(--wa-font-size-xs);
}

@media (hover: hover) and (pointer: fine) {
    /* Reserve the space once so hovering doesn't reflow the chat. Keyboard
       focus still enters the controls and reveals them. */
    .message-hover-controls {
        opacity: 0;
        pointer-events: none;
    }
    .text-content:hover .message-hover-controls,
    .message-hover-controls:focus-within {
        opacity: 1;
        pointer-events: auto;
    }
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
