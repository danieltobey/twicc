import { reactive } from 'vue'

/**
 * One pace selection per provider and period, shared by the quota popovers
 * and the sidebar gauges until the page is reloaded.
 */
const selectedPaces = reactive(new Map())

export function getSelectedPace(provider, period) {
    return selectedPaces.get(provider)?.[period] ?? 'window'
}

export function setSelectedPace(provider, period, pace) {
    selectedPaces.set(provider, { ...selectedPaces.get(provider), [period]: pace })
}
