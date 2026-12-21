import test from 'node:test'
import assert from 'node:assert/strict'
import { arrivalGradient, createMessageArrivalSampler, MESSAGE_ARRIVAL_DURATION_MS } from './messageArrival.js'

const now = Date.parse('2026-12-16T23:00:00Z')
const stamp = (age = 0) => new Date(now - age).toISOString()

test('the row tint is solid between the two capped edge blends', () => {
    const gradient = arrivalGradient({ top: 0.125, middle: 0.25, bottom: 0.375 })
    assert.ok(gradient.includes('calc(0.2500 * 14%), transparent) min(10%, 16px) calc(100% - min(10%, 16px))'))
})

test('all timed rows use their own age and share their boundary color', () => {
    const sample = createMessageArrivalSampler([
        { kind: 'user_message', timestamp: stamp(90_000) },
        { kind: 'reasoning', timestamp: stamp(60_000) },
        { kind: 'tool_result', timestamp: stamp(30_000) },
        { isSessionEvent: true, timestamp: stamp() },
    ])
    const rows = Array.from({ length: 4 }, (_, index) => sample(index, now))
    assert.deepEqual(rows.map(row => row.middle), [0.25, 0.5, 0.75, 1])
    for (let index = 0; index + 1 < rows.length; index++) {
        assert.equal(rows[index].bottom, rows[index + 1].top)
    }
})

test('untimed elements interpolate between neighbors and carry the nearest color at either end', () => {
    const sample = createMessageArrivalSampler([
        {},
        { timestamp: stamp() },
        { isDaySeparator: true },
        { timestamp: 'invalid' },
        {},
        { timestamp: stamp(60_000) },
        {},
    ])
    const strengths = Array.from({ length: 7 }, (_, index) => sample(index, now).middle)
    assert.deepEqual(strengths, [1, 1, 0.875, 0.75, 0.625, 0.5, 0.5])
    assert.equal(createMessageArrivalSampler([{}, {}])(0, now), null)
})

test('two-minute expiry clears that row’s contribution even while a newer neighbor still tints the edge', () => {
    const sample = createMessageArrivalSampler([{ timestamp: stamp(90_000) }, { timestamp: stamp() }])
    assert.equal(sample(0, now).expiresAt, now + 30_000)
    const edge = sample(0, now + 30_000)
    assert.equal(edge.middle, 0)
    assert.equal(edge.bottom, 0.375)
    assert.equal(edge.bottom, sample(1, now + 30_000).top)
    assert.equal(sample(0, now + MESSAGE_ARRIVAL_DURATION_MS), null)
    assert.equal(sample(1, now + MESSAGE_ARRIVAL_DURATION_MS), null)
})

test('age refresh only reads a cached untimed run’s local rows', () => {
    let reads = 0
    const rows = Array.from({ length: 101 }, (_, index) => ({
        get timestamp() {
            reads++
            return index === 0 || index === 100 ? stamp() : null
        },
    }))
    const sample = createMessageArrivalSampler(rows)
    assert.equal(sample(50, now).middle, 1)
    reads = 0
    assert.equal(sample(52, now + 60_000).middle, 0.5)
    assert.equal(reads, 3)
})
