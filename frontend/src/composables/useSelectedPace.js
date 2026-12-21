import { ref } from 'vue'
import { isQuotaPaceChoice } from '../utils/usage.js'

/**
 * The device-local pace selection shared by the quota popovers and sidebar
 * gauges. An unavailable reading affects the display without changing this choice.
 */
const selectedPaces = new Map()

function storageKey(provider, period) {
    if (provider !== 'claude_code' && provider !== 'codex') return null
    if (!isQuotaPaceChoice(period, 'window')) return null
    return `twicc-quota-pace:${provider}:${period}`
}

function selectionFor(key, period) {
    if (!selectedPaces.has(key)) {
        let value = 'window'
        try {
            const stored = globalThis.window?.localStorage?.getItem(key)
            if (isQuotaPaceChoice(period, stored)) value = stored
        } catch {
            // Storage is unavailable in this browsing context.
        }
        selectedPaces.set(key, ref(value))
    }
    return selectedPaces.get(key)
}

export function getSelectedPace(provider, period) {
    const key = storageKey(provider, period)
    return key ? selectionFor(key, period).value : 'window'
}

export function setSelectedPace(provider, period, pace) {
    const key = storageKey(provider, period)
    if (!key || !isQuotaPaceChoice(period, pace)) return
    const selected = selectionFor(key, period)
    if (selected.value === pace) return
    selected.value = pace
    try {
        globalThis.window?.localStorage?.setItem(key, pace)
    } catch {
        // A blocked write still keeps the choice for this page.
    }
}
