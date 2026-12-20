<script setup>
// SidebarUsagePanel.vue - The usage quotas at the bottom of the sidebar: one
// block per provider, all on one grid, so every element lines up in columns
// across all the rows: provider | period | bar | % used | pace.
import SidebarUsageProvider from './SidebarUsageProvider.vue'

defineProps({
    /** The providers to show, each with usage data. */
    providers: { type: Array, required: true },
    activeProvider: { type: String, default: null },
    /** Placement of the row popovers. */
    tooltipPlacement: { type: String, default: 'right' },
})

// `open-graph` (provider, period)
const emit = defineEmits(['open-graph'])

let openTooltip = null

function showOnlyOneTooltip(event) {
    const next = event.target
    if (!next.matches('wa-tooltip.usage-overlay')) return
    if (openTooltip !== next && openTooltip?.open) {
        // An activated details popup stays open until dismissed or another row is activated.
        if (openTooltip.trigger === 'manual' && next.trigger !== 'manual') {
            event.preventDefault()
            event.stopPropagation()
            return
        }
        openTooltip.hide()
    }
    openTooltip = next
}
</script>

<template>
    <div class="usage-panel" @wa-show.capture="showOnlyOneTooltip">
        <SidebarUsageProvider
            v-for="provider in providers"
            :key="provider"
            :provider="provider"
            :providers="providers"
            :active="provider === activeProvider"
            :tooltip-placement="tooltipPlacement"
            @open-graph="(shownProvider, period) => emit('open-graph', shownProvider, period)"
        />
    </div>
</template>

<style scoped>
.usage-panel {
    display: grid;
    /* The names give way (ellipsis) before the figures leave the panel. */
    grid-template-columns: minmax(0, auto) auto minmax(1rem, 1fr) auto auto;
    column-gap: var(--wa-space-xs);
    font-size: var(--wa-font-size-xs);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    color: var(--wa-color-text-normal);
}
/* The cells of the dropped columns are hidden at the same widths (SidebarUsageProvider). */
@container sidebar (width <= 13.5rem) {
    .usage-panel {
        grid-template-columns: minmax(0, auto) auto minmax(1rem, 1fr) auto;
    }
}
@container sidebar (width <= 150px) {
    .usage-panel {
        grid-template-columns: auto minmax(0, 1fr);
    }
}
</style>
