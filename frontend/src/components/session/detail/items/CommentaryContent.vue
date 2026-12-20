<script setup>
import { computed, inject } from 'vue'
import { useDataStore } from '../../../../stores/data'
import { STREAMING_BLOCK_CONTEXT } from '../../../../composables/streamPublicationKeys.js'
import { useStreamingPublication } from '../../../../composables/useStreamingPublication.js'

const props = defineProps({
    sessionId: { type: String, required: true },
    detailKey: { type: String, required: true },
    labelKey: { type: String, default: 'session.tools.commentary' },
    sender: { type: String, default: null },
})

const store = useDataStore()
const identity = inject(STREAMING_BLOCK_CONTEXT, null)
const isOpen = computed(() => store.isDetailOpen(props.sessionId, props.detailKey))
useStreamingPublication({ identity, bodyActive: () => isOpen.value })

function setOpen(open) {
    store.setDetailOpen(props.sessionId, props.detailKey, open)
}
</script>

<template>
    <wa-details
        :open="isOpen"
        class="item-details commentary-content"
        icon-placement="start"
        @wa-show.self="setOpen(true)"
        @wa-hide.self="setOpen(false)"
    >
        <span slot="summary" class="items-details-summary">
            <strong class="items-details-summary-name">{{ $t(labelKey) }}</strong>
            <code v-if="sender">{{ sender }}</code>
        </span>
        <slot v-if="isOpen" />
    </wa-details>
</template>
