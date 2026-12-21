<script setup>
import { computed, ref } from 'vue'
import { useDataStore } from '../../../../stores/data'
import { useTranscriptEntryControls } from '../../../../composables/useTranscriptEntryControls.js'
import MessageHoverControls from './MessageHoverControls.vue'

const props = defineProps({
    sessionId: { type: String, required: true },
    detailKey: { type: String, required: true },
    labelKey: { type: String, default: 'session.tools.agentMessage' },
    sender: { type: String, default: null },
})

const store = useDataStore()
const isOpen = computed(() => store.isDetailOpen(props.sessionId, props.detailKey))
const detailsRef = ref(null)
const controls = useTranscriptEntryControls()

function setOpen(open) {
    store.setDetailOpen(props.sessionId, props.detailKey, open)
}
</script>

<template>
    <wa-details
        ref="detailsRef"
        :open="isOpen"
        class="item-details agent-message-details"
        icon-placement="start"
        @wa-show.self="setOpen(true)"
        @wa-hide.self="setOpen(false)"
    >
        <div slot="summary" class="items-details-summary">
            <div class="items-details-summary-left">
                <strong class="items-details-summary-name">{{ $t(labelKey) }}</strong>
                <code v-if="sender" class="agent-message-sender">{{ sender }}</code>
            </div>
            <MessageHoverControls v-if="controls.enabled.value" :anchor="detailsRef" :timestamp="controls.timestamp.value"
                :show-raw="controls.showRaw.value" :toggle-raw="controls.toggleRaw.value" :copy-source="controls.copySource.value" entry />
        </div>
        <slot v-if="isOpen" />
    </wa-details>
</template>

<style scoped>
.agent-message-sender {
    min-width: 0;
    overflow-wrap: anywhere;
}
</style>
