import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { setLocale } from '../i18n/index.js'
import {
    computeUsageData, formatPace, formatQuotaDuration, formatQuotaMoment, formatRecentDelta,
    getPaceBand, getPaceSeverity, getQuotaSeverity, getQuotaStatus, getQuotaTime, getRecentPaceOptions, getUsageRingColor, getUsedPct,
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

test('measured pace intervals round to the nearest minute', () => {
    assert.equal(formatRecentDelta(22_000), '22 sec')
    assert.equal(formatRecentDelta(62 * MIN), '1 h 2 min')
    assert.equal(formatRecentDelta(70 * MIN), '1 h 10 min')
    assert.equal(formatRecentDelta(31 * MIN), '31 min')
    assert.equal(formatRecentDelta(23.8 * HOUR), '23 h 48 min')
    assert.equal(formatRecentDelta(null), null)
})

const capturedAt = Date.UTC(2026, 11, 16, 20)
const isoOffset = offset => new Date(capturedAt + offset).toISOString()
const weeklyRef = (offset, utilization) => ({
    fetched_at: isoOffset(offset), seven_day_utilization: utilization,
})

test('weekly lookbacks average observed utilization over their named durations', () => {
    const { fiveHour, sevenDay } = computeUsageData({
        fetched_at: isoOffset(0),
        five_hour_utilization: 50, five_hour_resets_at: isoOffset(3 * HOUR),
        seven_day_utilization: 20, seven_day_resets_at: isoOffset(4 * 24 * HOUR),
        references: {
            one_day: weeklyRef(-24 * HOUR, 15),
            six_hours: weeklyRef(-6 * HOUR, 18),
            seven_day_two_hours: weeklyRef(-70 * MIN, 19),
            seven_day_thirty_min: weeklyRef(-30 * MIN, 19),
            thirty_min: { fetched_at: isoOffset(-30 * MIN), five_hour_utilization: 35 },
        },
    })
    const weekly = getRecentPaceOptions(sevenDay)
    assert.deepEqual(weekly.map(({ key, label, measured }) => [key, label, measured]), [
        ['24h', 'Last 24 h', 'Measured over 24 h'],
        ['6h', 'Last 6 h', 'Measured over 6 h'],
        ['2h', 'Last 2 h', 'Measured over 1 h 10 min'],
        ['30m', 'Last 30 min', 'Measured over 30 min'],
    ])
    assert.deepEqual(weekly.map(({ rate }) => formatPace(rate)), ['0.4×', '0.6×', '0.8×', '3.4×'])
    assert.deepEqual(getRecentPaceOptions(fiveHour).map(({ key, rate }) => [key, rate]), [['30m', 1.5]])
})

test('partial weekly readings preserve measured hints and use the full bucket duration', () => {
    const { sevenDay } = computeUsageData({
        fetched_at: isoOffset(0),
        seven_day_utilization: 32,
        seven_day_resets_at: isoOffset((168 - 67.2) * HOUR),
        references: {
            one_day: weeklyRef(-1190 * MIN, 23),
            six_hours: weeklyRef(-190 * MIN, 22.75),
            seven_day_two_hours: weeklyRef(-118 * MIN, 27),
            seven_day_thirty_min: weeklyRef(-27 * MIN, 28),
        },
    })
    assert.deepEqual(getRecentPaceOptions(sevenDay).map(({ label, measured, rate }) => [label, measured, formatPace(rate)]), [
        ['Last 24 h', 'Measured over 19 h 50 min', '0.6×'],
        ['Last 6 h', 'Measured over 3 h 10 min', '2.6×'],
        ['Last 2 h', 'Measured over 1 h 58 min', '4.2×'],
        ['Last 30 min', 'Measured over 27 min', '13×'],
    ])
    assert.equal(formatPace(sevenDay.burnRate), '0.8×')
})

test('partial weekly rates count observed consumption across a reset and keep zero rates selectable', () => {
    const { sevenDay } = computeUsageData({
        fetched_at: isoOffset(0),
        seven_day_resets_at: isoOffset(7 * 24 * HOUR - 10 * MIN),
        seven_day_utilization: 1,
        references: {
            cross_sd_two_hours: { prev_ref: weeklyRef(-95 * MIN, 90), prev_end: weeklyRef(-11 * MIN, 92) },
            seven_day_thirty_min: weeklyRef(-4 * MIN, 1),
        },
    })
    assert.deepEqual(getRecentPaceOptions(sevenDay).map(({ key, measured, rate }) => [key, measured, formatPace(rate)]),
        [['2h', 'Measured over 1 h 35 min', '2.5×'], ['30m', 'Measured over 4 min', '0.0×']])
})

test('sparse weekly readings omit missing or invalid data and keep equal spans selectable', () => {
    const partial = weeklyRef(-20 * MIN, 19)
    const { sevenDay } = computeUsageData({
        fetched_at: isoOffset(0),
        seven_day_resets_at: isoOffset(4 * 24 * HOUR),
        seven_day_utilization: 20,
        references: {
            one_day: weeklyRef(-24 * HOUR, null),
            six_hours: weeklyRef(-6 * HOUR, 21),
            seven_day_two_hours: partial,
            seven_day_thirty_min: partial,
        },
    })
    assert.deepEqual(getRecentPaceOptions(sevenDay), [
        { key: '2h', label: 'Last 2 h', measured: 'Measured over 20 min', rate: 0.84 },
        { key: '30m', label: 'Last 30 min', measured: 'Measured over 20 min', rate: 3.36 },
    ])
})

test('five-hour lookbacks can share the same measured interval at different rates', () => {
    const partial = { fetched_at: isoOffset(-21 * MIN), five_hour_utilization: 43 }
    const { fiveHour } = computeUsageData({
        fetched_at: isoOffset(0),
        five_hour_resets_at: isoOffset(2 * HOUR),
        five_hour_utilization: 50,
        references: { two_hours: partial, thirty_min: partial },
    })
    assert.deepEqual(getRecentPaceOptions(fiveHour).map(({ key, label, measured, rate }) => [key, label, measured, formatPace(rate)]), [
        ['2h', 'Last 2 h', 'Measured over 21 min', '0.2×'],
        ['30m', 'Last 30 min', 'Measured over 21 min', '0.7×'],
    ])
})

test('five-hour cross-reset pace uses the named duration and requires previous readings', () => {
    const { fiveHour } = computeUsageData({
        fetched_at: isoOffset(0),
        five_hour_resets_at: isoOffset(5 * HOUR - 10 * MIN),
        five_hour_utilization: 2,
        references: {
            cross_fh_two_hours: {
                prev_ref: { fetched_at: isoOffset(-100 * MIN), five_hour_utilization: 45 },
                prev_end: { fetched_at: isoOffset(-11 * MIN), five_hour_utilization: 63 },
            },
            thirty_min: { fetched_at: isoOffset(-4 * MIN), five_hour_utilization: 1 },
        },
    })
    assert.deepEqual(getRecentPaceOptions(fiveHour).map(({ key, rate }) => [key, rate]), [['2h', 0.5]])
})

test('a named duration cannot supply a rate without two readings in time order', () => {
    const { fiveHour } = computeUsageData({
        fetched_at: isoOffset(0),
        five_hour_resets_at: isoOffset(2 * HOUR),
        five_hour_utilization: 50,
        references: {
            two_hours: { fetched_at: isoOffset(0), five_hour_utilization: 43 },
            thirty_min: { fetched_at: isoOffset(MIN), five_hour_utilization: 43 },
        },
    })
    assert.deepEqual(getRecentPaceOptions(fiveHour), [])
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
