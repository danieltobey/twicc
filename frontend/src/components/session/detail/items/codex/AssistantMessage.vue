<script setup>
import { MESSAGE_SUMMARY_CONTEXT } from '../../../../../composables/useMessageSummary.js'
import { computed, inject, ref, nextTick, onMounted, useId } from 'vue'
import { useDataStore } from '../../../../../stores/data'
import { useDetailsClosing } from '../../../../../composables/useDetailsClosing'
import { segmentInlineTextContext } from '../../../../../inline-artifacts/rendering.js'
import { splitProposedPlan } from '../../../../../providers/codex/proposedPlan'
import TextContent from '../TextContent.vue'
import MarkdownContent from '../../../../ui/MarkdownContent.vue'
import MessageHoverControls from '../MessageHoverControls.vue'

const props = defineProps({
    commentary: Boolean,
    inlineContext: { type: Object, default: null },
    text: {
        type: String,
        required: true
    },
    // Both feed the persisted open/closed state of the proposed-plan
    // details (same pattern as ``Reasoning``).
    sessionId: {
        type: String,
        required: true
    },
    lineNum: {
        type: Number,
        required: true
    }
})

// Codex Plan-mode final answers carry a ``<proposed_plan>`` block — see
// ``providers/codex/proposedPlan.js`` for the tag contract and the split
// semantics (streaming-tolerant). No block → plain assistant text, untouched.
const summary = inject(MESSAGE_SUMMARY_CONTEXT, null)
const segments = computed(() => splitProposedPlan(props.text, props.inlineContext ?? {}))

const dataStore = useDataStore()

const transcriptControls = inject('transcriptMessageControls', null)
const planBody = ref(null)
const usageId = `message-token-usage-${useId()}`
const planTokenUsage = computed(() => segments.value && !segments.value.before && !segments.value.after
    && !summary?.hidden && transcriptControls?.enabled.value ? transcriptControls.tokenUsage?.value : null)

// Persisted open/closed state, mirroring ``Reasoning`` — but INVERTED: the
// plan is the turn's deliverable, so the details default OPEN. The store
// only persists ``true`` values (a ``false`` deletes the key), so what is
// recorded is the user's explicit CLOSE, and a missing entry means open.
const closedKey = computed(() => `plan-closed:${props.lineNum}`)

const isOpen = ref(!dataStore.isDetailOpen(props.sessionId, closedKey.value))

// Skip the open animation when mounting already-open (virtual scroller
// restoration — which, defaulting open, is every mount unless the user
// closed it). Same pattern as ToolUseContent / Reasoning.
const instantOpen = ref(isOpen.value)

// Keeps the body rendered while the card folds (utils/detailsMotion.js).
const { isClosing, markClosing, clearClosing } = useDetailsClosing()

onMounted(() => {
    if (instantOpen.value) {
        nextTick(() => { instantOpen.value = false })
    }
})

function onShow() {
    clearClosing()
    isOpen.value = true
    dataStore.setDetailOpen(props.sessionId, closedKey.value, false)
}

function onHide() {
    markClosing()
    isOpen.value = false
    dataStore.setDetailOpen(props.sessionId, closedKey.value, true)
}

function onAfterHide() {
    clearClosing()
}
</script>

<template>
    <div v-if="segments" class="assistant-message-with-plan">
        <TextContent v-if="segments.before" :text="segments.before" :inline-context="segmentInlineTextContext(inlineContext, segments.beforeOffset)" :commentary="commentary" role="assistant" />
        <wa-details
            :open="isOpen"
            :style="instantOpen ? { '--show-duration': '0ms', '--hide-duration': '0ms' } : null"
            class="item-details proposed-plan"
            icon-placement="start"
            @wa-show.self="onShow"
            @wa-hide.self="onHide"
            @wa-after-hide.self="onAfterHide"
        >
            <span slot="summary" class="items-details-summary">
                <strong class="items-details-summary-name">{{ $t('session.tools.proposedPlan') }}</strong>
            </span>
            <div v-if="isOpen || isClosing()" ref="planBody" class="proposed-plan-body"
                :tabindex="planTokenUsage ? 0 : undefined" :aria-describedby="planTokenUsage ? usageId : undefined">
                <MessageHoverControls v-if="planTokenUsage" :anchor="planBody"
                    :token-usage="planTokenUsage" :token-usage-id="usageId" :token-usage-target="planBody" />
                <MarkdownContent :source="segments.plan" :summary-context="summary" :inline-context="segmentInlineTextContext(inlineContext, segments.planOffset)" />
            </div>
        </wa-details>
        <TextContent v-if="segments.after" :text="segments.after" :inline-context="segmentInlineTextContext(inlineContext, segments.afterOffset)" :commentary="commentary" :token-usage-anchor="!segments.before" role="assistant" />
    </div>
    <TextContent v-else :text="text" :inline-context="inlineContext" :commentary="commentary" role="assistant" />
</template>

<style scoped>
.proposed-plan-body {
    word-break: break-word;
}
</style>
