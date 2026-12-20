<script setup>
// QuotaPopover.vue - The popover of one row of the sidebar's usage panel
// (SidebarUsagePanel): the 5h / 7d quota body (QuotaTooltipContent). It opens on
// the provider and the period of its row. Its two switches change only what it
// shows, and "View graph" asks for the graph of what is shown.
import { computed, ref } from 'vue'
import { useProviderQuota } from '../../composables/useProviderQuota'
import { useSettingsStore } from '../../stores/settings'
import AppTooltip from '../ui/AppTooltip.vue'
import QuotaTooltipContent from '../app/QuotaTooltipContent.vue'

const props = defineProps({
    provider: { type: String, required: true },
    /** @type {import('vue').PropType<'five-hour'|'seven-day'>} */
    period: { type: String, required: true },
    /** The providers its switch goes through. */
    providers: { type: Array, required: true },
})

// `open-graph` (provider, period)
const emit = defineEmits(['open-graph'])

const settingsStore = useSettingsStore()
const tooltip = ref(null)

defineExpose({
    show() {
        // Activation can reuse the popup before the previous hide finishes.
        resetToRow()
        return tooltip.value?.show()
    },
    hide: () => tooltip.value?.hide(),
    isOpen: () => tooltip.value?.isOpen(),
    setTrigger: trigger => tooltip.value?.setTrigger(trigger),
})

const shownProvider = ref(props.provider)
const shownPeriod = ref(props.period)
const { label, externalLink, canCyclePeriod, periodData } = useProviderQuota(shownProvider)
const data = computed(() => periodData(shownPeriod.value))
// What is really shown: a provider without the asked period shows its other one.
const dataPeriod = computed(() => (data.value.roundToHour ? 'seven-day' : 'five-hour'))

function reset(event) {
    // wa-show bubbles: ignore the ones of nested wa-* elements.
    if (event.target !== event.currentTarget) return
    resetToRow()
}

function resetToRow() {
    shownProvider.value = props.provider
    shownPeriod.value = props.period
}

function cycleProvider() {
    const index = props.providers.indexOf(shownProvider.value)
    shownProvider.value = props.providers[(index + 1) % props.providers.length]
}

function cyclePeriod() {
    shownPeriod.value = dataPeriod.value === 'seven-day' ? 'five-hour' : 'seven-day'
}
</script>

<template>
    <AppTooltip ref="tooltip" hoist force interactive dismiss-on-outside-press lazy class="quota-popover" @wa-show="reset">
        <QuotaTooltipContent
            v-bind="data"
            :provider="shownProvider"
            :provider-label="label"
            :can-cycle-provider="providers.length > 1"
            :can-cycle-period="canCyclePeriod"
            :show-costs="settingsStore.areCostsShown"
            :external-link="externalLink"
            @cycle-provider="cycleProvider"
            @cycle-period="cyclePeriod"
            @open-graph="emit('open-graph', shownProvider, dataPeriod)"
        />
    </AppTooltip>
</template>

<style scoped>
/* The body sizes the tooltip (wa-tooltip caps it at 30ch by default); it stays inside the viewport. */
.quota-popover {
    --max-width: min(26rem, calc(100vw - 2rem));
}
/* One even inset all around (the theme's body padding is tighter and uneven). */
.quota-popover::part(body) {
    padding: var(--wa-space-m);
}
</style>
