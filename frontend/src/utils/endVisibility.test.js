// Run with: node --test src/utils/endVisibility.test.js (from the frontend dir)
import test from 'node:test'
import assert from 'node:assert/strict'
import { contentEndVisible, isEndVisible, registerEndProbe } from './endVisibility.js'

test('contentEndVisible: at the bottom, within tolerance, and above', () => {
    assert.equal(contentEndVisible({ scrollTop: 500, scrollHeight: 1000, clientHeight: 500 }), true)
    assert.equal(contentEndVisible({ scrollTop: 496, scrollHeight: 1000, clientHeight: 500 }), true)
    assert.equal(contentEndVisible({ scrollTop: 400, scrollHeight: 1000, clientHeight: 500 }), false)
})

test('contentEndVisible ignores the empty tail after the content', () => {
    assert.equal(contentEndVisible({ scrollTop: 300, scrollHeight: 1000, clientHeight: 500 }, 200), true)
    assert.equal(contentEndVisible({ scrollTop: 300, scrollHeight: 1000, clientHeight: 500 }, 0), false)
})

test('isEndVisible: no probe or an unmeasurable chat counts as visible; a probe decides', () => {
    assert.equal(isEndVisible('none'), true)
    const off = registerEndProbe('s', () => null)
    assert.equal(isEndVisible('s'), true)
    off()
    const unregister = registerEndProbe('s', () => false)
    assert.equal(isEndVisible('s'), false)
    registerEndProbe('s', () => true)
    unregister() // an older probe's unregister leaves the newer one
    assert.equal(isEndVisible('s'), true)
})
