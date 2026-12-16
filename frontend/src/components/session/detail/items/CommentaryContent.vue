<script>
// A virtual row can remount or be reused for a new stream at the same line.
// Keep an explicit collapse attached to the stream for its lifetime.
const closedStreams = new WeakSet()
</script>

<script setup>
import { inject, ref, watch } from 'vue'
import { useDataStore } from '../../../../stores/data'
import { STREAMING_BLOCK_CONTEXT } from '../../../../composables/streamPublicationKeys.js'
import { useStreamingPublication } from '../../../../composables/useStreamingPublication.js'

const props = defineProps({
    sessionId: { type: String, required: true },
    detailKey: { type: String, required: true },
})

const store = useDataStore()
const identity = inject(STREAMING_BLOCK_CONTEXT, null)
const isOpen = ref(true)
watch(() => identity?.value, current => {
    isOpen.value = current ? !closedStreams.has(current) : !store.isDetailOpen(props.sessionId, props.detailKey)
}, { immediate: true })
useStreamingPublication({ identity, bodyActive: () => isOpen.value })

function setOpen(open) {
    isOpen.value = open
    const current = identity?.value
    if (!current) store.setDetailOpen(props.sessionId, props.detailKey, !open)
    else if (open) closedStreams.delete(current)
    else closedStreams.add(current)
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
            <strong class="items-details-summary-name">{{ $t('session.tools.commentary') }}</strong>
        </span>
        <slot v-if="isOpen" />
    </wa-details>
</template>
