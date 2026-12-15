import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { setLocale } from '../i18n/index.js'
import {
    computeUsageData, formatPace, formatQuotaDuration, formatQuotaMoment, formatRecentDelta,
    getPaceBand, getPaceSeverity, getQuotaSeverity, getQuotaStatus, getQuotaTime, getUsageRingColor, getUsedPct,
} from './usage.js'

afterEach(() => setLocale('en'))

const MIN = 60_000
const HOUR = 60 * MIN
const at = (...parts) => new Date(2026, 11, ...parts) // Local time, December 2026 (the 15th is a Tuesday)

test('status: used up, not started, runs out, lasts', () => {
    const resetsAt = at(15, 15, 0).toISOString()
    const cutoffAt = at(15, 14, 42).toISOString()
    assert.deepEqual(getQuotaStatus({ utilization: 100, resetsAt, burnRate: 1.2 }, cutoffAt), { state: 'empty' })
    assert.deepEqual(getQuotaStatus({ utilization: 0, resetsAt: null, burnRate: null }), { state: 'not-started' })
    assert.deepEqual(getQuotaStatus({ utilization: 97, resetsAt, burnRate: 1.06 }, cutoffAt), { state: 'runs-out', cutoffAt, gapMs: 18 * MIN })
    assert.deepEqual(getQuotaStatus({ utilization: 41, resetsAt, burnRate: 0.82 }), { state: 'on-pace', band: 'on', sparePct: 18 })
})

test('status: the spare share is never negative, and unknown without a measurable pace', () => {
    const resetsAt = at(15, 15, 0).toISOString()
    assert.equal(getQuotaStatus({ utilization: 50, resetsAt, burnRate: 1.004 }).sparePct, 0)
    assert.equal(getQuotaStatus({ utilization: 0, resetsAt, burnRate: null }).sparePct, 100)
    assert.equal(getQuotaStatus({ utilization: 3, resetsAt, burnRate: null }).sparePct, null)
})

test('pace bands: low below 0.5, on 0.5 to 1.2, high above 1.2', () => {
    assert.deepEqual([null, 0, 0.49, 0.5, 1.2, 1.21].map(getPaceBand), [null, 'low', 'low', 'on', 'on', 'high'])
    assert.equal(getQuotaStatus({ utilization: 5, resetsAt: new Date(Date.now() + 3600e3).toISOString(), burnRate: 0.3 }).band, 'low')
})

test('severity thresholds', () => {
    assert.deepEqual([null, 0.49, 0.5, 1.2, 1.21].map(getPaceSeverity), ['success', 'warning', 'success', 'success', 'danger'])
    assert.equal(getQuotaSeverity({ utilization: 100, burnRate: 1 }), 'danger')
    assert.equal(getQuotaSeverity({ utilization: null }), 'neutral')
    assert.equal(getUsageRingColor({ utilization: 50, burnRate: 1 }), 'var(--wa-color-success)')
    assert.equal(getUsageRingColor({ utilization: 5, burnRate: 0.3 }), 'var(--wa-color-warning)')
    assert.equal(getUsageRingColor({ utilization: 50, burnRate: 1.5 }), 'var(--wa-color-danger)')
})

test('time gone and left follow the clock, add up to the window and stay inside it', () => {
    const resetsAt = at(15, 15, 0).toISOString()
    const { fiveHour, sevenDay } = computeUsageData({
        fetched_at: at(15, 12, 0).toISOString(),
        five_hour_utilization: 50, five_hour_resets_at: resetsAt,
        seven_day_utilization: 0, seven_day_resets_at: null,
    })
    assert.deepEqual(getQuotaTime(fiveHour, at(15, 14, 33, 20).getTime()), { goneMs: 273 * MIN, leftMs: 27 * MIN, gonePct: 91 })
    assert.deepEqual(getQuotaTime(fiveHour, at(15, 16, 0).getTime()), { goneMs: 5 * HOUR, leftMs: 0, gonePct: 100 })
    assert.equal(getQuotaTime(fiveHour, at(15, 9, 0).getTime()).goneMs, 0)
    assert.equal(getQuotaTime(sevenDay, at(15, 12, 0).getTime()), null)
})

test('compact durations: minutes, hours, then days from 48 hours up', () => {
    assert.deepEqual([0, 27 * MIN, 2 * HOUR, 130 * MIN, 47 * HOUR + 59 * MIN, 48 * HOUR, 123 * HOUR].map(ms => formatQuotaDuration(ms)),
        ['0m', '27m', '2h', '2h 10m', '47h 59m', '2d', '5d 3h'])
    assert.equal(formatQuotaDuration(130 * MIN, { wholeDays: true }), '2h 10m')
    assert.equal(formatQuotaDuration(143 * HOUR, { wholeDays: true }), '5d')
})

test('recent window labels', () => {
    assert.equal(formatRecentDelta(62 * MIN, false), '1 h')
    assert.equal(formatRecentDelta(70 * MIN, false), '1 h 10 min')
    assert.equal(formatRecentDelta(31 * MIN, false), '30 min')
    assert.equal(formatRecentDelta(23.8 * HOUR, true), '24 h')
    assert.equal(formatRecentDelta(null, true), null)
})

test('moments: time today, weekday on another day, date a week away', () => {
    const now = at(15, 23, 0).getTime()
    const read = date => formatQuotaMoment(date, now).replace(/\s/g, ' ')
    assert.equal(read(at(15, 15, 0)), '3:00 PM')
    assert.equal(read(at(16, 1, 5)), 'Wed 1:05 AM')
    assert.equal(read(at(21, 15, 0)), 'Mon 3:00 PM')
    assert.match(read(at(22, 1, 0)), /Tue.*Dec.*22.*1:00 AM/)
    assert.equal(read(null), '')
})

test('pace multipliers and used share', () => {
    assert.deepEqual([0, 1.06, 2.59, 12.4].map(formatPace), ['0.0×', '1.1×', '2.6×', '12×'])
    assert.deepEqual([null, 41.4, 99.7, 100, 103].map(utilization => getUsedPct({ utilization })), [0, 41, 99, 100, 103])
    assert.equal(getUsedPct(null), 0)
})

test('paceGaugeState: 1× at the centre, ½× and 2× at the ends, clamped beyond', async () => {
    const { paceGaugeState } = await import('./usage.js')
    assert.deepEqual(paceGaugeState(1), { position: 0.5, pegged: false })
    assert.deepEqual(paceGaugeState(0.5), { position: 0, pegged: true })
    assert.deepEqual(paceGaugeState(2), { position: 1, pegged: true })
    assert.equal(paceGaugeState(10).position, 1)
    assert.deepEqual(paceGaugeState(0), { position: 0, pegged: true })
    assert.ok(Math.abs(paceGaugeState(Math.SQRT2).position - 0.75) < 1e-9)
    assert.ok(Math.abs(paceGaugeState(Math.SQRT1_2).position - 0.25) < 1e-9)
    assert.equal(paceGaugeState(null), null)
})
