<script setup>
import { useI18n } from 'vue-i18n'

const { t, locale } = useI18n()

/**
 * QuotaTooltipContent - body of the 5h / 7d quota tooltips (the glass surface itself comes
 * from AppTooltip). The status strip first (will the quota last until the reset?), then the
 * quota and time bars, the pace histogram, the cost estimates and the action buttons.
 *
 * The time figures follow `now`; the status, the quota and the pace are those of the last
 * fetched snapshot.
 */
import { computed, useId } from 'vue'
import {
    formatPace, formatQuotaDuration, formatQuotaMoment, formatResetTimePrecise,
    getPaceBand, getPaceSeverity, getQuotaSeverity, getQuotaStatus, getQuotaTime, getRecentPaceOptions, getUsedPct, paceGaugeState,
} from '../../utils/usage'
import { getSelectedPace, setSelectedPace } from '../../composables/useSelectedPace'
import AppTooltip from '../ui/AppTooltip.vue'
import CostDisplay from '../ui/CostDisplay.vue'
import ProviderIcon from '../ui/ProviderIcon.vue'

const props = defineProps({
    /** Computed quota (computeUsageData): utilization, windowMs, burnRate, resetsAt, recentPaces */
    quota: { type: Object, required: true },
    /** Computed cost block of the same period, or null */
    cost: { type: Object, default: null },
    /** CSS color of the severity (ring color) */
    color: { type: String, required: true },
    providerLabel: { type: String, default: '' },
    provider: { type: String, default: null },
    canCycleProvider: { type: Boolean, default: false },
    canCyclePeriod: { type: Boolean, default: false },
    /** Long period name for the header, e.g. "5 hours" */
    periodLabel: { type: String, required: true },
    /** Short period name for the estimate label, e.g. "5h" */
    periodShort: { type: String, required: true },
    /** True for the weekly quota. */
    roundToHour: { type: Boolean, default: false },
    /** The current time (ms), from the readers' shared clock: the time bar moves between data refreshes */
    now: { type: Number, required: true },
    showCosts: { type: Boolean, default: false },
    externalLink: { type: Object, default: null },
    /** The provider in the header. Off where a block shows several periods of one provider under its name. */
    showProvider: { type: Boolean, default: true },
})

const emit = defineEmits(['open-graph', 'cycle-provider', 'cycle-period'])

function formatPercent(value) {
    return new Intl.NumberFormat(locale.value, { style: 'percent', maximumFractionDigits: 0 }).format(value / 100)
}

// Status strip: where the quota is heading, in one line.
const status = computed(() => {
    const result = getQuotaStatus(props.quota, props.cost?.cutoffAt)
    switch (result.state) {
        case 'empty':
            return { tone: 'danger', icon: 'triangle-exclamation', text: t('usage.quota.status.empty') }
        case 'not-started':
            return { tone: 'neutral', icon: null, text: t('usage.quota.status.notStarted') }
        case 'runs-out':
            return {
                tone: 'danger',
                icon: 'triangle-exclamation',
                text: t('usage.quota.status.runsOut', {
                    until: formatQuotaDuration(Math.max(0, new Date(result.cutoffAt) - props.now)),
                    duration: formatQuotaDuration(result.gapMs),
                }),
            }
        default: {
            // The strip follows the pace the gauge shows (the selected box), in its band.
            const band = shownPace.value ? getPaceBand(shownPace.value.rate) : result.band
            const spare = shownPace.value?.key === 'window' || !shownPace.value ? result.sparePct : null
            const keys = { low: ['lowPace', 'lowPaceSpare', 'warning', 'gauge'], on: ['onPace', 'onPaceSpare', 'success', 'check'], high: ['highPace', 'highPace', 'danger', 'triangle-exclamation'] }
            const [plain, withSpare, tone, icon] = keys[band ?? 'on']
            return {
                tone,
                icon: icon === 'gauge' ? 'check' : icon,
                text: spare == null || band === 'high'
                    ? t(`usage.quota.status.${plain}`)
                    : t(`usage.quota.status.${withSpare}`, { percent: formatPercent(spare) }),
            }
        }
    }
})


const used = computed(() => getUsedPct(props.quota))
// Ink on the quota fill: dark on the amber one, white on green and red.
const quotaInk = computed(() => getQuotaSeverity(props.quota) === 'warning' ? 'var(--wa-color-neutral-0, #000)' : 'white')
const time = computed(() => getQuotaTime(props.quota, props.now))
const paceId = useId()

// The whole window, then the recent windows with measurements.
const paceChart = computed(() => {
    const items = []
    const { burnRate } = props.quota
    if (burnRate != null) {
        items.push({ key: 'window', label: t('usage.quota.pace.window'), value: formatPace(burnRate), rate: burnRate, severity: getQuotaSeverity(props.quota) })
    }
    for (const pace of getRecentPaceOptions(props.quota)) {
        items.push({ ...pace, value: formatPace(pace.rate), severity: getPaceSeverity(pace.rate) })
    }
    // Keep 1× inside the plot on slow windows, and grow the scale for spikes.
    const peak = Math.log1p(Math.max(2, ...items.map(item => item.rate)))
    const height = rate => Math.log1p(rate) / peak
    return {
        items: items.map(item => ({ ...item, height: height(item.rate) })),
        reference: height(1),
    }
})
const paceReferenceLabel = computed(() => new Intl.NumberFormat(locale.value).format(1) + '×')

// The pace the strip's gauge shows: the selected bar, else the whole window's.
// The popover may switch providers or periods while remaining open.
const periodKey = computed(() => props.roundToHour ? 'seven-day' : 'five-hour')
const chosenPace = computed(() => getSelectedPace(props.provider, periodKey.value))
const shownPace = computed(() => paceChart.value.items.find(item => item.key === chosenPace.value)
    ?? paceChart.value.items.find(item => item.key === 'window') ?? null)
const stripPace = computed(() => shownPace.value ? paceGaugeState(shownPace.value.rate) : null)

const costItems = computed(() => {
    const cost = props.cost
    if (!props.showCosts || !cost || cost.spent == null) return []
    const items = [{ key: 'spent', label: t('usage.quota.spent'), value: cost.spent }]
    if (cost.estimatedPeriod != null) items.push({ key: 'period', label: t('usage.quota.periodEstimate', { period: props.periodShort }), value: cost.estimatedPeriod })
    if (cost.estimatedMonthly != null) items.push({ key: 'month', label: t('usage.quota.monthlyEstimate'), value: cost.estimatedMonthly })
    return items
})
</script>

<template>
    <div class="quota-tip">
        <div class="quota-tip-head">
            <div class="quota-tip-title">
                <button
                    v-if="showProvider"
                    type="button"
                    class="quota-tip-control"
                    :disabled="!canCycleProvider"
                    :title="canCycleProvider ? $t('usage.quota.nextProvider') : undefined"
                    @click="emit('cycle-provider')"
                >
                    <ProviderIcon class="quota-tip-provider-icon" :provider="provider" />
                    <span>{{ providerLabel }}</span>
                    <wa-icon v-if="canCycleProvider" class="quota-tip-switch" name="arrow-right-arrow-left"></wa-icon>
                </button>
                <span v-if="showProvider">·</span>
                <button
                    type="button"
                    class="quota-tip-control"
                    :disabled="!canCyclePeriod"
                    :title="canCyclePeriod ? $t('usage.quota.switchPeriod') : undefined"
                    @click="emit('cycle-period')"
                >
                    <span>{{ periodLabel }}</span>
                    <wa-icon v-if="canCyclePeriod" class="quota-tip-switch" name="arrow-right-arrow-left"></wa-icon>
                </button>
            </div>
            <span v-if="quota.resetsAt" class="quota-tip-reset" :title="formatResetTimePrecise(quota.resetsAt)">{{ $t('usage.quota.resets', { time: formatQuotaMoment(quota.resetsAt, now) }) }}</span>
        </div>

        <!-- The strip is the pace gauge: the marker sits on it, the text on top. -->
        <div class="quota-tip-status" :class="[`quota-tip-status-${status.tone}`, { 'has-gauge': stripPace, 'is-pegged': stripPace?.pegged }]" :style="stripPace ? { '--pace-pos': stripPace.position } : undefined">
            <wa-icon v-if="status.icon" :name="status.icon"></wa-icon>
            <span class="quota-tip-status-text">{{ status.text }}</span>
        </div>

        <!-- The labels sit inside the bars: drawn twice, the second copy (on the fill's ink) clipped to the fill. -->
        <div class="quota-tip-meter" :style="{ '--fill': `${Math.min(used, 100)}%`, '--fill-color': color, '--on-fill': quotaInk }">
            <div class="quota-tip-meter-fill"></div>
            <div v-for="layer in ['under', 'over']" :key="layer" class="quota-tip-meter-text" :class="`quota-tip-meter-${layer}`" :aria-hidden="layer === 'over' ? 'true' : undefined">
                <i18n-t keypath="usage.quota.quotaUsed" tag="span" scope="global">
                    <template #percent><strong>{{ formatPercent(used) }}</strong></template>
                </i18n-t>
                <i18n-t keypath="usage.quota.quotaLeft" tag="span" scope="global">
                    <template #percent><strong>{{ formatPercent(Math.max(0, 100 - used)) }}</strong></template>
                </i18n-t>
            </div>
        </div>

        <div v-if="time" class="quota-tip-meter quota-tip-meter-time" :style="{ '--fill': `${time.gonePct}%` }">
            <div class="quota-tip-meter-fill"></div>
            <div v-for="layer in ['under', 'over']" :key="layer" class="quota-tip-meter-text" :class="`quota-tip-meter-${layer}`" :aria-hidden="layer === 'over' ? 'true' : undefined">
                <i18n-t keypath="usage.quota.timeGone" tag="span" scope="global">
                    <template #duration><strong>{{ formatQuotaDuration(time.goneMs) }}</strong></template>
                </i18n-t>
                <i18n-t keypath="usage.quota.timeLeft" tag="span" scope="global">
                    <template #duration><strong>{{ formatQuotaDuration(time.leftMs) }}</strong></template>
                </i18n-t>
            </div>
        </div>

        <div v-if="paceChart.items.length">
            <div :id="`${paceId}-caption`" class="quota-tip-caption">{{ $t('usage.quota.pace.label') }}</div>
            <div
                class="quota-tip-pace"
                role="group"
                :aria-labelledby="`${paceId}-caption`"
                :style="{ '--pace-count': paceChart.items.length, '--pace-reference': paceChart.reference }"
            >
                <button
                    v-for="(item, index) in paceChart.items"
                    :key="item.key"
                    :id="`${paceId}-${item.key}`"
                    type="button"
                    class="quota-tip-pace-box"
                    :class="{ 'is-selected': shownPace?.key === item.key }"
                    :style="{ gridColumn: index + 1, '--pace-bar-height': item.height }"
                    :aria-labelledby="`${paceId}-${item.key}-label ${paceId}-${item.key}-value`"
                    :aria-pressed="shownPace?.key === item.key"
                    @click="setSelectedPace(provider, periodKey, item.key)"
                >
                    <strong :id="`${paceId}-${item.key}-value`" :class="`quota-tip-pace-${item.severity}`">{{ item.value }}</strong>
                    <span class="quota-tip-pace-plot" aria-hidden="true">
                        <span class="quota-tip-pace-fill" :class="[`quota-tip-pace-${item.severity}`, { 'is-zero': item.rate === 0 }]"></span>
                    </span>
                    <small :id="`${paceId}-${item.key}-label`">{{ item.label }}</small>
                </button>
                <span class="quota-tip-pace-guide" aria-hidden="true"></span>
                <span class="quota-tip-pace-reference" aria-hidden="true">{{ paceReferenceLabel }}</span>
            </div>
            <template v-for="item in paceChart.items" :key="item.key">
                <AppTooltip v-if="item.measured" :for="`${paceId}-${item.key}`" class="quota-tip-pace-measured" hoist force deferred>
                    {{ item.measured }}
                </AppTooltip>
            </template>
        </div>

        <div v-if="costItems.length" class="quota-tip-costs">
            <div class="quota-tip-stats">
                <div v-for="item in costItems" :key="item.key" class="quota-tip-stat">
                    <small>{{ item.label }}</small>
                    <strong><CostDisplay :cost="item.value" /></strong>
                </div>
            </div>
            <div v-if="cost.capped" class="quota-tip-note">
                <wa-icon name="triangle-exclamation"></wa-icon>
                <span>{{ $t('usage.quota.capped') }}</span>
            </div>
        </div>

        <div class="quota-tip-buttons">
            <wa-button v-if="externalLink" size="small" variant="brand" appearance="outlined" :href="externalLink.url" target="_blank" rel="noopener"><wa-icon slot="start" name="up-right-from-square"></wa-icon>{{ externalLink.label }}</wa-button>
            <wa-button size="small" variant="brand" appearance="outlined" @click="emit('open-graph')"><wa-icon slot="start" name="chart-line"></wa-icon>{{ $t('usage.quota.viewGraph') }}</wa-button>
        </div>
    </div>
</template>

<style scoped>
.quota-tip {
    display: flex;
    flex-direction: column;
    gap: var(--wa-space-s);
    min-width: 17rem;
    font-variant-numeric: tabular-nums;
}

.quota-tip-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--wa-space-m);
    white-space: nowrap;
}
.quota-tip-title {
    display: flex;
    align-items: center;
    gap: var(--wa-space-3xs);
    font-size: var(--wa-font-size-s);
    font-weight: var(--wa-font-weight-semibold);
}
.quota-tip-control {
    display: inline-flex;
    align-items: center;
    gap: var(--wa-space-2xs);
    padding: var(--wa-space-3xs) var(--wa-space-2xs);
    border: 0;
    border-radius: var(--wa-border-radius-m);
    background: transparent;
    color: inherit;
    font: inherit;
}
/* Disabled only means "nothing to cycle": a plain label, not the dimmed state that Web
   Awesome's native button styles give (opacity 0.5, not-allowed cursor). */
.quota-tip-control:disabled {
    opacity: 1;
    cursor: default;
}
/* Native button styles add icon margins; the widget uses only the flex gap. */
.quota-tip-control > wa-icon {
    margin-inline: 0;
}
.quota-tip-control:not(:disabled) {
    cursor: pointer;
    transition: background 0.12s;
}
.quota-tip-control:not(:disabled):hover {
    background: var(--wa-color-neutral-fill-quiet);
}
.quota-tip-control:focus-visible {
    outline: 2px solid var(--wa-color-brand);
    outline-offset: 2px;
}
.quota-tip-provider-icon {
    font-size: var(--wa-font-size-l);
    color: var(--wa-color-text-normal);
    flex: 0 0 auto;
}
.quota-tip-switch {
    font-size: var(--wa-font-size-s);
    color: var(--wa-color-text-quiet);
}
.quota-tip-control:hover .quota-tip-switch {
    color: var(--wa-color-text-normal);
}
.quota-tip-reset {
    font-size: var(--wa-font-size-xs);
    color: var(--wa-color-text-quiet);
}

/* White on a solid fill, in both schemes, at 4.5:1 or more (the tinted neutral needs its step 40). */
.quota-tip-status {
    display: flex;
    align-items: center;
    gap: var(--wa-space-xs);
    padding: var(--wa-space-xs) var(--wa-space-s);
    border-radius: var(--wa-border-radius-m);
    font-size: var(--wa-font-size-s);
    font-weight: var(--wa-font-weight-bold);
    line-height: 1.3;
    color: white;
}
.quota-tip-status > wa-icon {
    flex: 0 0 auto;
}
.quota-tip-status-danger {
    background: var(--wa-color-danger-50);
}
.quota-tip-status-warning {
    background: var(--wa-color-warning-60);
    color: black;
}
.quota-tip-status-success {
    background: var(--wa-color-success-50);
}
.quota-tip-status-neutral {
    background: var(--wa-color-neutral-40);
}

/* Bars with their labels inside (the quota, then the time). */
.quota-tip-meter {
    position: relative;
    height: 1.5rem;
    border-radius: var(--wa-border-radius-pill);
    background: var(--progress-track);
    overflow: hidden;
    --fill-color: var(--wa-color-neutral-40);
    --on-fill: white;
}
.quota-tip-meter-fill {
    position: absolute;
    inset: 0 auto 0 0;
    width: var(--fill);
    background: var(--fill-color);
}
.quota-tip-meter-text {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--wa-space-s);
    padding-inline: var(--wa-space-s);
    font-size: var(--wa-font-size-xs);
    white-space: nowrap;
}
.quota-tip-meter-over {
    color: var(--on-fill);
    clip-path: inset(0 calc(100% - var(--fill)) 0 0);
}

/* The status strip is the pace gauge, full width: a thin centre line = on pace, and a marker
   at the pace's position (½×–2×, log scale), darker than the fill and under the text.
   Pegged: the marker is a wide block at that end. */
.quota-tip-status {
    position: relative;
    overflow: hidden;
}
.quota-tip-status-text {
    position: relative;
    z-index: 1;
    flex: 1 1 auto;
}
.quota-tip-status > wa-icon {
    position: relative;
    z-index: 1;
}
.quota-tip-status.has-gauge::before {
    content: '';
    position: absolute;
    left: 50%;
    top: 0;
    bottom: 0;
    width: 1px;
    background: rgb(0 0 0 / 0.35);
}
.quota-tip-status.has-gauge::after {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: calc(var(--pace-pos) * (100% - 0.3rem));
    width: 0.3rem;
    background: rgb(0 0 0 / 0.4);
}
.quota-tip-status.is-pegged::after {
    width: 0.9rem;
    left: calc(var(--pace-pos) * (100% - 0.9rem));
}

.quota-tip-caption {
    margin-bottom: var(--wa-space-3xs);
    font-size: var(--wa-font-size-2xs);
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--wa-color-text-quiet);
}
.quota-tip-pace {
    --pace-plot-height: 4rem;
    display: grid;
    grid-template-columns: repeat(var(--pace-count), minmax(0, 1fr)) max-content;
    grid-template-rows: auto var(--pace-plot-height) auto;
    gap: var(--wa-space-3xs) var(--wa-space-2xs);
}
.quota-tip-pace-box {
    appearance: none;
    grid-row: 1 / -1;
    display: grid;
    grid-template-rows: subgrid;
    justify-items: center;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: center;
    white-space: normal;
    overflow-wrap: anywhere;
    cursor: pointer;
    min-width: 0;
    padding: var(--wa-space-3xs);
    border: 1px solid var(--divider-color);
    border-radius: var(--wa-border-radius-m);
}
.quota-tip-pace-box:hover {
    background: var(--wa-color-neutral-fill-quiet);
}
.quota-tip-pace-box.is-selected {
    border-color: var(--wa-color-text-normal);
    box-shadow: inset 0 0 0 1px var(--wa-color-text-normal);
}
.quota-tip-pace-box:focus-visible {
    outline: 2px solid var(--wa-color-brand);
    outline-offset: 2px;
}
.quota-tip-pace-plot {
    align-self: stretch;
    inline-size: 72%;
    display: flex;
    flex-direction: column;
    justify-content: end;
}
.quota-tip-pace-fill {
    position: relative;
    block-size: calc(var(--pace-bar-height) * 100%);
    background: currentColor;
    border-start-start-radius: var(--wa-border-radius-s);
    border-start-end-radius: var(--wa-border-radius-s);
}
.quota-tip-pace-fill.is-zero::after {
    content: '';
    position: absolute;
    inset-inline: 0;
    inset-block-end: 0;
    block-size: 2px;
    background: currentColor;
}
.quota-tip-pace-guide {
    grid-column: 1 / -2;
    grid-row: 2;
    position: relative;
    z-index: 1;
    pointer-events: none;
    box-shadow: inset 0 -1px var(--divider-color);
}
.quota-tip-pace-guide::after {
    content: '';
    position: absolute;
    inset-inline: 0;
    inset-block-end: calc(var(--pace-reference) * 100%);
    border-block-start: 1px dashed var(--wa-color-text-normal);
}
.quota-tip-pace-reference {
    grid-column: -2;
    grid-row: 2;
    align-self: start;
    position: relative;
    inset-block-start: calc((1 - var(--pace-reference)) * var(--pace-plot-height));
    transform: translateY(-50%);
    color: var(--wa-color-text-quiet);
    font-size: var(--wa-font-size-2xs);
}
.quota-tip-pace-box small {
    font-size: var(--wa-font-size-2xs);
    color: var(--wa-color-text-quiet);
}
.quota-tip-pace-box strong {
    font-size: var(--wa-font-size-l);
    line-height: 1.3;
}
.quota-tip-pace-success {
    color: var(--wa-color-success-on-quiet);
}
.quota-tip-pace-warning {
    color: var(--wa-color-warning-on-quiet);
}
.quota-tip-pace-danger {
    color: var(--wa-color-danger-on-quiet);
}

/* Cost figures, in columns. */
.quota-tip-stats {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: 1fr;
    gap: var(--wa-space-s);
    padding-inline: var(--wa-space-3xs);
}
.quota-tip-stat {
    display: flex;
    flex-direction: column;
    min-width: 0;
}
.quota-tip-stat small {
    font-size: var(--wa-font-size-2xs);
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--wa-color-text-quiet);
    white-space: nowrap;
}
.quota-tip-stat strong {
    font-size: var(--wa-font-size-m);
    white-space: nowrap;
}

.quota-tip-costs {
    display: flex;
    flex-direction: column;
    gap: var(--wa-space-xs);
    padding: var(--wa-space-xs) var(--wa-space-s);
    border-radius: var(--wa-border-radius-l);
    /* Translucent tints, not an opaque fill: the glass surface stays visible through the block. */
    background: color-mix(in oklab, var(--wa-color-neutral-fill-loud) 9%, transparent);
    border: 1px solid color-mix(in oklab, var(--wa-color-neutral-fill-loud) 14%, transparent);
}
.quota-tip-costs .quota-tip-stats {
    padding-inline: 0;
}
.quota-tip-note {
    display: flex;
    align-items: flex-start;
    gap: var(--wa-space-2xs);
    font-size: var(--wa-font-size-2xs);
    line-height: 1.4;
    color: var(--wa-color-text-quiet);
    white-space: normal;
}
/* The icon box is exactly one text line tall, centred on the first line. */
.quota-tip-note wa-icon {
    display: inline-flex;
    align-items: center;
    height: 1lh;
    color: var(--wa-color-warning);
    flex: 0 0 auto;
}

.quota-tip-buttons {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wa-space-xs);
}
.quota-tip-buttons wa-button {
    flex: 1 1 auto;
}
</style>
