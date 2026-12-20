<script setup>
// SidebarUsageProvider.vue - One provider's block in the sidebar's usage panel:
// its name, then one row per quota (5h, 7d, extra usage). Each row opens its
// detailed popover. The columns are those of the panel's grid (SidebarUsagePanel).
import { computed, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import { getSelectedPace } from '../../composables/useSelectedPace'
import { extraUsageResetDate, useProviderQuota, useQuotaTooltipTrigger, useUsageTimeFormat } from '../../composables/useProviderQuota'
import { formatCreditCount, formatPace, formatQuotaDuration, getPaceSeverity, getQuotaTime, getRecentPaceOptions, getUsedPct, paceGaugeState } from '../../utils/usage'
import AppTooltip from '../ui/AppTooltip.vue'
import ProviderIcon from '../ui/ProviderIcon.vue'
import QuotaExtraUsageContent from './QuotaExtraUsageContent.vue'
import QuotaPopover from './QuotaPopover.vue'
import QuotaStaleContent from './QuotaStaleContent.vue'

const props = defineProps({
    provider: { type: String, required: true },
    active: { type: Boolean, default: false },
    /** Every provider of the panel: the popovers can switch between them. */
    providers: { type: Array, required: true },
    /** Placement of the row popovers. */
    tooltipPlacement: { type: String, default: 'right' },
})

// `open-graph` (provider, period)
const emit = defineEmits(['open-graph'])

const { t, locale } = useI18n()
const quota = useProviderQuota(() => props.provider)
const { label, fiveHour, sevenDay, fiveHourColor, sevenDayColor, extraUsage, extraColor, now, fetchedDate, isStale } = quota
const { useRelativeTime, relativeFormat, formatAbsolute } = useUsageTimeFormat()
const trigger = useQuotaTooltipTrigger()
const detailTrigger = computed(() => trigger.value === 'click' ? 'manual' : trigger.value)
const detailTips = new Map()
const hintTips = new Map()
const nameTip = ref(null)
const hoveredNameRow = ref(null)
let activatedRow = null

function setDetailTip(key, tip) {
    if (tip) detailTips.set(key, tip)
    else {
        detailTips.delete(key)
        if (activatedRow === key) activatedRow = null
    }
}

function setHintTip(id, tip) {
    if (tip) hintTips.set(id, tip)
    else hintTips.delete(id)
}

function openDetails(key) {
    const tip = detailTips.get(key)
    if (!tip) return
    // An existing details popup can be reused during a quick reopen without a new
    // wa-show event. Cancel the hints for its hit area here, including pending hovers.
    nameTip.value?.hide()
    hintTips.get(`${key}-track`)?.hide()
    hintTips.get(`${key}-pace`)?.hide()
    // Keep details opened by explicit activation in place until dismissed.
    activatedRow = key
    tip.setTrigger('manual')
    tip.show()
}

function restoreDetailsTrigger(event, key) {
    if (event.target === event.currentTarget && !event.currentTarget.open) {
        if (activatedRow === key) activatedRow = null
        detailTips.get(key)?.setTrigger(detailTrigger.value)
    }
}

function rowAtProviderName(event) {
    return rows.value.find(row => {
        const bounds = event.currentTarget.ownerDocument.getElementById(row.id)?.getBoundingClientRect()
        return bounds && event.clientY >= bounds.top && event.clientY < bounds.bottom
    })?.key
}

// Hovering a cell with its own hint cancels a pending row hover. If details are
// already open, give the pointer time to cross the row on its way to the controls.
function cancelPendingDetails(key) {
    const tip = detailTips.get(key)
    if (tip && !tip.isOpen()) tip.hide()
}

function handleRowGapHover(event, key) {
    // The row is the tooltip's anchor, but its gaps are not hover targets.
    event.stopImmediatePropagation()
    cancelPendingDetails(key)
}

function handlePaceFocus(key) {
    // The row anchor receives focus events in capture, including focus on its gauge.
    if (activatedRow !== key) detailTips.get(key)?.hide()
}

const uid = useId()
const nameId = `${uid}-name`
const staleId = `${uid}-stale`

function usedCells(source) {
    const used = getUsedPct(source)
    return {
        width: `${Math.min(used, 100)}%`,
        percent: new Intl.NumberFormat(locale.value, { style: 'percent' }).format(used / 100),
    }
}

// Resolve the same effective selection as the popover, including when a saved
// lookback is temporarily unavailable.
function selectedPace(data, period) {
    if (!data) return null
    const chosen = getSelectedPace(props.provider, period)
    const recent = chosen === 'window' ? null : getRecentPaceOptions(data).find(({ key }) => key === chosen)
    return recent ?? { rate: data.burnRate, label: t('usage.quota.pace.window') }
}

const selectedPaces = computed(() => ({
    'five-hour': selectedPace(fiveHour.value, 'five-hour'),
    'seven-day': selectedPace(sevenDay.value, 'seven-day'),
}))

// The gauge takes the colour of the pace it shows (its band), red when the quota is used up.
function paceColor(data, rate) {
    const severity = getUsedPct(data) >= 100 ? 'danger' : getPaceSeverity(rate)
    return `var(--wa-color-${severity})`
}

const rows = computed(() => {
    const result = []
    const nowMs = now.value
    for (const [period, data, color, periodKey] of [
        ['five-hour', fiveHour.value, fiveHourColor.value, 'usage.period.fiveHoursShort'],
        ['seven-day', sevenDay.value, sevenDayColor.value, 'usage.period.sevenDaysShort'],
    ]) {
        if (!data) continue
        const time = getQuotaTime(data, nowMs)
        const remainingMs = data.resetsAt ? new Date(data.resetsAt) - nowMs : null
        const elapsedPct = remainingMs > 0 && remainingMs <= data.windowMs
            ? 100 * (1 - remainingMs / data.windowMs)
            : null
        const { rate, label, measured } = selectedPaces.value[period]
        const pace = paceGaugeState(rate)
        result.push({
            key: period,
            id: `${uid}-${period}`,
            color,
            label: t(periodKey),
            ...usedCells(data),
            timeLeft: time ? formatQuotaDuration(time.leftMs, { wholeDays: true }) : '',
            elapsedPct,
            pace,
            paceLabel: label,
            paceMeasured: measured,
            paceText: pace ? formatPace(rate) : '',
            paceColor: paceColor(data, rate),
        })
    }
    const extra = extraUsage.value
    if (extra) {
        const row = { key: 'extra', id: `${uid}-extra`, color: extraColor.value, label: t('usage.extra.label') }
        if (extra.utilization != null) {
            Object.assign(row, usedCells(extra), { timeLeft: formatQuotaDuration(extraUsageResetDate() - nowMs, { wholeDays: true }) })
        } else if (extra.remainingCredits != null) {
            // A balance without a limit (Codex): no share to draw.
            row.credits = Math.round(extra.remainingCredits)
        }
        result.push(row)
    }
    return result
})
</script>

<template>
    <div class="usage-block" :class="{ 'is-active-provider': active && rows.length > 0 }">
        <div class="usage-name" :style="{ gridRow: `1 / span ${rows.length}` }">
            <span
                :id="nameId"
                class="usage-name-label"
                @click="openDetails(rowAtProviderName($event))"
                @mousemove="hoveredNameRow = rowAtProviderName($event)"
                @mouseleave="hoveredNameRow = null"
            >
                <ProviderIcon class="usage-name-icon" :provider="provider" />
                <span class="usage-name-text">{{ label }}</span>
            </span>
            <wa-icon v-if="isStale" :id="staleId" name="triangle-exclamation" class="usage-stale-icon"></wa-icon>
        </div>
        <div
            v-for="(row, index) in rows"
            :id="row.id"
            :key="row.key"
            class="usage-row"
            :class="{ 'is-name-hovered': hoveredNameRow === row.key }"
            :style="{ gridRow: index + 1 }"
            role="button"
            tabindex="0"
            :aria-labelledby="`${nameId} ${row.id}-period`"
            @click="openDetails(row.key)"
            @keydown.enter.prevent="openDetails(row.key)"
            @keydown.space.prevent
            @keyup.space.prevent="openDetails(row.key)"
            @mouseover.self="handleRowGapHover($event, row.key)"
        >
            <span :id="`${row.id}-period`" class="usage-period">{{ row.label }}</span>
            <span v-if="row.credits != null" class="usage-credits" @mouseover.stop="cancelPendingDetails(row.key)">{{ $t('usage.extra.credits', { count: formatCreditCount(row.credits) }, row.credits) }}</span>
            <div v-else :id="`${row.id}-track`" class="usage-track" @mouseover.stop="cancelPendingDetails(row.key)">
                <div class="usage-track-fill" :style="{ width: row.width, background: row.color }"></div>
                <span v-if="row.elapsedPct != null" class="usage-track-time" :style="{ '--elapsed': row.elapsedPct + '%' }" aria-hidden="true"></span>
            </div>
            <span class="usage-percent">{{ row.percent }}</span>
            <span
                :id="`${row.id}-pace`"
                class="usage-pace-cell"
                :tabindex="row.pace ? 0 : undefined"
                :aria-labelledby="row.pace ? `${row.id}-pace-value` : undefined"
                @focus="handlePaceFocus(row.key)"
                @mouseover.stop="cancelPendingDetails(row.key)"
            >
                <template v-if="row.pace">
                    <span class="usage-pace" :class="{ 'is-pegged': row.pace.pegged }" :style="{ '--pace-color': row.paceColor, '--pace-pos': row.pace.position }"></span>
                    <span :id="`${row.id}-pace-value`" class="usage-pace-value">{{ row.paceText }}</span>
                </template>
            </span>
        </div>

        <AppTooltip ref="nameTip" :for="nameId" class="usage-overlay" hoist force :trigger="detailTrigger">
            <div class="usage-name-tooltip">
                <strong>{{ $t('usage.provider.label', { provider: label }) }}</strong>
                <span v-if="fetchedDate" class="usage-name-tooltip-when">
                    <span>{{ $t('usage.lastUpdate') }}</span>
                    <wa-relative-time v-if="useRelativeTime" :date.prop="fetchedDate" :format="relativeFormat" numeric="always" sync></wa-relative-time>
                    <span v-else>{{ formatAbsolute(fetchedDate) }}</span>
                </span>
            </div>
        </AppTooltip>
        <!-- Above its icon: to the right, it would cover the rows. -->
        <AppTooltip v-if="isStale" :for="staleId" hoist force interactive dismiss-on-outside-press placement="top-start" class="usage-overlay usage-stale-popover" :trigger="trigger">
            <QuotaStaleContent :quota="quota" />
        </AppTooltip>
        <template v-for="row in rows" :key="row.key">
            <AppTooltip v-if="row.timeLeft" :ref="tip => setHintTip(`${row.key}-track`, tip)" :for="`${row.id}-track`" class="usage-overlay" hoist trigger="hover">
                {{ $t('usage.quota.timeLeft', { duration: row.timeLeft }) }}
            </AppTooltip>
            <AppTooltip v-if="row.pace" :ref="tip => setHintTip(`${row.key}-pace`, tip)" :for="`${row.id}-pace`" class="usage-overlay" hoist force trigger="hover focus">
                <div>{{ row.paceLabel }}</div>
                <div v-if="row.paceMeasured">{{ row.paceMeasured }}</div>
            </AppTooltip>
            <AppTooltip v-if="row.key === 'extra'" :ref="tip => setDetailTip(row.key, tip)" :for="row.id" class="usage-overlay" hoist force interactive dismiss-on-outside-press :placement="tooltipPlacement" :trigger="detailTrigger" @wa-after-hide="restoreDetailsTrigger($event, row.key)">
                <QuotaExtraUsageContent :quota="quota" />
            </AppTooltip>
            <QuotaPopover
                v-else
                :ref="tip => setDetailTip(row.key, tip)"
                :for="row.id"
                class="usage-overlay"
                :provider="provider"
                :period="row.key"
                :providers="providers"
                :placement="tooltipPlacement"
                :trigger="detailTrigger"
                @wa-after-hide="restoreDetailsTrigger($event, row.key)"
                @open-graph="(shownProvider, period) => emit('open-graph', shownProvider, period)"
            />
        </template>
    </div>
</template>

<style scoped>
/* Subgrids all the way down: every cell sits in the panel's own columns. */
.usage-block {
    display: grid;
    grid-column: 1 / -1;
    grid-template-columns: subgrid;
    position: relative;
}
.usage-block + .usage-block {
    margin-top: calc(2 * var(--wa-space-2xs));
}
.usage-block:not(.is-active-provider) + .usage-block:not(.is-active-provider) {
    margin-top: var(--wa-space-2xs);
    padding-top: var(--wa-space-2xs);
    border-top: 1px solid var(--divider-color);
}
.usage-block.is-active-provider::before {
    content: '';
    position: absolute;
    inset: -2px -4px;
    border: 1px solid var(--wa-color-brand-border-loud);
    pointer-events: none;
}

.usage-name {
    grid-column: 1;
    display: flex;
    align-items: center;
    gap: var(--wa-space-2xs);
    min-width: 0;
    z-index: 1;
    pointer-events: none;
}
.usage-name-label {
    display: inline-flex;
    align-items: center;
    min-width: 0;
    font-weight: var(--wa-font-weight-semibold);
    cursor: pointer;
    pointer-events: auto;
}
.usage-name-text {
    overflow: hidden;
    text-overflow: ellipsis;
}
.usage-name-icon {
    display: none;
    font-size: var(--wa-font-size-l);
}

.usage-row {
    --usage-row-highlight: color-mix(in srgb, var(--wa-color-text-normal) 12%, transparent);
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: subgrid;
    align-items: center;
    padding-block: var(--wa-space-3xs);
    position: relative;
    border-radius: var(--wa-border-radius-s);
    cursor: pointer;
}

.usage-row:focus-within {
    background: var(--usage-row-highlight);
}
@media (hover: hover) {
    .usage-row:is(:hover, .is-name-hovered) {
        background: var(--usage-row-highlight);
    }
}
.usage-track {
    position: relative;
    height: 0.45rem;
    border-radius: var(--wa-border-radius-pill);
    background: var(--progress-track);
    overflow: hidden;
}
.usage-track-fill {
    height: 100%;
}
.usage-track-time {
    position: absolute;
    inset-block: 0;
    inset-inline-start: clamp(1px, var(--elapsed), calc(100% - 1px));
    width: 1px;
    background: white;
    box-shadow: 0 0 0 1px black;
    pointer-events: none;
}
/* Pace gauge: centre line = on pace; the marker sits at its position, and the whole
   track takes the colour when the marker is pegged at an end. */
.usage-pace-cell {
    grid-column: 5;
    display: flex;
    align-items: center;
    gap: var(--wa-space-2xs);
}
.usage-pace {
    position: relative;
    flex: none;
    width: 3rem;
    height: 0.45rem;
    border-radius: var(--wa-border-radius-pill);
    background: var(--progress-track);
}
.usage-pace::before {
    content: '';
    position: absolute;
    left: 50%;
    top: -0.15rem;
    bottom: -0.15rem;
    width: 1px;
    background: var(--wa-color-text-normal);
}
.usage-pace::after {
    content: '';
    position: absolute;
    top: -0.12rem;
    bottom: -0.12rem;
    left: calc(var(--pace-pos) * 100%);
    width: 0.28rem;
    transform: translateX(-50%);
    background: var(--pace-color);
}
.usage-pace.is-pegged {
    background: var(--pace-color);
}
.usage-pace.is-pegged::after {
    background: var(--wa-color-text-normal);
}
.usage-credits {
    overflow: hidden;
    text-overflow: ellipsis;
}
.usage-track,
.usage-credits {
    grid-column: 3;
}
.usage-percent {
    grid-column: 4;
    text-align: right;
}
.usage-period {
    grid-column: 2;
    font-weight: var(--wa-font-weight-semibold);
}
/* Keep the usage bars readable as the sidebar narrows. */
@container sidebar (width <= 17rem) {
    .usage-pace-value {
        display: none;
    }
}
@container sidebar (width <= 13.5rem) {
    .usage-pace-cell {
        display: none;
    }
}
@container sidebar (width <= 150px) {
    .usage-name-text,
    .usage-period,
    .usage-percent {
        display: none;
    }
    .usage-name-icon {
        display: inline-flex;
    }
    .usage-track,
    .usage-credits {
        grid-column: 2;
    }
}

/* Hover-safe bridge for the interactive popovers.
 *
 * These popovers hold buttons ("View graph", the external link) on their last
 * row, i.e. right at the gap wa-tooltip leaves between the anchor and the
 * tooltip body (its `distance`). To reach a button the pointer must
 * cross that gap. wa-tooltip bridges it with its own "hover-bridge" — but that
 * bridge is a `position: fixed` element clipped via `clip-path` to viewport
 * coordinates from getBoundingClientRect(), while the tooltip body itself is
 * rendered in the browser top layer (native popover). The two only line up when
 * nothing displaces the fixed element: any ancestor establishing a containing
 * block for fixed descendants (a page-level `filter`/`transform`, e.g. injected
 * by an extension such as Dark Reader) or fractional display scaling shifts the
 * bridge off the gap, so the tooltip is dismissed the instant the pointer leaves
 * the row — before it reaches the buttons. Reported by users on Chromium; not
 * reproducible on a plain 100%/integer-DPR setup.
 *
 * On desktop the popovers are placed to the right of their row, so the gap to
 * bridge is on the right edge. Extending the anchor's own hit-area rightward
 * keeps `anchor:matches(':hover')` true across the gap (the condition wa-tooltip
 * re-checks on mouseout), independent of that coordinate math. The strip is
 * transparent, sits beside the row (never over it), and stays below the top-layer
 * tooltip, so it never blocks the buttons. (On a touch device the tooltip is shown
 * on tap, not on hover, so this bridge is a no-op there.)
 *
 * This strip only covers the row's own height, so it misses a diagonal move
 * towards a button further down a tall tooltip. AppTooltip's `interactive` prop
 * is what actually makes the crossing safe, whatever its shape; the strip stays
 * because it keeps the straight-across move instant, with no timer involved. */
.usage-row::after {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 100%;
    /* Slightly wider than the tooltip's distance so it overlaps the
       tooltip body with no bare pixel in between. */
    width: 12px;
}
.usage-stale-icon {
    color: var(--wa-color-warning);
    font-size: var(--wa-font-size-m);
    flex: 0 0 auto;
    pointer-events: auto;
}
/* Room for the full date of the last update on one line. */
.usage-stale-popover {
    --max-width: min(22rem, calc(100vw - 2rem));
}

.usage-name-tooltip {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--wa-space-3xs);
}
.usage-name-tooltip-when {
    display: flex;
    gap: var(--wa-space-2xs);
    font-size: var(--wa-font-size-2xs);
    color: var(--wa-color-text-quiet);
}
</style>
