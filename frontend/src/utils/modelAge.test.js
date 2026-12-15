import test from 'node:test'
import assert from 'node:assert/strict'
import { modelAge } from './modelAge.js'

const age = (release, today) => {
    const result = modelAge(release, today)
    return result && `${result.count} ${result.unit}`
}

test('counts days under 14 days, then weeks', () => {
    assert.equal(age('2026-12-01', '2026-12-01'), '0 day')
    assert.equal(age('2026-12-01', '2026-12-02'), '1 day')
    assert.equal(age('2026-12-01', '2026-12-14'), '13 day')
    assert.equal(age('2026-12-01', '2026-12-15'), '2 week')
    assert.equal(age('2026-09-22', '2026-12-15'), '12 week')
})

test('counts weeks under 26 weeks, then whole months', () => {
    assert.equal(age('2026-01-01', '2026-07-01'), '25 week', '181 days')
    assert.equal(age('2026-01-01', '2026-07-02'), '6 month', '182 days')
    assert.equal(age('2026-07-01', '2026-12-30'), '5 month', '182 days, a day short of 6 months')
    assert.equal(age('2025-11-24', '2026-12-23'), '12 month')
    assert.equal(age('2025-11-24', '2026-12-24'), '13 month')
})

test('a model without a date has no age, a date still ahead is 0 days', () => {
    assert.equal(modelAge(null, '2026-12-15'), null)
    assert.equal(modelAge(undefined, '2026-12-15'), null)
    assert.equal(age('2026-12-16', '2026-12-15'), '0 day')
})
