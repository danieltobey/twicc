<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { getProviderLabel } from '../../providers'
import { formatAutoResumeTime } from '../../utils/autoResume.js'
import { sessionRouteLocation } from '../../utils/sessionRoute.js'

const props = defineProps({
    details: { type: Object, required: true },
    retryConfirmed: { type: Boolean, required: true },
    errorKey: { type: String, default: '' },
    busy: { type: Boolean, default: false },
    checkable: { type: Boolean, default: false },
})
const emit = defineEmits(['update:retryConfirmed', 'refresh', 'check', 'copy'])
const { locale } = useI18n()
const route = useRoute()
const sourceLink = computed(() => sessionRouteLocation({
    id: props.details.source_session_id, project_id: props.details.project_id,
}, route))
const retryTime = computed(() => formatAutoResumeTime(props.details.retry_due_at, locale.value))
</script>

<template>
    <section class="continuation-draft-notice" :aria-label="$t('session.continuation.review')">
        <div class="continuation-draft-heading">
            <strong>{{ $t('session.continuation.action', { provider: getProviderLabel(details.target_provider) }) }}</strong>
            <RouterLink :to="sourceLink">{{ $t('session.continuation.source', { provider: getProviderLabel(details.source_provider) }) }}</RouterLink>
        </div>
        <code class="continuation-draft-path" :aria-label="$t('session.continuation.directory')">{{ details.cwd }}</code>
        <p>{{ $t('session.continuation.disclosure', { provider: getProviderLabel(details.target_provider) }) }}</p>
        <p class="continuation-draft-context">
            {{ details.has_history
                ? $t('session.continuation.excerptBoundary', { line: details.source_line })
                : $t('session.continuation.noHistory') }}
            <template v-if="details.has_history && details.omitted">{{ ' ' + $t('session.continuation.omitted') }}</template>
        </p>
        <wa-checkbox v-if="details.retry_due_at && !details.pending_request_id" :checked="retryConfirmed"
            :disabled="busy" @change="emit('update:retryConfirmed', $event.target.checked)">
            {{ retryTime ? $t('session.continuation.pauseAt', { time: retryTime }) : $t('session.continuation.pause') }}
        </wa-checkbox>
        <div v-if="errorKey" class="continuation-draft-error" role="alert">{{ $t(errorKey) }}</div>
        <div v-if="errorKey || details.pending_request_id" class="continuation-draft-actions">
            <span v-if="details.pending_request_id && !errorKey" role="status">{{ $t('session.continuation.pending') }}</span>
            <wa-button v-if="details.pending_request_id" size="small" appearance="outlined" :disabled="!checkable || busy"
                :loading="busy" @click="emit('check')">{{ $t('session.continuation.checkDelivery') }}</wa-button>
            <wa-button v-else size="small" appearance="outlined" :loading="busy" :disabled="busy"
                @click="emit('refresh')">{{ $t('session.continuation.recheck') }}</wa-button>
            <wa-button v-if="details.pending_request_id && errorKey" size="small" appearance="plain"
                @click="emit('copy')">{{ $t('markdown.tools.copyRaw') }}</wa-button>
        </div>
    </section>
</template>

<style scoped>
.continuation-draft-notice {
    display: grid;
    gap: var(--wa-space-2xs);
    padding: var(--wa-space-xs) var(--wa-space-s);
    border-inline-start: var(--wa-border-width-l) solid var(--wa-color-brand-border-normal);
    background: var(--wa-color-surface-lowered);
    font-size: var(--wa-font-size-s);
    min-width: 0;
}
.continuation-draft-heading, .continuation-draft-actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: var(--wa-space-2xs) var(--wa-space-s);
}
.continuation-draft-notice--collapse .continuation-draft-heading {
    padding-inline-end: var(--wa-space-2xl);
}
.continuation-draft-path {
    overflow-wrap: anywhere;
}
.continuation-draft-notice p {
    margin: 0;
}
.continuation-draft-context {
    color: var(--wa-color-text-quiet);
}
.continuation-draft-error {
    color: var(--wa-color-danger-on-quiet);
}
</style>
