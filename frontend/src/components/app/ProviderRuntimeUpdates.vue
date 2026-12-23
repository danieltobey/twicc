<script setup>
import { computed, onMounted } from 'vue'
import { useEventListener } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { getProviderLabel, getRegisteredProviders } from '../../providers'
import { useProviderUpdatesStore } from '../../stores/providerUpdates.js'
import ProviderIcon from '../ui/ProviderIcon.vue'

const { t } = useI18n()
const updates = useProviderUpdatesStore()

const statusLabels = {
    checking: 'settings.providers.runtime.status.checking',
    available: 'settings.providers.runtime.status.available',
    staging: 'settings.providers.runtime.status.staging',
    ready: 'settings.providers.runtime.status.ready',
    up_to_date: 'settings.providers.runtime.status.upToDate',
}

const restartLabels = {
    waiting: 'settings.providers.runtime.status.waiting',
    manual_restart: 'settings.providers.runtime.status.manualRestart',
    restarting: 'settings.providers.runtime.status.restarting',
    activating: 'settings.providers.runtime.status.activating',
}

const errorLabels = {
    busy: 'settings.providers.runtime.error.busy',
    check_required: 'settings.providers.runtime.error.checkRequired',
    check_failed: 'settings.providers.runtime.error.check',
    download_failed: 'settings.providers.runtime.error.download',
    incompatible: 'settings.providers.runtime.error.incompatible',
    restart_failed: 'settings.providers.runtime.error.restart',
    activation_failed: 'settings.providers.runtime.error.activation',
}

const rows = computed(() => getRegisteredProviders().map(provider => {
    const state = updates.providers?.[provider]
    const action = updates.requests[provider]
    const status = action === 'check' ? 'checking' : action === 'update' ? 'staging' : state?.status
    const error = updates.requestErrors[provider] ?? (status === 'failed' ? state.error ?? 'request_failed' : null)
    let statusKey = statusLabels[status]
    if (status === 'ready') statusKey = restartLabels[updates.runtimeState] ?? statusKey
    if (status === 'idle' && state.current_version && state.current_version === state.latest_version) {
        statusKey = statusLabels.up_to_date
    }
    if (error) statusKey = errorLabels[error] ?? 'settings.providers.runtime.error.request'

    return {
        provider,
        label: getProviderLabel(provider),
        state,
        statusKey,
        error,
    }
}))

const disabled = computed(() => updates.loading || updates.loadFailed || updates.busy)
const showActivated = computed(() => updates.runtimeState === 'success' && !updates.busy
    && rows.value.every(row => row.state?.status === 'idle'))
const runtimeErrorKey = computed(() => updates.runtimeState === 'failed'
    && !rows.value.some(row => row.state?.status === 'failed' && row.state.error === updates.runtimeError)
    && (errorLabels[updates.runtimeError] ?? 'settings.providers.runtime.error.activation'))

onMounted(() => updates.refresh())
useEventListener('twicc:ws-reconnected', () => updates.refresh({ afterReconnect: true }))
</script>

<template>
    <div class="provider-runtime-updates">
        <h4>{{ t('settings.providers.runtime.heading') }}</h4>
        <div v-if="updates.loadFailed" class="provider-runtime-load-error">
            <span role="alert">{{ t('settings.providers.runtime.error.load') }}</span>
            <wa-button size="small" @click="updates.refresh()">{{ t('settings.providers.runtime.retry') }}</wa-button>
        </div>
        <p v-else-if="updates.loading && !updates.providers" role="status" class="provider-runtime-status">
            {{ t('settings.providers.runtime.status.loading') }}
        </p>
        <p v-if="runtimeErrorKey" role="status" class="provider-runtime-status provider-runtime-error">{{ t(runtimeErrorKey) }}</p>
        <p v-else-if="showActivated" role="status" class="provider-runtime-status">{{ t('settings.providers.runtime.status.active') }}</p>

        <div v-for="row in rows" :key="row.provider" class="provider-runtime-row" :data-provider="row.provider">
            <div class="provider-runtime-summary">
                <div class="provider-runtime-provider">
                    <ProviderIcon :provider="row.provider" aria-hidden="true" />
                    <strong>{{ row.label }}</strong>
                </div>
                <div v-if="row.state?.current_version" class="provider-runtime-version">
                    {{ t(row.provider === 'claude_code' ? 'settings.providers.runtime.currentSdk' : 'settings.providers.runtime.current', { version: row.state.current_version }) }}
                    <span v-if="row.state.latest_version && row.state.latest_version !== row.state.current_version">
                        {{ t(row.provider === 'claude_code' ? 'settings.providers.runtime.latestSdk' : 'settings.providers.runtime.latest', { version: row.state.latest_version }) }}
                    </span>
                </div>
            </div>
            <div v-if="row.state" class="provider-runtime-actions">
                <wa-button
                    size="small"
                    :disabled="disabled"
                    :aria-label="t('settings.providers.runtime.checkProvider', { provider: row.label })"
                    @click="updates.request(row.provider, 'check')"
                >{{ t('settings.providers.runtime.check') }}</wa-button>
                <wa-button
                    v-if="row.state.status === 'available'"
                    size="small"
                    variant="brand"
                    :disabled="disabled"
                    :aria-label="t('settings.providers.runtime.updateProvider', { provider: row.label })"
                    @click="updates.request(row.provider, 'update')"
                >{{ t('settings.providers.runtime.update') }}</wa-button>
            </div>
            <div
                role="status"
                class="provider-runtime-status"
                :class="{ 'provider-runtime-error': row.error }"
            >{{ row.statusKey ? t(row.statusKey) : '' }}</div>
        </div>
    </div>
</template>

<style scoped>
.provider-runtime-updates {
    margin-block-end: var(--wa-space-l);
}

h4 {
    margin: 0 0 var(--wa-space-2xs);
}

.provider-runtime-load-error,
.provider-runtime-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--wa-space-2xs) var(--wa-space-s);
}

.provider-runtime-row {
    padding-block: var(--wa-space-xs);
}

.provider-runtime-row + .provider-runtime-row {
    border-block-start: var(--wa-border-width-s) solid var(--wa-color-surface-border);
}

.provider-runtime-summary {
    flex: 1 1 8rem;
    min-width: 0;
}

.provider-runtime-provider,
.provider-runtime-version,
.provider-runtime-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wa-space-2xs);
}

.provider-runtime-version,
.provider-runtime-status {
    font-size: var(--wa-font-size-s);
    color: var(--wa-color-text-quiet);
    overflow-wrap: anywhere;
}

.provider-runtime-row .provider-runtime-status {
    flex-basis: 100%;
}

.provider-runtime-status:empty {
    position: absolute;
}

.provider-runtime-error {
    color: var(--wa-color-danger-on-quiet);
}
</style>
