import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import {
    effectiveSendMode, interruptAndWait, normalizeSendMode, otherSendMode, sendKeyMode,
} from './sendMode.js'

test('both send modes have distinct action labels and help in every locale', () => {
    for (const locale of ['en', 'de', 'es', 'fr', 'ko', 'pt-BR']) {
        const catalog = JSON.parse(readFileSync(new URL(`../i18n/locales/${locale}.json`, import.meta.url), 'utf8'))
        const queue = catalog['composer.actions.sendQueue']
        const interrupt = catalog['composer.actions.sendInterrupt']
        const queueHint = catalog['composer.actions.sendQueueHint']
        const interruptHint = catalog['composer.actions.sendInterruptHint']
        assert.ok(queue && interrupt && queueHint && interruptHint, locale)
        assert.notEqual(queue, interrupt, locale)
        assert.notEqual(queueHint, interruptHint, locale)
        if (locale === 'en') assert.deepEqual([queue, interrupt], ['Send at next step', 'Interrupt & send'])
    }
})

test('unknown values fall back to queue and the other mode flips', () => {
    assert.equal(normalizeSendMode(undefined), 'queue')
    assert.equal(normalizeSendMode('x'), 'queue')
    assert.equal(normalizeSendMode('interrupt'), 'interrupt')
    assert.equal(otherSendMode('queue'), 'interrupt')
    assert.equal(otherSendMode('interrupt'), 'queue')
})

test('only a working agent and a real message can interrupt', () => {
    assert.equal(effectiveSendMode({ mode: 'interrupt', working: true }), 'interrupt')
    assert.equal(effectiveSendMode({ mode: 'interrupt', working: false }), 'queue')
    assert.equal(effectiveSendMode({ mode: 'interrupt', working: true, settingsOnly: true }), 'queue')
    assert.equal(effectiveSendMode({ mode: 'queue', working: true }), 'queue')
})

test('Ctrl/Cmd+Enter is the other mode when Enter sends, else the chosen mode', () => {
    assert.equal(sendKeyMode({ ctrlOrMeta: false, sendWithEnter: true, mode: 'queue' }), 'queue')
    assert.equal(sendKeyMode({ ctrlOrMeta: true, sendWithEnter: true, mode: 'queue' }), 'interrupt')
    assert.equal(sendKeyMode({ ctrlOrMeta: true, sendWithEnter: true, mode: 'interrupt' }), 'queue')
    assert.equal(sendKeyMode({ ctrlOrMeta: true, sendWithEnter: false, mode: 'queue' }), 'queue')
    assert.equal(sendKeyMode({ ctrlOrMeta: true, sendWithEnter: false, mode: 'interrupt' }), 'interrupt')
})

function harness({ working = true, canSend = true } = {}) {
    const listeners = new Set()
    const timers = []
    const log = []
    const h = {
        working, log, timers,
        deps: {
            interrupt: () => { log.push('interrupt'); return canSend },
            isWorking: () => h.working,
            watch: listener => { listeners.add(listener); return () => listeners.delete(listener) },
            setTimeoutFn: (fn, ms) => { timers.push({ fn, ms }); return timers.length - 1 },
            clearTimeoutFn: () => {},
        },
        change(next) { h.working = next; for (const l of [...listeners]) l() },
        listeners,
    }
    return h
}

test('waits for the turn to end, then reports it', async () => {
    const h = harness()
    const result = interruptAndWait(h.deps)
    assert.deepEqual(h.log, ['interrupt'])
    h.change(false)
    assert.equal(await result, 'interrupted')
    assert.equal(h.listeners.size, 0)
})

test('an agent that is not working needs no interrupt', async () => {
    const h = harness({ working: false })
    assert.equal(await interruptAndWait(h.deps), 'already-idle')
    assert.deepEqual(h.log, [])
})

test('a request that cannot leave fails at once', async () => {
    const h = harness({ canSend: false })
    assert.equal(await interruptAndWait(h.deps), 'not-sent')
    assert.equal(h.listeners.size, 0)
})

test('times out when the turn never ends', async () => {
    const h = harness()
    const result = interruptAndWait({ ...h.deps, timeoutMs: 1234 })
    assert.equal(h.timers[0].ms, 1234)
    h.timers[0].fn()
    assert.equal(await result, 'timeout')
    assert.equal(h.listeners.size, 0)
})

test('unrelated state changes while still working keep waiting', async () => {
    const h = harness()
    const result = interruptAndWait(h.deps)
    h.change(true)
    h.change(false)
    assert.equal(await result, 'interrupted')
})
