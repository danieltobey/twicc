import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createPinia, defineStore } from 'pinia'
import { compileComponent, deferred, descendants, flush, makeRenderer } from '../../../tests/helpers/scrollerComponentHarness.js'

const storeCode = readFileSync(new URL('../../stores/providerUpdates.js', import.meta.url), 'utf8')
    .replace(/^import .+\n/gm, '')
    .replace('export const useProviderUpdatesStore =', 'return')

const snapshot = (claude = {}, codex = {}) => ({ providers: {
    claude_code: { current_version: '0.2.201', latest_version: null, status: 'idle', error: null, ...claude },
    codex: { current_version: '0.159.0', latest_version: null, status: 'idle', error: null, ...codex },
} })

function fixture(apiFetch) {
    const pinia = createPinia()
    const useProviderUpdatesStore = new Function('defineStore', 'apiFetch', storeCode)(defineStore, apiFetch)
    const store = useProviderUpdatesStore(pinia)
    const { renderer, root } = makeRenderer()
    const events = {}
    const component = compileComponent(new URL('./ProviderRuntimeUpdates.vue', import.meta.url), {
        '@vueuse/core': { useEventListener: (name, listener) => { events[name] = listener } },
        '../../providers': {
            getRegisteredProviders: () => ['claude_code', 'codex'],
            getProviderLabel: (id) => id === 'claude_code' ? 'Claude Code' : 'Codex',
        },
        '../../stores/providerUpdates.js': { useProviderUpdatesStore },
        '../ui/ProviderIcon.vue': { render: () => null },
    })
    const app = renderer.createApp(component).use(pinia)
    app.mount(root)
    return {
        store, events, app,
        button: (label) => descendants(root, node => node.type === 'wa-button' && node.props['aria-label'] === label)[0],
        status(provider) {
            const row = descendants(root, node => node.props['data-provider'] === provider)[0]
            return descendants(row, node => node.props.role === 'status')[0].text
        },
    }
}

test('a pushed provider snapshot wins over a stale GET and the pane refreshes on reconnect', async () => {
    const initial = deferred()
    const calls = []
    const { store, status, events, app } = fixture((url, options) => {
        calls.push([url, options])
        if (calls.length === 1) return initial.promise
        return Promise.resolve(Response.json({
            ...snapshot({ current_version: '0.2.202', latest_version: '0.2.202' }), runtime: { state: 'success' },
        }))
    })

    store.applySnapshot({
        ...snapshot({ status: 'ready', latest_version: '0.2.202' }), runtime: { state: 'manual_restart' },
    })
    initial.resolve(Response.json(snapshot()))
    await flush()
    assert.equal(store.providers.claude_code.current_version, '0.2.201')
    assert.match(status('claude_code'), /Restart TwiCC when your work is idle/)

    await events['twicc:ws-reconnected']()
    await flush()
    assert.equal(store.providers.claude_code.current_version, '0.2.202')
    assert.equal(status('claude_code'), 'Up to date')
    assert.deepEqual(calls, [
        ['/api/provider-updates/', { cache: 'no-store' }],
        ['/api/provider-updates/', { cache: 'no-store' }],
    ])
    app.unmount()
})

test('checking and updating target one provider, and a rejected update remains retryable', async () => {
    let current = snapshot()
    const checking = deferred()
    const posts = []
    const { button, status, store, app } = fixture(async (url, options) => {
        if (!options.method) return Response.json(current)
        posts.push([url, options.method])
        if (url.endsWith('/check/')) return checking.promise
        current = snapshot({ status: 'failed', error: 'download_failed', latest_version: '0.2.202' })
        return Response.json({ error: 'download_failed' }, { status: 400 })
    })
    await flush()

    const checkLabel = 'Check for Claude Code updates'
    const updateLabel = 'Update Claude Code'
    assert.equal(button(updateLabel), undefined)
    const check = button(checkLabel).props.onClick()
    await flush()
    assert.equal(button(checkLabel).props.disabled, true)
    assert.equal(button('Check for Codex updates').props.disabled, true)
    await button(checkLabel).props.onClick()
    assert.equal(status('claude_code'), 'Checking for updates…')

    current = snapshot({ status: 'available', latest_version: '0.2.202' })
    checking.resolve(Response.json(current, { status: 202 }))
    await check
    await flush()
    assert.equal(status('claude_code'), 'Update available')
    await button(updateLabel).props.onClick()
    await flush()
    assert.equal(button(updateLabel), undefined)
    assert.equal(button(checkLabel).props.disabled, false)
    assert.equal(status('claude_code'), 'Could not download or verify the update.')
    assert.equal(store.providers.claude_code.current_version, '0.2.201')
    assert.deepEqual(posts, [
        ['/api/provider-updates/claude_code/check/', 'POST'],
        ['/api/provider-updates/claude_code/update/', 'POST'],
    ])
    app.unmount()
})

test('a reconnect replaces an unfinished status read and reports activation failure with the old version', async () => {
    const initial = deferred()
    let reads = 0
    const { store, events, app } = fixture(async () => {
        if (++reads === 1) return initial.promise
        return Response.json({ ...snapshot(), runtime: { state: 'failed', error: 'activation_failed' } })
    })

    await events['twicc:ws-reconnected']()
    assert.equal(store.loading, false)
    assert.equal(store.runtimeError, 'activation_failed')
    assert.equal(store.providers.claude_code.current_version, '0.2.201')

    initial.resolve(Response.json({ ...snapshot({ status: 'ready' }), runtime: { state: 'restarting' } }))
    await flush()
    assert.equal(store.runtimeState, 'failed')
    assert.equal(store.busy, false)
    assert.equal(reads, 2)
    app.unmount()
})

test('a lost POST response leaves confirmed restart progress visible', async () => {
    const update = deferred()
    const version = '0.2.202'
    const { store, button, status, app } = fixture(async (_url, options) => {
        if (options.method) return update.promise
        return Response.json(snapshot({ status: 'available', latest_version: version }))
    })
    await flush()
    const action = button('Update Claude Code').props.onClick()

    store.applySnapshot({ ...snapshot({ status: 'ready', latest_version: version }), runtime: { state: 'restarting' } })
    update.reject(new TypeError('Connection closed'))
    await action
    await flush()
    assert.equal(status('claude_code'), 'TwiCC is restarting…')
    assert.equal(store.requestErrors.claude_code, undefined)
    app.unmount()
})

test('a same-provider 409 follows authoritative progress even when its reconciliation GET is stale', async () => {
    const update = deferred()
    const recovery = deferred()
    const latest_version = '0.2.202'
    const staging = snapshot({ status: 'staging', latest_version })
    let reads = 0
    const { store, button, status, app } = fixture(async (_url, options) => {
        if (options.method) return update.promise
        if (++reads === 1) return Response.json(snapshot({ status: 'available', latest_version }))
        return recovery.promise
    })
    await flush()
    const action = button('Update Claude Code').props.onClick()

    store.applySnapshot(staging)
    update.resolve(Response.json({ error: 'busy' }, { status: 409 }))
    await flush()
    store.applySnapshot({
        ...snapshot({ status: 'ready', latest_version }), runtime: { state: 'manual_restart' },
    })
    recovery.resolve(Response.json(staging))
    await action
    await flush()

    assert.equal(reads, 2)
    assert.equal(store.requestErrors.claude_code, undefined)
    assert.equal(store.runtimeState, 'manual_restart')
    assert.match(status('claude_code'), /Restart TwiCC when your work is idle/)
    app.unmount()
})

test('a different-provider conflict stays visible until the server is idle and Check required remains actionable', async () => {
    const update = deferred()
    let current = snapshot({ status: 'available', latest_version: '0.2.202' })
    let posts = 0
    const { store, button, status, app } = fixture(async (_url, options) => {
        if (!options.method) return Response.json(current)
        if (++posts === 1) return update.promise
        return Response.json({ error: 'check_required' }, { status: 409 })
    })
    await flush()
    const action = button('Update Claude Code').props.onClick()

    current = snapshot({ status: 'available', latest_version: '0.2.202' }, { status: 'checking' })
    store.applySnapshot(current)
    update.resolve(Response.json({ error: 'busy' }, { status: 409 }))
    await action
    await flush()
    assert.equal(status('claude_code'), 'An update operation is already in progress.')

    current = snapshot({ status: 'available', latest_version: '0.2.202' })
    store.applySnapshot(current)
    await flush()
    assert.equal(status('claude_code'), 'Update available')
    const rejected = button('Update Claude Code').props.onClick()
    current = snapshot()
    await rejected
    await flush()
    assert.equal(status('claude_code'), 'Check for updates again before updating.')
    app.unmount()
})
