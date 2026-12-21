import assert from 'node:assert/strict'
import { test } from 'node:test'
import { computed } from 'vue'

let pageNumber = 0
const loadPage = () => import(`./useSelectedPace.js?page=${++pageNumber}`)

function installStorage(t, descriptor) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
    const window = Object.defineProperty({}, 'localStorage', descriptor)
    Object.defineProperty(globalThis, 'window', { configurable: true, value: window })
    t.after(() => {
        if (previous) Object.defineProperty(globalThis, 'window', previous)
        else delete globalThis.window
    })
}

function storageFixture(t, entries = []) {
    const values = new Map(entries)
    const writes = []
    installStorage(t, { value: {
        getItem: key => values.get(key) ?? null,
        setItem(key, value) {
            values.set(key, value)
            writes.push([key, value])
        },
    } })
    return { writes }
}

test('four independent choices persist immediately and restore on a fresh page', async t => {
    const { writes } = storageFixture(t)
    const choices = [
        ['claude_code', 'five-hour', '30m'],
        ['claude_code', 'seven-day', '24h'],
        ['codex', 'five-hour', '2h'],
        ['codex', 'seven-day', '6h'],
    ]
    let page = await loadPage()
    const displayed = computed(() => page.getSelectedPace('claude_code', 'five-hour'))
    assert.equal(displayed.value, 'window')
    for (const choice of choices) page.setSelectedPace(...choice)
    assert.equal(displayed.value, '30m')
    page.setSelectedPace('codex', 'five-hour', '2h')
    assert.deepEqual(writes, choices.map(([provider, period, pace]) => [`twicc-quota-pace:${provider}:${period}`, pace]))

    page = await loadPage()
    for (const [provider, period, pace] of choices) assert.equal(page.getSelectedPace(provider, period), pace)
    page.setSelectedPace('claude_code', 'five-hour', 'window')
    assert.equal((await loadPage()).getSelectedPace('claude_code', 'five-hour'), 'window')
})

test('invalid stored or requested choices fall back without disturbing valid choices', async t => {
    const { writes } = storageFixture(t, [
        ['twicc-quota-pace:claude_code:five-hour', '6h'],
        ['twicc-quota-pace:claude_code:seven-day', '{"pace":"24h"}'],
        ['twicc-quota-pace:codex:five-hour', ' 30m'],
        ['twicc-quota-pace:codex:seven-day', '30m'],
        ['twicc-quota-pace:unknown:seven-day', '24h'],
        ['twicc-quota-pace:codex:constructor', 'window'],
    ])
    const { getSelectedPace, setSelectedPace } = await loadPage()
    assert.equal(getSelectedPace('claude_code', 'five-hour'), 'window')
    assert.equal(getSelectedPace('claude_code', 'seven-day'), 'window')
    assert.equal(getSelectedPace('codex', 'five-hour'), 'window')
    assert.equal(getSelectedPace('unknown', 'seven-day'), 'window')
    setSelectedPace('unknown', 'seven-day', '24h')
    setSelectedPace('codex', 'constructor', 'window')
    setSelectedPace('codex', 'five-hour', '24h')
    setSelectedPace('codex', 'seven-day', null)
    assert.equal(getSelectedPace('codex', 'seven-day'), '30m')
    assert.deepEqual(writes, [])
})

test('blocked storage access keeps the selection in memory for the page', async t => {
    installStorage(t, { get() { throw new Error('Storage blocked') } })
    const { getSelectedPace, setSelectedPace } = await loadPage()
    assert.equal(getSelectedPace('codex', 'five-hour'), 'window')
    setSelectedPace('codex', 'five-hour', '2h')
    assert.equal(getSelectedPace('codex', 'five-hour'), '2h')
    assert.equal((await loadPage()).getSelectedPace('codex', 'five-hour'), 'window')
})

test('a failed write updates the current page and leaves the stored value available next time', async t => {
    installStorage(t, { value: {
        getItem: () => '30m',
        setItem() { throw new Error('Storage full') },
    } })
    const { getSelectedPace, setSelectedPace } = await loadPage()
    assert.equal(getSelectedPace('codex', 'five-hour'), '30m')
    setSelectedPace('codex', 'five-hour', '2h')
    assert.equal(getSelectedPace('codex', 'five-hour'), '2h')
    assert.equal((await loadPage()).getSelectedPace('codex', 'five-hour'), '30m')
})
