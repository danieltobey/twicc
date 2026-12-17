import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createPinia, defineStore } from 'pinia'
import { computed, effectScope, nextTick, reactive, ref, watch } from 'vue'
import { deferred, flush } from '../../tests/helpers/scrollerComponentHarness.js'
import { archiveSuccessor } from '../utils/archiveSuccessor.js'
import { sessionRouteLocation } from '../utils/sessionRoute.js'
import { localUiMessage } from '../i18n/uiMessages.js'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const view = read('./ProjectView.vue')
const dataStore = read('../stores/data.js')
const archiveActionStart = dataStore.indexOf('        async setSessionArchived(')
const archiveAction = dataStore.slice(archiveActionStart, dataStore.indexOf('\n        /**', archiveActionStart))
const stop = read('../composables/useStopSessionProcess.js')
const rowMenu = read('../components/session/list/SessionListItem.vue')
const header = read('../components/session/detail/SessionHeader.vue')
const selection = read('../components/session/list/SessionSelectionBar.vue')
const start = view.indexOf('const pendingArchives = new Map()')
const watcher = view.slice(start, view.indexOf('// Redirect away from workspace', start))

function functionSource(source, name) {
    const start = source.indexOf(`function ${name}(`)
    assert.ok(start >= 0, name)
    return source.slice(start, source.indexOf('\n}', start) + 2)
}

function load(bindings, code) {
    return new Function(...Object.keys(bindings), code)(...Object.values(bindings))
}

function mount(t, { active = 'active', workspace = false } = {}) {
    const requests = new Map(), pushed = [], errors = []
    const action = load({
        useSettingsStore: () => ({ isAutoUnpinOnArchive: true }),
        apiFetch: (path, { body }) => {
            const id = path.split('/').at(-2)
            const request = deferred()
            const patch = JSON.parse(body)
            requests.set(id, (ok = true) => request.resolve({ ok, json: () => ok ? patch : { error: 'failure' } }))
            return request.promise
        },
        remoteUiError: () => new Error('failure'),
    }, `return { ${archiveAction} }`)
    const sessions = Object.fromEntries(['before', 'active', 'after', 'last'].map(id => [id, {
        id, project_id: 'actual', archived: false, pinned: id === 'active' ? 'project' : null,
    }]))
    const store = defineStore('archiveFixture', {
        state: () => ({ sessions }),
        actions: { ...action, getSession(id) { return this.sessions[id] }, getProcessState: () => null,
            updateSessionFromServer({ id, ...patch }) { Object.assign(this.sessions[id], patch) } },
    })(createPinia())
    const projectId = ref('filter')
    const activeWorkspaceId = ref(workspace ? 'work' : null)
    const isAllProjectsMode = ref(workspace)
    const sessionId = ref(active)
    const route = reactive({ name: workspace ? 'projects-session' : 'session',
        params: { projectId: projectId.value, sessionId: active }, query: workspace ? { workspace: 'work' } : {} })
    const router = { currentRoute: ref({}), push: location => pushed.push(location) }
    const rendered = Object.values(store.sessions)
    const visible = ref(rendered)
    const sessionListRef = ref({ getRenderedSessions: () => rendered, getVisibleSessions: () => visible.value })
    const sessionsSearchQuery = ref('')
    const scope = effectScope()
    scope.run(() => load({ store, sessionId, computed, watch, router, route, sessionListRef, sessionsSearchQuery,
        projectId, activeWorkspaceId, isAllProjectsMode, archiveSuccessor, sessionRouteLocation, nextTick },
    `${functionSource(view, 'sessionsRootLocation')}\n${watcher}`))
    t.after(() => scope.stop())
    const unconfirmed = load({
        useDataStore: () => store, toast: { error: message => errors.push(message) }, localUiMessage, isStoppable: () => false,
    }, `${functionSource(stop, 'requestSessionArchive')}\n${functionSource(stop, 'stopSessionProcessUnconfirmed')}\nreturn stopSessionProcessUnconfirmed`)
    return { store, requests, pushed, errors, visible, sessionId, router, unconfirmed }
}

for (const entry of ['row button', 'row menu', 'header', 'selection bar']) {
    test(`archiving the open chat from the ${entry} selects the next visible chat after success`, async t => {
        const f = mount(t)
        const session = f.store.sessions.active
        if (entry === 'row button') {
            load({ props: { session }, showArchiveButton: ref(true), stopSessionProcess: f.unconfirmed },
                `${functionSource(rowMenu, 'archiveSession')}\n${functionSource(rowMenu, 'handleArchiveButtonClick')}\nhandleArchiveButtonClick({ preventDefault() {}, stopPropagation() {} })`)
        } else if (entry === 'row menu') {
            load({ props: { session }, stopSessionProcess: f.unconfirmed },
                `${functionSource(rowMenu, 'archiveSession')}\n${functionSource(rowMenu, 'handleMenuSelect')}\nhandleMenuSelect({ detail: { item: { value: 'archive' } } })`)
        } else if (entry === 'header') {
            load({ props: { sessionId: session.id }, session: ref(session), stopSessionProcess: f.unconfirmed },
                `${functionSource(header, 'handleArchive')}\nhandleArchive()`)
        } else {
            load({ archiveTargets: ref([session, f.store.sessions.after]), batchProcessStats: () => ({ processCount: 0 }),
                stopSessionProcessUnconfirmed: f.unconfirmed }, `${functionSource(selection, 'requestArchive')}\nrequestArchive()`)
        }
        assert.equal(session.archived, true)
        assert.equal(session.pinned, null)
        assert.deepEqual(f.pushed, [])
        f.requests.get('active')()
        await flush()
        assert.deepEqual(f.pushed, [{ name: 'session', params: { projectId: 'filter',
            sessionId: entry === 'selection bar' ? 'last' : 'after' } }])
        f.requests.get('after')?.()
        await flush()
    })
}

test('failed archive restores the active chat and its pin, and reports the error', async t => {
    const f = mount(t)
    f.unconfirmed('active', { archive: true })
    f.requests.get('active')(false)
    await flush()
    assert.equal(f.store.sessions.active.archived, false)
    assert.equal(f.store.sessions.active.pinned, 'project')
    assert.equal(f.pushed.length, 0)
    assert.deepEqual(f.errors, [localUiMessage('session.data.errors.updateSession')])
})

test('bulk broadcasts skip newly archived and currently invisible rows and keep the workspace', async t => {
    const f = mount(t, { workspace: true })
    f.visible.value = [f.store.sessions.before, f.store.sessions.active, f.store.sessions.last]
    f.store.sessions.active.archived = true
    f.store.sessions.last.archived = true
    await flush()
    assert.deepEqual(f.pushed, [{ name: 'projects-session', params: { projectId: 'actual', sessionId: 'before' }, query: { workspace: 'work' } }])
})

test('no visible successor returns to the workspace root', async t => {
    const f = mount(t, { workspace: true })
    f.visible.value = [f.store.sessions.active]
    f.store.sessions.active.archived = true
    await flush()
    assert.deepEqual(f.pushed, [{ name: 'projects-all', query: { workspace: 'work' } }])
})

test('an open chat absent from the sidebar falls back to the first visible conversation', () => {
    const first = { id: 'before', archived: false }
    const last = { id: 'after', archived: false }
    assert.equal(archiveSuccessor('active', [first, last], [first, last]), first)
})

test('switching chats during a pending archive takes precedence', async t => {
    const f = mount(t)
    f.unconfirmed('active', { archive: true })
    f.sessionId.value = 'before'
    f.router.currentRoute.value = {}
    f.requests.get('active')()
    await flush()
    assert.deepEqual(f.pushed, [])
})
