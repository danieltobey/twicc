<script setup>
// Model & effort picker with two modes, shared by every surface that picks them
// (the session popover, the Settings defaults editor, the preset editor):
// - simple (default): provider (only when several are offered), model (a slider
//   over latest models with a select when labels collide or older models are
//   shown) and effort (a slider over the model's efforts);
// - matrix: the score matrix with its task controls (task type / difficulty /
//   favor / auto-select).
// Both read the same ``blocks`` (utils/agentMatrix.js) and emit the same
// ``select`` ({ provider, model, effort }), so the selection survives a switch
// of mode. The mode lives in the benchmarkTask store (``pickerMode``); the
// switch itself sits in the heading (MatrixHeadingLinks).
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useBenchmarkTaskStore } from '../../stores/benchmarkTask'
import { useResizeObserver } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { formatModelAge, formatModelDate, todayIsoDay } from '../../providers/baseHelpers'
import { PROVIDER } from '../../constants'
import {
    currentBlock, selectedRow, selectedEffort, sliderRows, enabledEfforts,
    effortForModel, providerStartSelection, sliderLabelsFit,
} from '../../utils/agentSimplePicker'
import SegmentedControl from '../ui/SegmentedControl.vue'
import ProviderIcon from '../ui/ProviderIcon.vue'
import AgentSettingsMatrix from './AgentSettingsMatrix.vue'
import AgentSettingsBenchmarkTask from './AgentSettingsBenchmarkTask.vue'
import AgentSettingNotice from './AgentSettingNotice.vue'

const props = defineProps({
    // Same shapes as AgentSettingsMatrix.
    blocks: { type: Array, default: () => [] },
    effortColumns: { type: Array, default: () => [] },
    // Forwarded to AgentSettingsBenchmarkTask (matrix mode).
    showAutoSelect: { type: Boolean, default: true },
    warnAboutReread: Boolean,
})

const emit = defineEmits(['select'])

const { t } = useI18n()
const taskStore = useBenchmarkTaskStore()
const isMatrix = computed(() => taskStore.pickerMode === 'matrix')

const block = computed(() => currentBlock(props.blocks))
const row = computed(() => selectedRow(block.value))
const effort = computed(() => selectedEffort(row.value))

// ─── Provider ────────────────────────────────────────────────────────────
// No ``icon`` key: SegmentedControl would draw it as a second, empty-family icon.
// The provider icon goes through the ``option-start-<value>`` slot instead.
const providerOptions = computed(() => props.blocks.map(b => ({ value: b.provider, label: b.label, hasIcon: !!b.icon })))

function onProviderChange(provider) {
    if (provider === block.value?.provider) return
    const start = providerStartSelection(props.blocks.find(b => b.provider === provider))
    if (start) emit('select', { provider, ...start })
}

// ─── Model ───────────────────────────────────────────────────────────────
const hasOldModels = computed(() => !!block.value?.rows.some(r => !r.isLatest))
const selectedIsOld = computed(() => !!row.value && !row.value.isLatest)
// A selected older model puts the picker in "older models" mode, and it stays
// there until a latest model is picked: no slider position stands for it.
const olderShown = computed(() => taskStore.showOlder || selectedIsOld.value)

// The day the model ages are worked out for. The picker stays mounted in its
// closed popover, so the day is read again each time it shows up (from no size
// to a size).
const today = ref(todayIsoDay())
const rootRef = ref(null)
useResizeObserver(rootRef, ([entry]) => {
    if (entry.contentRect.width) today.value = todayIsoDay()
})

const modelRows = computed(() => sliderRows(block.value).map(r => ({
    ...r,
    age: formatModelAge(r.releaseDate, today.value),
    date: r.releaseDate && formatModelDate(r.releaseDate),
})))
const hasModelDates = computed(() => modelRows.value.some(r => r.age))
const modelIndex = computed(() => Math.max(0, modelRows.value.findIndex(r => r.model === row.value?.model)))

function modelLabel(r) {
    return [r.name, r.version].filter(Boolean).join(' ')
}

// Text of a model in the select that lists the older ones too.
function modelOptionLabel(r) {
    const model = modelLabel(r)
    const age = formatModelAge(r.releaseDate, today.value)
    if (!age) return model
    return t('session.agentSettings.picker.modelWithAge', { model, age, date: formatModelDate(r.releaseDate) })
}

function pickModel(target) {
    if (!target) return
    const next = effortForModel(target, props.effortColumns, effort.value)
    if (next == null) return
    emit('select', { provider: block.value.provider, model: target.model, effort: next })
}

function onModelSlider(event) {
    pickModel(modelRows.value[Math.round(Number(event.target.value))])
}

function onModelSelect(event) {
    pickModel(block.value.rows.find(r => r.model === event.target.value))
}

// ─── Effort ──────────────────────────────────────────────────────────────
const effortItems = computed(() => {
    const supported = enabledEfforts(row.value)
    return props.effortColumns.filter(c => supported.includes(c.effort))
})
const effortIndex = computed(() => Math.max(0, effortItems.value.findIndex(c => c.effort === effort.value)))
const modelWarning = computed(() => {
    if (!props.warnAboutReread) return ''
    const alternative = block.value?.rows.some(candidate =>
        candidate.model !== row.value?.model && candidate.cells.some(cell => cell.enabled),
    )
    return alternative ? t('agentSettings.usageWarning.reread', { setting: t('common.labels.model') }) : ''
})
const effortWarning = computed(() => props.warnAboutReread && block.value?.provider === PROVIDER.CLAUDE_CODE && effortItems.value.length > 1
    ? t('agentSettings.usageWarning.reread', { setting: t('session.agentSettings.picker.effort') })
    : '')
const matrixWarning = computed(() => modelWarning.value && effortWarning.value
    ? t('agentSettings.usageWarning.modelAndEffort')
    : modelWarning.value || effortWarning.value)

function pickEffort(next) {
    if (next === undefined || next === effort.value) return
    emit('select', { provider: block.value.provider, model: row.value.model, effort: next })
}

function onEffortSlider(event) {
    pickEffort(effortItems.value[Math.round(Number(event.target.value))]?.effort)
}

// Left offset (as a CSS length) of the label of item ``i`` out of ``n``, so it
// sits under its slider position (the thumb centre runs from half a thumb to
// the track end minus half a thumb), plus the matching alignment shift: the
// first label starts at the slider's start, the last one ends at its end.
function labelStyle(i, n) {
    const ratio = n > 1 ? i / (n - 1) : 0
    return {
        left: `calc(var(--thumb-half) + (100% - 2 * var(--thumb-half)) * ${ratio})`,
        transform: `translateX(-${ratio * 100}%)`,
        '--ratio': ratio,
    }
}

function toggleOlder() {
    taskStore.showOlder = !taskStore.showOlder
}

// ─── Label layout ────────────────────────────────────────────────────────
// A model label is made of two parts (name + version). They sit side by side
// while every label of the row fits between neighbouring slider positions.
// The labels stack their parts if needed. If even the stacked labels collide,
// use a select so every model keeps its full label and a distinct hit area.
// The side-by-side width is read from the parts themselves, so it does not
// depend on the current layout. An effort label is a single word: no layout.
// A model label also has details under its name: the age and the release date.
// On a phone, or wherever they do not fit under every model, only the selected
// model shows them: no neighbour has anything on those lines then.
const PART_GAP = 4 // px, the gap between the two parts of a side-by-side label
const LABEL_MARGIN = 8 // px kept free between two neighbouring labels
const PHONE_WIDTH = 440 // px, widest window treated as a phone

function labelsLayout(container) {
    const labels = [...container.querySelectorAll('.slider-label')]
    const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
    const track = container.clientWidth - rootPx // thumb is 1rem wide
    const fit = widths => sliderLabelsFit(widths, track, LABEL_MARGIN)
    const parts = labels.map(label => [...label.querySelectorAll('.label-part')].map(part => part.offsetWidth))
    const sideBySide = parts.map(widths => widths.reduce((sum, w) => sum + w, 0) + PART_GAP * (widths.length - 1))
    const stacked = !fit(sideBySide)
    const names = stacked ? parts.map(widths => Math.max(...widths)) : sideBySide
    const useSelect = !fit(names) || names.some(width => width > container.clientWidth - rootPx / 2)
    const details = labels.map(label => label.querySelector('.label-details')?.offsetWidth ?? 0)
    const selectedDetails = window.innerWidth <= PHONE_WIDTH || !fit(names.map((w, i) => Math.max(w, details[i])))
    return { stacked, selectedDetails, useSelect }
}

// Tracks one labels row: re-measures when its box resizes or ``source`` changes.
function useLabelsLayout(containerRef, source) {
    const layout = ref({ stacked: false, selectedDetails: false, useSelect: false })
    let observer = null
    function measure() {
        const el = containerRef.value
        // Hidden (closed popover): no width to judge by, keep the last answer.
        if (!el || !el.clientWidth) return
        const next = labelsLayout(el)
        if (next.stacked !== layout.value.stacked || next.selectedDetails !== layout.value.selectedDetails
            || next.useSelect !== layout.value.useSelect) layout.value = next
    }
    watch(containerRef, (el, old) => {
        if (old) observer?.unobserve(old)
        if (el) {
            observer ??= new ResizeObserver(measure)
            observer.observe(el)
            measure()
        }
    }, { flush: 'post' })
    watch(source, () => nextTick(measure), { flush: 'post' })
    onBeforeUnmount(() => observer?.disconnect())
    return layout
}

const modelLabelsRef = ref(null)
const modelLayout = useLabelsLayout(modelLabelsRef, modelRows)
const useModelSelect = computed(() => olderShown.value || modelLayout.value.useSelect)
const modelOptions = computed(() => olderShown.value ? block.value?.rows ?? [] : modelRows.value)

// Older models only matter to the matrix scores; the simple picker has no
// scores, so a leftover "Show older models" would only be a surprise there.
watch(() => taskStore.pickerMode, (mode) => {
    if (mode === 'simple' && !selectedIsOld.value) taskStore.showOlder = false
})
</script>

<template>
    <!-- Own column with the host's gap, so the task controls keep their tightened
         spacing under the matrix; the top margin sets it off from the links row
         above. -->
    <div v-if="isMatrix" ref="rootRef" class="matrix-mode">
        <AgentSettingsMatrix
            :blocks="blocks"
            :today="today"
            :effort-columns="effortColumns"
            :usage-warning="matrixWarning"
            @select="emit('select', $event)"
        />
        <AgentSettingsBenchmarkTask :provider-count="blocks.length" :show-auto-select="showAutoSelect" />
    </div>

    <div v-else-if="block" ref="rootRef" class="simple-picker">
        <template v-if="blocks.length > 1">
            <span class="simple-label">{{ $t('session.agentSettings.picker.provider') }}</span>
            <SegmentedControl
                class="simple-provider"
                :label="$t('session.agentSettings.picker.provider')"
                :model-value="block.provider"
                :options="providerOptions"
                @update:model-value="onProviderChange"
            >
                <template v-for="o in providerOptions" :key="o.value" #[`option-start-${o.value}`]>
                    <ProviderIcon v-if="o.hasIcon" :provider="o.value" class="simple-provider-icon" />
                </template>
            </SegmentedControl>
            <div class="simple-gap"></div>
        </template>

        <span class="simple-label">
            {{ $t('common.labels.model') }}
            <AgentSettingNotice v-if="modelWarning" :text="modelWarning" data-usage-warning="model" />
        </span>
        <wa-select
            v-if="useModelSelect"
            class="model-select"
            size="small"
            :aria-label="$t('common.labels.model')"
            :value.prop="row?.model ?? ''"
            @change="onModelSelect"
        >
            <wa-option v-for="r in modelOptions" :key="r.model" :value="r.model" :disabled="!r.cells.some(c => c.enabled)">
                <span class="model-option-label">{{ modelOptionLabel(r) }}</span>
            </wa-option>
        </wa-select>
        <wa-slider
            v-else
            class="simple-slider"
            size="small"
            with-markers
            :aria-label="$t('session.agentSettings.picker.modelOrder')"
            :min.prop="0"
            :max.prop="Math.max(0, modelRows.length - 1)"
            :step.prop="1"
            :disabled.prop="modelRows.length < 2"
            :value.prop="modelIndex"
            @input="onModelSlider"
        ></wa-slider>
        <div class="simple-below model-below">
            <div
                v-if="!olderShown"
                ref="modelLabelsRef"
                class="slider-labels"
                :class="{ stacked: modelLayout.stacked, 'has-details': hasModelDates, 'selected-details': modelLayout.selectedDetails, 'measure-only': useModelSelect }"
                :inert="useModelSelect"
            >
                <button
                    v-for="(r, i) in modelRows"
                    :key="r.model"
                    type="button"
                    class="slider-label model-label"
                    :class="{ active: r.model === row?.model }"
                    :style="labelStyle(i, modelRows.length)"
                    @click="pickModel(r)"
                >
                    <span class="model-label-name">
                        <span class="label-part">{{ r.name }}</span>
                        <span v-if="r.version" class="label-part">{{ r.version }}</span>
                    </span>
                    <span v-if="r.age" class="label-details">
                        <span>{{ r.age }}</span>
                        <span>{{ r.date }}</span>
                    </span>
                </button>
            </div>
            <button
                v-if="hasOldModels && !selectedIsOld"
                type="button"
                class="picker-link"
                @click="toggleOlder"
            >{{ olderShown ? $t('session.agentSettings.matrix.hideOlder') : $t('session.agentSettings.matrix.showOlder') }}</button>
        </div>
        <div class="simple-gap"></div>

        <span class="simple-label">
            {{ $t('session.agentSettings.picker.effort') }}
            <AgentSettingNotice v-if="effortWarning" :text="effortWarning" data-usage-warning="effort" />
        </span>
        <wa-slider
            class="simple-slider"
            size="small"
            with-markers
            :aria-label="$t('session.agentSettings.picker.effort')"
            :min.prop="0"
            :max.prop="Math.max(0, effortItems.length - 1)"
            :step.prop="1"
            :disabled.prop="effortItems.length < 2"
            :value.prop="effortIndex"
            @input="onEffortSlider"
        ></wa-slider>
        <div class="simple-below">
            <div class="slider-labels">
                <button
                    v-for="(c, i) in effortItems"
                    :key="c.effort"
                    type="button"
                    class="slider-label"
                    :class="{ active: c.effort === effort }"
                    :style="labelStyle(i, effortItems.length)"
                    @click="pickEffort(c.effort)"
                >{{ c.label }}</button>
            </div>
        </div>

        <wa-divider class="simple-divider"></wa-divider>
    </div>
</template>

<style scoped>
.picker-link {
    align-self: flex-start;
    background: none;
    border: none;
    padding: 0;
    cursor: pointer;
    font-size: var(--wa-font-size-xs);
    color: var(--wa-color-brand-60);
    &:hover {
        text-decoration: underline;
    }
}

/* The host's heading pulls what follows it up (negative bottom margin): the
   top margins give the picker back some room under the heading. */
.matrix-mode {
    display: flex;
    flex-direction: column;
    gap: var(--wa-space-m);
    margin-top: var(--wa-space-s);
}

/* Labels in the first column, controls in the second (like the task controls),
   each label centred on its control. The labels under a slider, and the groups'
   spacing, are rows of their own. */
.simple-picker {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    column-gap: var(--wa-space-xs);
    margin-top: var(--wa-space-s);
}

.simple-label {
    display: flex;
    align-items: center;
    font-size: var(--wa-font-size-s);
    color: var(--wa-color-text-normal);
    white-space: nowrap;
}

.simple-gap {
    grid-column: 1 / -1;
    height: var(--wa-space-s);
}

.simple-below {
    grid-column: 2;
    display: flex;
    flex-direction: column;
    gap: var(--wa-space-3xs);
    min-width: 0;
}

.simple-provider {
    justify-self: start;
}

.model-below {
    position: relative;
}

.model-option-label {
    white-space: normal;
    overflow-wrap: anywhere;
}

.simple-slider {
    --thumb-width: 1rem;
    --thumb-height: 1rem;
    --track-size: 0.5rem;
}

/* Web Awesome's native stylesheet puts a 0.75em end margin on every icon
   followed by a sibling inside a <button>: set it explicitly. */
.simple-provider-icon {
    margin-inline: 0 var(--wa-space-2xs) !important;
}

/* Labels sit under the slider, each one at its own position (absolute, shifted
   by labelStyle). --thumb-half is half the thumb width set on the slider. */
.slider-labels {
    --thumb-half: 0.5rem;
    --names-height: 1.4rem;
    position: relative;
    height: var(--names-height);
    &.stacked {
        --names-height: 2.6rem;
    }
    /* Two more lines: the age and the release date. */
    &.has-details {
        height: calc(var(--names-height) + 2 * 1.2 * var(--wa-font-size-2xs));
    }
}

/* Keep the label widths measurable while the select is in use so widening
   the picker can restore the slider. The hidden labels take no space. */
.slider-labels.measure-only {
    position: absolute;
    inset: 0 0 auto;
    overflow: clip;
    visibility: hidden;
}

.slider-label {
    position: absolute;
    top: 0;
    /* Web Awesome's native stylesheet gives every <button> a form-control height. */
    height: auto;
    min-height: 0;
    display: inline-flex;
    align-items: baseline;
    gap: 4px; /* PART_GAP */
    background: none;
    border: none;
    padding: 0;
    cursor: pointer;
    white-space: nowrap;
    font-size: var(--wa-font-size-xs);
    line-height: 1.2;
    color: var(--wa-color-text-quiet);
    &.active {
        color: var(--wa-color-text-normal);
        font-weight: var(--wa-font-weight-semibold);
    }
    &:hover {
        color: var(--wa-color-text-normal);
    }
}

/* The name and version line, then the details under it. */
.slider-label.model-label {
    flex-direction: column;
    align-items: center;
    gap: 0;
}

.model-label-name {
    display: inline-flex;
    align-items: baseline;
    gap: 4px; /* PART_GAP */
}

.label-details {
    display: flex;
    flex-direction: column;
    align-items: center;
    width: max-content;
    font-size: var(--wa-font-size-2xs);
    font-weight: var(--wa-font-weight-normal);
}

/* Phone, or no room under every model: the selected one only, out of the flow so the
   names keep their place, and shifted like the labels so the details of the
   first and the last model stay within the slider. The others are hidden, not
   removed: labelsLayout still measures them. */
.selected-details .label-details {
    position: absolute;
    top: 100%;
    left: calc(var(--ratio) * 100%);
    transform: translateX(calc(var(--ratio) * -100%));
}

.selected-details .slider-label:not(.active) .label-details {
    visibility: hidden;
}

/* Too narrow for side-by-side parts: the second part goes under the first. */
.stacked :is(.slider-label, .model-label-name) {
    flex-direction: column;
    align-items: center;
    gap: 0;
}

/* Closes the block, like the matrix's task controls. */
.simple-divider {
    grid-column: 1 / -1;
    margin: var(--wa-space-s) 0 0;
}
</style>
