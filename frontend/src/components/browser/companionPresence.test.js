import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { companionMessage, hostMessage, isCompanionMessage } from '../../browser-companion/protocol.js'

const source = readFileSync(new URL('./BrowserPane.vue', import.meta.url), 'utf8')
const channel = source.slice(source.indexOf('const companionStatus ='), source.indexOf('// ── Full-window'))
const frameLoad = source.slice(source.indexOf('function onFrameLoad('), source.indexOf('// ── Advisory probe'))

function mount(t) {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const origin = 'https://example.test'
    const calls = [], probed = []
    const ref = value => ({ value })
    const frame = { contentWindow: { postMessage: (...args) => calls.push(args) } }
    const frameEl = ref(frame)
    const currentUrl = ref(`${origin}/instrumented`)
    const bindings = {
        frameEl, ref, hostMessage, isCompanionMessage, currentUrl, inputUrl: ref(''), addressFocused: ref(false),
        urlHistory: ref([`${origin}/stale`, currentUrl.value]), historyIndex: ref(1), loading: ref(true),
        resetSelectArea() {}, rejectPendingCapture() {}, persistUrlDebounced() {}, reconcileNav() {},
        pageErrors: ref([]), pageErrorTotal: ref(0), probeResult: ref(null), t: key => key,
        probeCurrentUrl: () => probed.push(currentUrl.value),
    }
    const api = new Function(...Object.keys(bindings), `${channel}\n${frameLoad}
        return { companionStatus, onWindowMessage, onFrameLoad, clearHelloGraceTimer }`)(...Object.values(bindings))
    t.after(api.clearHelloGraceTimer)
    return {
        ...api, calls, probed, frameEl, currentUrl, urlHistory: bindings.urlHistory, origin, frame,
        clock: t.mock.timers,
        message: (type, fields, overrides) => api.onWindowMessage({
            source: frame.contentWindow, origin, data: companionMessage(type, fields), ...overrides,
        }),
        load: (target = frame) => api.onFrameLoad({ target }),
    }
}

test('a load checks the current document and falls back even when the departing bye is lost', t => {
    const f = mount(t)
    f.message('hello', { documentId: 'old' })
    assert.equal(f.companionStatus.value, 'present')
    f.currentUrl.value = `${f.origin}/plain`
    f.message('bye', { documentId: 'old' }, { source: null })
    f.load()
    assert.equal(f.companionStatus.value, 'waiting')
    assert.deepEqual(f.calls, [[hostMessage('ack'), f.origin], [hostMessage('ack', { loadCheck: 1 }), f.origin]])
    assert.deepEqual(f.urlHistory.value, [f.currentUrl.value])

    f.message('state', { url: `${f.origin}/instrumented` })
    f.clock.tick(2999)
    assert.equal(f.companionStatus.value, 'waiting')
    f.clock.tick(1)
    assert.equal(f.companionStatus.value, 'absent')
    assert.deepEqual(f.probed, [f.currentUrl.value])
    f.message('state', { loadCheck: 1, url: `${f.origin}/instrumented` })
    assert.equal(f.companionStatus.value, 'absent')
    assert.equal(f.currentUrl.value, `${f.origin}/plain`)
})

test('a new hello or the current load response reconnects and ignores stale checks, byes and iframe events', t => {
    const f = mount(t)
    f.message('hello', { documentId: 'old' })
    f.load()
    f.load()
    f.message('state', { loadCheck: 1, url: `${f.origin}/old` })
    assert.equal(f.companionStatus.value, 'waiting')
    f.message('state', { loadCheck: 2, url: `${f.origin}/current` })
    assert.equal(f.companionStatus.value, 'present')

    f.load()
    f.message('hello', { documentId: 'new' })
    f.message('bye', { documentId: 'old' })
    f.message('state', { loadCheck: 3, url: `${f.origin}/old` })
    f.load({ contentWindow: {} })
    f.clock.tick(3000)
    assert.equal(f.companionStatus.value, 'present')
    assert.equal(f.currentUrl.value, `${f.origin}/current`)
    assert.deepEqual(f.probed, [])
})

test('an older companion responds with its ordinary state message', t => {
    const f = mount(t)
    f.message('hello')
    f.load()
    f.message('state', { url: `${f.origin}/legacy` })
    f.clock.tick(3000)
    assert.equal(f.companionStatus.value, 'present')
    assert.equal(f.currentUrl.value, `${f.origin}/legacy`)
    assert.deepEqual(f.probed, [])
})
