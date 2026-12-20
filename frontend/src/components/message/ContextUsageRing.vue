<script setup>
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import { useDataStore } from '../../stores/data'
import { useSettingsStore } from '../../stores/settings'
import AppTooltip from '../ui/AppTooltip.vue'

const props = defineProps({
    sessionId: { type: String, required: true },
})

const { n } = useI18n()
const store = useDataStore()
const settings = useSettingsStore()
const ringId = `context-usage-ring-${useId()}`
const tooltipTrigger = computed(() => settings.isTouchDevice ? 'click' : 'hover focus')

const contextUsage = computed(() => store.getSession(props.sessionId)?.context_usage)
const contextMax = computed(() => store.getEffectiveContextMax(props.sessionId))
const contextUsagePercentage = computed(() => {
    if (!Number.isFinite(contextUsage.value) || !Number.isFinite(contextMax.value) || contextMax.value <= 0) return null
    return Math.round((contextUsage.value / contextMax.value) * 100)
})

const contextUsageColor = computed(() => {
    const pct = contextUsagePercentage.value
    if (pct == null) return null
    if (pct > 70) return 'var(--wa-color-danger)'
    if (pct > 50) return 'var(--wa-color-warning)'
    return 'var(--glow-context-ring)'
})
</script>

<template>
    <template v-if="contextUsagePercentage !== null">
        <button
            :id="ringId"
            type="button"
            class="context-window-trigger"
            :aria-label="$t('session.stats.context.usedPercent', { percent: n(contextUsagePercentage), size: n(contextMax) })"
        >
            <wa-progress-ring
                class="context-usage-ring"
                aria-hidden="true"
                :value="Math.min(contextUsagePercentage, 100)"
                :style="{ '--indicator-color': contextUsageColor }"
            ><span class="wa-font-weight-bold">{{ n(contextUsagePercentage / 100, { style: 'percent' }) }}</span></wa-progress-ring>
        </button>
        <AppTooltip :for="ringId" class="context-usage-tooltip" force :trigger="tooltipTrigger">
            {{ $t('session.stats.context.usageTooltip', { used: n(contextUsage), maximum: n(contextMax) }) }}
        </AppTooltip>
    </template>
</template>

<style scoped>
.context-window-trigger {
    display: inline-grid;
    place-items: center;
    flex-shrink: 0;
    min-width: 2rem;
    min-height: 2rem;
    border: 0;
    border-radius: var(--wa-border-radius-s);
    padding: 0 var(--wa-space-2xs);
    background: transparent;
    color: inherit;
    cursor: help;
}
.context-window-trigger:focus-visible {
    outline: var(--wa-focus-ring);
}
.context-usage-ring {
    --size: 2rem;
    --track-width: 3px;
    font-size: var(--wa-font-size-2xs);
    flex-shrink: 0;
}
</style>
