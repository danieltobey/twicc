import test from 'node:test'
import assert from 'node:assert/strict'
import { settingsQuotaEstimate, SETTINGS_QUOTA_MAX_AGE_MS } from './settingsQuotaEstimate.js'

const now = Date.parse('2026-12-31T12:00:00Z')
const usage = {
    fetched_at: new Date(now - 60_000).toISOString(),
    five_hour_resets_at: '2026-12-31T14:00:00Z',
    seven_day_resets_at: '2027-01-03T12:00:00Z',
    five_hour_utilization: 20,
    seven_day_utilization: 30,
    period_costs: { five_hour: { spent: 10 }, seven_day: { spent: 60 } },
}
const model = { input_price_usd_per_million: { standard: 4, fast: null } }
const unavailable = { fiveHour: null, sevenDay: null }
const estimate = (patch, tokens = 100_000) => settingsQuotaEstimate({ ...usage, ...patch }, model, tokens, false, now)

test('estimates whole-window points for a full input reread, independently of remaining quota', () => {
    assert.deepEqual(estimate({}), { fiveHour: 0.8, sevenDay: 0.2 })
    assert.equal(estimate({ five_hour_utilization: 99 }, 5_000_000).fiveHour, 198)
    assert.ok(estimate({}, 1).sevenDay > 0)
})

test('rejects missing context, stale or future samples and unknown price variants', () => {
    for (const n of [0, null, -1, NaN, 1.5, '100']) assert.deepEqual(estimate({}, n), unavailable)
    for (const fetched_at of [null, 'bad', new Date(now - SETTINGS_QUOTA_MAX_AGE_MS).toISOString(),
        new Date(now + 120_000).toISOString()]) assert.deepEqual(estimate({ fetched_at }), unavailable)
    assert.deepEqual(settingsQuotaEstimate(usage, model, 100_000, true, now), unavailable)
    assert.deepEqual(settingsQuotaEstimate(usage, null, 100_000, false, now), unavailable)
    assert.deepEqual(settingsQuotaEstimate(null, model, 100_000, false, now), unavailable)
})

test('invalid or reset periods do not suppress the other usable window', () => {
    for (const patch of [
        { five_hour_resets_at: new Date(now).toISOString() },
        { five_hour_resets_at: usage.seven_day_resets_at },
        { five_hour_utilization: 0 }, { five_hour_utilization: 101 },
        { period_costs: { seven_day: usage.period_costs.seven_day } },
    ]) assert.deepEqual(estimate(patch), { fiveHour: null, sevenDay: 0.2 })
    for (const spent of [0, null, Infinity, '60', -1]) {
        assert.deepEqual(estimate({ period_costs: { ...usage.period_costs, seven_day: { spent } } }),
            { fiveHour: 0.8, sevenDay: null })
    }
})

test('full cache reuse uses the separate read price and never assumes a free cache hit', () => {
    const priced = { input_price_usd_per_million: { standard: 4, cached: 0.2, fast: 10 } }
    const cached = (row, fast = false) => settingsQuotaEstimate(usage, row, 100_000, fast, now, 'cached')
    assert.deepEqual(cached(priced), { fiveHour: 0.04, sevenDay: 0.01 })
    assert.deepEqual(cached(priced, true), unavailable)
    assert.deepEqual(cached(model), unavailable)
})
