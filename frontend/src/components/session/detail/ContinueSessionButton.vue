<script setup>
import { useDataStore } from '../../../stores/data'
import { getProviderLabel } from '../../../providers'
import { useSessionContinuation } from '../../../composables/useSessionContinuation.js'

const props = defineProps({
    sessionId: { type: String, required: true },
    placement: { type: String, default: 'card' },
})
const store = useDataStore()
const { target, loading, open } = useSessionContinuation(() => store.getSession(props.sessionId))
</script>

<template>
    <wa-button v-if="target" size="small" variant="brand" appearance="outlined"
        class="continue-session-button" :class="{ 'reduced-height': placement === 'header' }"
        :loading="loading" :disabled="loading" @click="open">
        <wa-icon name="arrow-right" slot="start"></wa-icon>
        {{ $t('session.continuation.action', { provider: getProviderLabel(target) }) }}
    </wa-button>
</template>
