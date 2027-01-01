export const SETTINGS_QUOTA_MAX_AGE_MS = 15 * 60_000

const HOUR = 3_600_000
const positive = value => Number.isFinite(value) && value > 0
const timestamp = value => typeof value === 'string' ? Date.parse(value) : NaN

// Percentage points of the whole allowance. Local API-equivalent spend is
// a proxy for the provider's quota units and may miss activity elsewhere.
export function settingsQuotaEstimate(rawUsage, modelRow, contextTokens, fastMode = false, nowMs = Date.now(), scenario = 'standard') {
    const prices = modelRow?.input_price_usd_per_million
    // A standard-speed cache read cannot stand in for a Fast-mode cache read.
    const price = scenario === 'cached' ? (fastMode ? null : prices?.cached)
        : (fastMode ? prices?.fast : prices?.standard)
    const fetched = timestamp(rawUsage?.fetched_at)
    if (!positive(price) || !Number.isSafeInteger(contextTokens) || contextTokens <= 0 ||
        !Number.isFinite(fetched) || !Number.isFinite(nowMs) ||
        fetched > nowMs + 60_000 || nowMs - fetched >= SETTINGS_QUOTA_MAX_AGE_MS) {
        return { fiveHour: null, sevenDay: null }
    }

    const rereadCost = contextTokens * price / 1_000_000
    function share(period, duration) {
        const reset = timestamp(rawUsage[period + '_resets_at'])
        const used = rawUsage[period + '_utilization']
        const spent = rawUsage.period_costs?.[period]?.spent
        if (!(reset > nowMs && reset > fetched && reset - fetched <= duration) ||
            !positive(used) || used > 100 || !positive(spent)) return null
        const points = rereadCost * used / spent
        return positive(points) ? points : null
    }

    return { fiveHour: share('five_hour', 5 * HOUR), sevenDay: share('seven_day', 168 * HOUR) }
}
