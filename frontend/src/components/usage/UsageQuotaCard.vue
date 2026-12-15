<script setup>
// UsageQuotaCard.vue - The compact usage quota card of one provider in the
// home's "Usage quotas" module: a header (provider, last update, stale warning),
// then one bar row per quota (5h, 7d, extra usage). Each row opens its
// detailed tooltip (QuotaTooltipContent, QuotaExtraUsageContent). The readings
// come from useProviderQuota().
import { computed, ref, useId } from 'vue'
import { useSettingsStore } from '../../stores/settings'
import { getProviderIcon } from '../../providers'
import { extraUsageResetDate, resetsAtToDate, useProviderQuota, useQuotaTooltipTrigger, useUsageTimeFormat } from '../../composables/useProviderQuota'
import { formatCreditCount } from '../../utils/usage'
import AppTooltip from '../ui/AppTooltip.vue'
import ProviderIcon from '../ui/ProviderIcon.vue'
import QuotaTooltipContent from '../app/QuotaTooltipContent.vue'
import QuotaExtraUsageContent from './QuotaExtraUsageContent.vue'
import QuotaStaleContent from './QuotaStaleContent.vue'

const props = defineProps({
    provider: { type: String, required: true },
    /** Placement of the row tooltips. */
    tooltipPlacement: { type: String, default: 'right' },
})

const emit = defineEmits(['open-graph'])

const settingsStore = useSettingsStore()
const quota = useProviderQuota(() => props.provider)
const { label, externalLink, fiveHour, sevenDay, fiveHourCost, sevenDayCost, fiveHourColor, sevenDayColor,
    fiveHourChip, sevenDayChip, extraUsage, extraColor, extraRingValue, extraChipText, canCyclePeriod,
    periodData, fetchedDate, isStale } = quota
const { useRelativeTime, relativeFormat, formatAbsolute } = useUsageTimeFormat()

const providerIcon = computed(() => getProviderIcon(props.provider))
const showCosts = computed(() => settingsStore.areCostsShown)

// Unique anchors: several cards live in the page.
const uid = useId()
const ids = {
    provider: `${uid}-provider`,
    stale: `${uid}-stale`,
    fiveHour: `${uid}-five-hour`,
    sevenDay: `${uid}-seven-day`,
    extra: `${uid}-extra`,
}

const tooltipTrigger = useQuotaTooltipTrigger()

// Each row's tooltip can cycle to the other period; it opens on its own row's period.
const fiveHourTooltipPeriod = ref('five-hour')
const sevenDayTooltipPeriod = ref('seven-day')
const fiveHourTooltipData = computed(() => periodData(fiveHourTooltipPeriod.value))
const sevenDayTooltipData = computed(() => periodData(sevenDayTooltipPeriod.value))
function resetTooltipPeriod(event, period) {
    if (event.target.localName !== 'wa-tooltip') return
    if (period === 'five-hour') fiveHourTooltipPeriod.value = period
    else sevenDayTooltipPeriod.value = period
}

// Inline style for a burn chip: severity-tinted fill + severity text (read through a variable,
// so a stylesheet rule can still darken the text for one severity).
function burnChipStyle(color) {
    return { '--chip-color': color, background: `color-mix(in srgb, ${color} 20%, transparent)` }
}
// Text nudged per severity and scheme (all tuned by eye): light, the yellow is too pale (a lot), the
// green and the red a little; dark, the green and the red are a little too deep.
function burnChipClass(color) {
    return {
        'usage-burn-chip-warning': color === 'var(--wa-color-warning)',
        'usage-burn-chip-success': color === 'var(--wa-color-success)',
        'usage-burn-chip-danger': color === 'var(--wa-color-danger)',
    }
}

// Bar width helpers (clamped percentages) for the dual usage/time lanes.
function usageLaneWidth(period) {
    return `${Math.min(period?.utilization ?? 0, 100)}%`
}
function timeLaneWidth(period) {
    return `${Math.max(0, Math.min(period?.timePct ?? 0, 100))}%`
}
</script>

<template>
    <div class="usage-card">
        <div class="usage-header">
            <div :id="ids.provider" class="usage-provider-group">
                <ProviderIcon
                    v-if="providerIcon"
                    class="usage-provider-icon"
                    :provider="provider"
                />
                <span class="usage-provider-name">{{ label }}</span>
            </div>
            <AppTooltip :for="ids.provider" hoist>
                <span class="usage-provider-tooltip-name">{{ $t('usage.provider.label', { provider: label }) }}</span>
            </AppTooltip>
            <div class="usage-header-when">
                <wa-icon v-if="isStale" :id="ids.stale" name="triangle-exclamation" class="quota-stale-icon"></wa-icon>
                <span v-if="fetchedDate" class="usage-when-time">
                    <wa-relative-time v-if="useRelativeTime" :date.prop="fetchedDate" :format="relativeFormat" numeric="always" sync></wa-relative-time>
                    <template v-else>{{ formatAbsolute(fetchedDate) }}</template>
                </span>
            </div>
            <AppTooltip v-if="isStale" :for="ids.stale" hoist force interactive :placement="tooltipPlacement" :trigger="tooltipTrigger">
                <QuotaStaleContent :quota="quota" />
            </AppTooltip>
        </div>
        <div :id="ids.fiveHour" class="usage-quota" v-if="fiveHour">
            <div class="usage-bar">
                <div class="usage-lane">
                    <div class="usage-lane-fill" :style="{ width: usageLaneWidth(fiveHour), '--usage-fill': fiveHourColor }"></div>
                </div>
                <div class="usage-lane">
                    <div class="usage-lane-fill usage-lane-time" :style="{ width: timeLaneWidth(fiveHour) }"></div>
                    <template v-if="fiveHourCost && fiveHourCost.cutoffPct != null">
                        <div class="usage-cutoff-hatch" :style="{ left: fiveHourCost.cutoffPct + '%' }"></div>
                        <div class="usage-cutoff-tick" :style="{ left: fiveHourCost.cutoffPct + '%' }"></div>
                    </template>
                </div>
            </div>
            <span v-if="fiveHourChip" class="usage-burn-chip" :class="burnChipClass(fiveHourColor)" :style="burnChipStyle(fiveHourColor)">{{ fiveHourChip.text }}</span>
            <div class="usage-quota-info">
                <span class="usage-quota-label">{{ $t('usage.period.fiveHoursShort') }}</span>
                <span v-if="fiveHour.resetsAt" class="usage-quota-reset">
                    <wa-relative-time v-if="useRelativeTime" :date.prop="resetsAtToDate(fiveHour.resetsAt)" :format="relativeFormat" numeric="always" sync></wa-relative-time>
                    <template v-else>{{ formatAbsolute(resetsAtToDate(fiveHour.resetsAt)) }}</template>
                </span>
            </div>
        </div>
        <AppTooltip v-if="fiveHour" :for="ids.fiveHour" hoist force interactive class="quota-tooltip-wide" :placement="tooltipPlacement" :trigger="tooltipTrigger" @wa-show="resetTooltipPeriod($event, 'five-hour')">
            <QuotaTooltipContent
                v-bind="fiveHourTooltipData"
                :provider="provider"
                :provider-label="label"
                :can-cycle-period="canCyclePeriod"
                :show-costs="showCosts"
                :external-link="externalLink"
                @cycle-period="fiveHourTooltipPeriod = fiveHourTooltipData.roundToHour ? 'five-hour' : 'seven-day'"
                @open-graph="emit('open-graph', fiveHourTooltipData.roundToHour ? 'seven-day' : 'five-hour')"
            />
        </AppTooltip>
        <div :id="ids.sevenDay" class="usage-quota" v-if="sevenDay">
            <div class="usage-bar">
                <div class="usage-lane">
                    <div class="usage-lane-fill" :style="{ width: usageLaneWidth(sevenDay), '--usage-fill': sevenDayColor }"></div>
                </div>
                <div class="usage-lane">
                    <div class="usage-lane-fill usage-lane-time" :style="{ width: timeLaneWidth(sevenDay) }"></div>
                    <template v-if="sevenDayCost && sevenDayCost.cutoffPct != null">
                        <div class="usage-cutoff-hatch" :style="{ left: sevenDayCost.cutoffPct + '%' }"></div>
                        <div class="usage-cutoff-tick" :style="{ left: sevenDayCost.cutoffPct + '%' }"></div>
                    </template>
                </div>
            </div>
            <span v-if="sevenDayChip" class="usage-burn-chip" :class="burnChipClass(sevenDayColor)" :style="burnChipStyle(sevenDayColor)">{{ sevenDayChip.text }}</span>
            <div class="usage-quota-info">
                <span class="usage-quota-label">{{ $t('usage.period.sevenDaysShort') }}</span>
                <span v-if="sevenDay.resetsAt" class="usage-quota-reset">
                    <wa-relative-time v-if="useRelativeTime" :date.prop="resetsAtToDate(sevenDay.resetsAt)" :format="relativeFormat" numeric="always" sync></wa-relative-time>
                    <template v-else>{{ formatAbsolute(resetsAtToDate(sevenDay.resetsAt)) }}</template>
                </span>
            </div>
        </div>
        <AppTooltip v-if="sevenDay" :for="ids.sevenDay" hoist force interactive class="quota-tooltip-wide" :placement="tooltipPlacement" :trigger="tooltipTrigger" @wa-show="resetTooltipPeriod($event, 'seven-day')">
            <QuotaTooltipContent
                v-bind="sevenDayTooltipData"
                :provider="provider"
                :provider-label="label"
                :can-cycle-period="canCyclePeriod"
                :show-costs="showCosts"
                :external-link="externalLink"
                @cycle-period="sevenDayTooltipPeriod = sevenDayTooltipData.roundToHour ? 'five-hour' : 'seven-day'"
                @open-graph="emit('open-graph', sevenDayTooltipData.roundToHour ? 'seven-day' : 'five-hour')"
            />
        </AppTooltip>
        <div :id="ids.extra" class="usage-quota" v-if="extraUsage">
            <div class="usage-bar usage-bar-extra">
                <div v-if="extraUsage.utilization != null" class="usage-lane usage-lane-solo">
                    <div class="usage-lane-fill" :style="{ width: extraRingValue + '%', '--usage-fill': extraColor }"></div>
                </div>
                <span v-else-if="extraUsage.remainingCredits != null" class="usage-balance">
                    <span class="usage-balance-dot" :style="{ background: extraColor }"></span>{{ $t('usage.extra.credits', { count: formatCreditCount(Math.round(extraUsage.remainingCredits)) }, Math.round(extraUsage.remainingCredits)) }}
                </span>
            </div>
            <span v-if="extraChipText" class="usage-burn-chip usage-burn-chip-neutral">{{ extraChipText }}</span>
            <div class="usage-quota-info">
                <span class="usage-quota-label">{{ $t('usage.extra.label') }}</span>
                <span v-if="extraUsage.utilization != null" class="usage-quota-reset">
                    <wa-relative-time v-if="useRelativeTime" :date.prop="extraUsageResetDate()" :format="relativeFormat" numeric="always" sync></wa-relative-time>
                    <template v-else>{{ formatAbsolute(extraUsageResetDate()) }}</template>
                </span>
            </div>
        </div>
        <AppTooltip v-if="extraUsage" :for="ids.extra" hoist force interactive :placement="tooltipPlacement" :trigger="tooltipTrigger">
            <QuotaExtraUsageContent :quota="quota" />
        </AppTooltip>
    </div>
</template>

<style scoped>
.usage-card {
    display: flex;
    flex-direction: column;
}

.usage-header {
    display: flex;
    align-items: center;
    gap: var(--wa-space-2xs);
    padding: var(--wa-space-3xs) 0;
}

.usage-provider-group {
    display: flex;
    align-items: center;
    gap: var(--wa-space-2xs);
    min-width: 0;
    padding: var(--wa-space-3xs) var(--wa-space-2xs);
    margin: calc(-1 * var(--wa-space-3xs)) calc(-1 * var(--wa-space-2xs));
}

.usage-provider-name {
    font-size: var(--wa-font-size-xs);
    font-weight: var(--wa-font-weight-semibold);
    color: var(--wa-color-text-normal);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}

.usage-header-when {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: var(--wa-space-3xs);
}

.usage-when-time {
    font-size: var(--wa-font-size-2xs);
    color: var(--wa-color-text-quiet);
}

.usage-quota {
    display: flex;
    align-items: center;
    gap: var(--wa-space-xs);
    max-width: 100%;
    padding: var(--wa-space-3xs) 0;
}
.usage-quota + .usage-quota {
    border-top: 1px solid var(--divider-color);
}

.usage-provider-icon {
    font-size: var(--wa-font-size-l);
    color: var(--wa-color-text-normal);
    flex: 0 0 auto;
}

.usage-provider-tooltip-name {
    font-weight: var(--wa-font-weight-bold);
}

/* ── C′ quota bar: dual usage/time lanes + burn chip + stacked meta ── */
.usage-bar {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
}

.usage-lane {
    position: relative;
    height: 6px;
    border-radius: var(--wa-border-radius-pill);
    /* The shared track token (neutral-tint.css): one step darker than the light canvas the
       footer sits on (fill-quiet has the canvas's own lightness and vanished there), a lifted
       grey in dark so the unfilled part stays readable on the footer. */
    background: var(--progress-track);
}

.usage-lane-fill {
    position: absolute;
    inset: 0 auto 0 0;
    border-radius: var(--wa-border-radius-pill);
}

/* Severity fills: a gradient from a lighter step of the colour, with a soft glow of it. */
.usage-lane-fill:not(.usage-lane-time) {
    background: linear-gradient(90deg, oklch(from var(--usage-fill) calc(l + 0.08) c h), var(--usage-fill));
    box-shadow: 0 0 0.25rem color-mix(in oklab, var(--usage-fill) 30%, transparent);
}

/* Time-elapsed reference lane — a neutral fill, distinct from the severity-colored
   usage fill. A softer mid grey in light (the loud fill reads too heavy there);
   the near-text light grey in dark (kept, reads well against the dark track). */
.usage-lane-time {
    background: var(--wa-color-neutral-border-loud);
}
html.wa-dark .usage-lane-time {
    background: var(--wa-color-neutral-fill-loud);
}

/* Projected cutoff on the time lane (shown when burning over 100%): the tail of
   the window from the forecast cutoff to the reset is hatched red, with a 2px
   vertical tick marking the exact cutoff point. Same "cutoff" the tooltip reports.
   left is set inline to the cutoff percentage on both. */
.usage-cutoff-hatch {
    position: absolute;
    top: 0;
    bottom: 0;
    right: 0;
    background: repeating-linear-gradient(135deg, var(--wa-color-danger) 0 3px, transparent 3px 7px);
    border-radius: 0 var(--wa-border-radius-pill) var(--wa-border-radius-pill) 0;
    pointer-events: none;
}

.usage-cutoff-tick {
    position: absolute;
    top: -1px;
    bottom: -1px;
    width: 2px;
    border-radius: 1px;
    background: var(--wa-color-danger);
    transform: translateX(-50%);
    pointer-events: none;
    z-index: 1;
}

/* Extra usage has no pace: a single solo lane (Claude %) or a balance readout (Codex). */
.usage-bar-extra {
    justify-content: center;
    min-height: 15px;
}
.usage-lane-solo {
    height: 8px;
}

.usage-balance {
    display: inline-flex;
    align-items: center;
    gap: var(--wa-space-2xs);
    font-size: var(--wa-font-size-xs);
    font-variant-numeric: tabular-nums;
    color: var(--wa-color-text-normal);
    white-space: nowrap;
}
.usage-balance-dot {
    width: 8px;
    height: 8px;
    border-radius: var(--wa-border-radius-circle);
    flex: 0 0 auto;
}

.usage-burn-chip {
    color: var(--chip-color);
    flex: 0 0 auto;
    font-size: var(--wa-font-size-2xs);
    font-weight: var(--wa-font-weight-bold);
    font-variant-numeric: tabular-nums;
    line-height: 1.4;
    padding: 0 var(--wa-space-2xs);
    border-radius: var(--wa-border-radius-pill);
    white-space: nowrap;
}
.usage-burn-chip-warning {
    color: oklch(from var(--wa-color-warning) 0.38 c h);
}
.usage-burn-chip-success {
    color: oklch(from var(--wa-color-success) calc(l - 0.12) c h);
}
.usage-burn-chip-danger {
    color: oklch(from var(--wa-color-danger) calc(l - 0.08) c h);
}
html.wa-dark .usage-burn-chip-warning {
    color: var(--chip-color);
}
html.wa-dark .usage-burn-chip-success {
    color: oklch(from var(--wa-color-success) calc(l + 0.08) c h);
}
html.wa-dark .usage-burn-chip-danger {
    color: oklch(from var(--wa-color-danger) calc(l + 0.1) c h);
}
.usage-burn-chip-neutral {
    color: var(--wa-color-text-normal);
    background: var(--wa-color-neutral-fill-quiet);
}

/* Two stacked lines (period label + reset time), but the reset line only exists
   once the period has started. Reserve its height and center the block, so a row
   without a reset time keeps the same height (the label stays centered instead of
   jumping up). */
.usage-quota-info {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    justify-content: center;
    min-height: calc(1.2 * (var(--wa-font-size-xs) + var(--wa-font-size-2xs)));
    line-height: 1.2;
    flex: 0 0 auto;
}

.usage-quota-label {
    font-size: var(--wa-font-size-xs);
    font-weight: var(--wa-font-weight-bold);
    color: var(--wa-color-text-normal);
}

.usage-quota-reset {
    font-size: var(--wa-font-size-2xs);
    color: var(--wa-color-text-quiet);
}

/* The rich 5h / 7d body sizes the tooltip (wa-tooltip caps it at 30ch by default); it stays
   inside the viewport. */
.quota-tooltip-wide {
    --max-width: min(26rem, calc(100vw - 2rem));
}
/* One even inset all around (the theme's body padding is tighter and uneven). */
.quota-tooltip-wide::part(body) {
    padding: var(--wa-space-m);
}

.quota-stale-icon {
    color: var(--wa-color-warning);
    font-size: var(--wa-font-size-l);
}
</style>
