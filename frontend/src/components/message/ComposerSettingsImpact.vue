<script setup>
import { computed, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useSettingsStore } from '../../stores/settings'
import { settingsUsageImpact } from '../../utils/settingsUsageImpact.js'
import { SETTINGS_QUOTA_MAX_AGE_MS, settingsQuotaEstimate } from '../../utils/settingsQuotaEstimate.js'
import AppTooltip from '../ui/AppTooltip.vue'

const props = defineProps({
    session: { type: Object, required: true },
    settings: { type: Object, required: true },
    visible: Boolean,
})
const emit = defineEmits(['keyboard-dismiss'])

const { t, n, locale } = useI18n()
const settingsStore = useSettingsStore()
const markerId = `settings-impact-marker-${useId()}`
const dismissed = ref(false)
const clock = ref(Date.now())

function resolveBundle(refs) {
    return props.settings.resolveSettingsDefaults(Object.fromEntries(
        Object.entries(refs).map(([field, value]) => [field, value.value]),
    ))
}

const staged = computed(() => resolveBundle(props.settings.SELECTED_REFS))
const impact = computed(() => settingsUsageImpact(
    props.session.provider, resolveBundle(props.settings.ACTIVE_REFS), staged.value,
))
watch(() => impact.value?.signature, () => { dismissed.value = false })

const contextTokens = computed(() => {
    const tokens = props.session.context_usage
    return Number.isFinite(tokens) && tokens > 0 ? tokens : null
})
const helpers = computed(() => props.settings.providerHelpers.value)
const targetModel = computed(() => helpers.value?.getModelRegistry()
    .find(row => row.selected_model === staged.value.selected_model))
const usageForEstimate = computed(() => {
    if (!props.visible || !impact.value?.reread || contextTokens.value === null) return null
    const raw = props.settings.providerStore.value?.usage?.raw
    return raw?.provider === props.session.provider ? raw : null
})

// Expire the cached estimate in place at the next relevant deadline.
watch([usageForEstimate, clock], ([raw], _, onCleanup) => {
    if (!raw) return
    const now = Date.now()
    const expires = Date.parse(raw.fetched_at) + SETTINGS_QUOTA_MAX_AGE_MS
    if (!(expires > now)) return
    const next = Math.min(expires, ...[
        Date.parse(raw.five_hour_resets_at),
        Date.parse(raw.seven_day_resets_at),
    ].filter(deadline => deadline > now))
    const timer = setTimeout(() => { clock.value = Date.now() }, next - now)
    onCleanup(() => clearTimeout(timer))
}, { immediate: true })

function percent(value) {
    if (value == null) return t('agentSettings.usageWarning.estimate.unavailable')
    const formatted = n(Math.max(value, 0.01) / 100, { style: 'percent', maximumFractionDigits: 2 })
    return value < 0.01 ? t('agentSettings.usageWarning.estimate.lessThan', { percent: formatted }) : formatted
}

const notice = computed(() => {
    if (!props.visible || !impact.value || !helpers.value) return null
    const { fields, reread, effort, speed } = impact.value
    const labels = fields.map(field => helpers.value.getFieldLabel(field))
    const changes = new Intl.ListFormat(locale.value).format(labels)
    const heading = t('agentSettings.usageWarning.estimate.changes', { settings: changes })
    const scenarios = []
    const notes = []
    if (reread && contextTokens.value === null) {
        notes.push(t('agentSettings.usageWarning.estimate.rereadUnknown'), t('agentSettings.usageWarning.estimate.quotaUnknown'))
    } else if (reread) {
        const tokens = n(contextTokens.value, { maximumSignificantDigits: 2 })
        const zero = n(0)
        // The timer invalidates this computation even if no more frames arrive.
        const now = Math.max(clock.value, Date.now())
        const fast = staged.value.fast_mode === true
        const fresh = settingsQuotaEstimate(usageForEstimate.value, targetModel.value, contextTokens.value, fast, now)
        const cached = settingsQuotaEstimate(usageForEstimate.value, targetModel.value, contextTokens.value, fast, now, 'cached')
        for (const [label, freshTokens, cachedTokens, estimate] of [
            [t('agentSettings.usageWarning.estimate.scenarioReuse'), zero, tokens, cached],
            [t('agentSettings.usageWarning.estimate.scenarioReread'), tokens, zero, fresh],
        ]) {
            scenarios.push({
                label,
                tokens: t('agentSettings.usageWarning.estimate.tokens', { fresh: freshTokens, cached: cachedTokens }),
                quota: t('agentSettings.usageWarning.estimate.quota', {
                    fiveHour: percent(estimate.fiveHour), sevenDay: percent(estimate.sevenDay),
                }),
            })
        }
        notes.push(t('agentSettings.usageWarning.estimate.scenarioLimits'), t('agentSettings.usageWarning.estimate.quotaBasis'))
    }
    if (effort) notes.push(t('agentSettings.usageWarning.estimate.effort'))
    if (speed) notes.push(t('agentSettings.usageWarning.estimate.speed'))
    return { heading, scenarios, notes }
})

function dismiss(event) {
    dismissed.value = true
    if (event.detail === 0) emit('keyboard-dismiss')
}
</script>

<template>
    <div v-if="notice" class="composer-settings-impact" :class="{ 'marker-only': dismissed }">
        <button
            :id="markerId"
            type="button"
            class="impact-marker"
            data-settings-impact-marker
            :aria-label="t('agentSettings.usageWarning.estimate.marker')"
        ><wa-icon name="triangle-exclamation" aria-hidden="true" /></button>
        <AppTooltip :for="markerId" :trigger="settingsStore.isTouchDevice ? 'click' : 'hover focus'" force>
            <div>{{ notice.heading }}</div>
            <div v-for="scenario in notice.scenarios" :key="scenario.label">
                <strong>{{ scenario.label }}</strong> {{ scenario.tokens }}<br>{{ scenario.quota }}
            </div>
            <div v-for="line in notice.notes" :key="line">{{ line }}</div>
        </AppTooltip>
        <div v-if="!dismissed" class="composer-settings-impact-details" role="status">
            <p>{{ notice.heading }}</p>
            <div v-for="scenario in notice.scenarios" :key="scenario.label" class="impact-scenario">
                <div class="impact-scenario-tokens"><strong>{{ scenario.label }}</strong> <span>{{ scenario.tokens }}</span></div>
                <div class="impact-scenario-quota">{{ scenario.quota }}</div>
            </div>
            <p v-for="line in notice.notes" :key="line">{{ line }}</p>
        </div>
        <button
            v-if="!dismissed"
            type="button"
            class="impact-dismiss"
            data-settings-impact-dismiss
            :aria-label="t('agentSettings.usageWarning.estimate.dismiss')"
            @click="dismiss"
        ><wa-icon name="xmark" aria-hidden="true" /></button>
    </div>
</template>

<style scoped>
.composer-settings-impact {
    display: flex;
    align-items: flex-start;
    gap: var(--wa-space-2xs);
    align-self: flex-end;
    max-width: 100%;
    padding: var(--wa-space-2xs);
    border-radius: var(--wa-border-radius-s);
    background: var(--wa-color-warning-fill-quiet);
    color: var(--wa-color-text-normal);
    font-size: var(--wa-font-size-xs);
    line-height: 1.3;
}

.composer-settings-impact.marker-only {
    padding: 0;
    background: none;
}

.composer-settings-impact-details {
    min-width: 0;
    align-self: center;
}

.composer-settings-impact-details p {
    margin: 0;
}

.impact-scenario {
    margin-block: var(--wa-space-3xs);
}

.impact-scenario-tokens strong {
    margin-inline-end: var(--wa-space-3xs);
}

.impact-marker, .impact-dismiss {
    display: inline-grid;
    place-items: center;
    flex: none;
    min-width: 1.75rem;
    min-height: 1.75rem;
    padding: 0;
    border: 0;
    border-radius: var(--wa-border-radius-s);
    background: transparent;
    color: inherit;
    cursor: pointer;
}

.impact-marker {
    color: var(--wa-color-warning-on-quiet);
    font-size: var(--wa-font-size-m);
}

.impact-marker:focus-visible, .impact-dismiss:focus-visible {
    outline: var(--wa-focus-ring);
}
</style>
