<script setup>
import { computed } from 'vue'
import { useDataStore } from '../../../../stores/data'

const props = defineProps({
    sessionId: { type: String, required: true },
    detailKey: { type: String, required: true },
    labelKey: { type: String, default: 'session.tools.agentMessage' },
    sender: { type: String, default: null },
})

const store = useDataStore()
const isOpen = computed(() => store.isDetailOpen(props.sessionId, props.detailKey))

function setOpen(open) {
    store.setDetailOpen(props.sessionId, props.detailKey, open)
}
</script>

<template>
    <wa-details
        :open="isOpen"
        class="item-details agent-message-details"
        icon-placement="start"
        @wa-show.self="setOpen(true)"
        @wa-hide.self="setOpen(false)"
    >
        <span slot="summary" class="items-details-summary">
            <strong class="items-details-summary-name">{{ $t(labelKey) }}</strong>
            <code v-if="sender" class="agent-message-sender">{{ sender }}</code>
        </span>
        <slot v-if="isOpen" />
    </wa-details>
</template>

<style scoped>
.agent-message-sender {
    min-width: 0;
    overflow-wrap: anywhere;
}
</style>
