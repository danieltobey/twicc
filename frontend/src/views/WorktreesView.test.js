import assert from 'node:assert/strict'
import { test } from 'node:test'
import { h, reactive } from 'vue'
import { compileComponent, deferred, descendants, flush, makeRenderer } from '../../tests/helpers/scrollerComponentHarness.js'
import * as worktreeManagement from '../utils/worktreeManagement.js'
import { formatSize } from '../utils/formatSize.js'
import { sessionRouteLocation } from '../utils/sessionRoute.js'

const projects = {
    main: { id: 'main', name: 'Main', git_root: '/repos/main' },
    linked: { id: 'linked', worktree_of: 'main', git_root: '/repos/worktrees/link' },
    archived: { id: 'archived', name: 'Archived', git_root: '/repos/archived', archived: true },
    unrelated: { id: 'unrelated', git_root: null },
}
const clean = {
    path: '/repos/worktrees/feature with spaces',
    branch: 'feature',
    commit: '0123456789abcdef',
    identity: 'receipt-original',
    removable: true,
    project_id: 'linked',
    blockers: [],
}

const inventory = (worktrees, project_id = 'main') => ({
    project_id,
    repository_path: '/repos/main',
    main_path: '/repos/main',
    review_project_id: 'main',
    common_dir: '/repos/main/.git',
    worktrees,
})

function mountPage(t, projectId, { trust = () => ({ state: true }), fullStorage = false } = {}) {
    const requests = []
    const storageRequests = []
    const drafts = new Map([['previous', 'previous draft']])
    const navigations = []
    const route = reactive({ name: 'worktrees', params: {}, query: projectId ? { project: projectId } : {} })
    function navigate(location) {
        navigations.push(location)
        Object.assign(route, { query: {}, ...location })
    }
    const stub = { render: () => null }
    const link = { render() { return h('a', { to: this.$attrs.to }, this.$slots.default?.()) } }
    const Worktrees = compileComponent(new URL('./WorktreesView.vue', import.meta.url), {
        'vue-router': { RouterLink: link, useRoute: () => route, useRouter: () => ({ push: navigate, replace: navigate }) },
        '../composables/useCommandRegistry': { useCommandRegistry: () => ({}) },
        '../composables/useNewSessionCreation': { useNewSessionCreation: () => () => {} },
        '../composables/usePeerSystemConfigured': { usePeerSystemConfigured: () => false },
        '../composables/useTrustGate': { ensureProjectTrust: trust },
        '../stores/data': { useDataStore: () => ({
            projects,
            projectsLoaded: true,
            getProjectDisplayName: id => projects[id].name ?? id,
            addProject() {},
            createDraftSession: (id, state) => `draft-in-${id}-${state}`,
            setDraftMessage: (id, text) => drafts.set(id, text),
        }) },
        '../stores/peers': { usePeersStore: () => ({ inboxCount: 0 }) },
        '../utils/api': {
            apiFetch(url, options) {
                const task = deferred()
                if (url === '/api/worktrees/storage/') {
                    storageRequests.push({ ...task, url, options })
                    if (!fullStorage) task.resolve(storageResponse([]))
                } else requests.push({ ...task, url, options })
                return task.promise
            },
        },
        '../utils/formatSize.js': { formatSize },
        '../utils/sessionRoute.js': { sessionRouteLocation },
        '../utils/worktreeManagement.js': worktreeManagement,
        '../components/help/HelpIconButton.vue': stub,
        '../components/sidebar/SidebarRail.vue': stub,
        '../components/project/WorktreeDiagnostics.vue': stub,
    })
    const { renderer, root } = makeRenderer(140, node => {
        node.focus = () => {}
        node.isConnected = true
        if (node.type === 'wa-dialog') {
            let open = false
            Object.defineProperty(node, 'open', { get: () => open, set(value) {
                if (open && !value) queueMicrotask(() => node.props.onWaAfterHide?.({ target: node, currentTarget: node }))
                open = value
            } })
        }
    })
    const app = renderer.createApp(Worktrees)
    app.mount(root)
    t.after(() => app.unmount())
    const find = className => descendants(root, node => node.props.class === className)
    const click = (className, index = 0) => {
        const button = find(className)[index]
        return button.props.onClick({ currentTarget: button })
    }
    const check = (className, index = 0, checked = true) => find(className)[index].props.onChange({ target: { checked } })
    const choose = id => find('worktrees-repository')[0].props.onChange({ target: { value: id } })
    return { requests, storageRequests, find, click, check, choose, route, drafts, navigations, root }
}

const response = (body, ok = true) => ({ ok, json: async () => body })
const mainResponse = () => response({ project_id: 'main', project: { id: 'main', directory: '/repos/main' } })
const encoder = new TextEncoder()
const storageResponse = records => ({ ok: true, body: new ReadableStream({ start(controller) {
    for (const record of records) controller.enqueue(encoder.encode(JSON.stringify(record) + '\n'))
    controller.close()
} }) })
const nodeFolder = { path: 'frontend/node_modules', bytes: 1024, reason: null, receipt: 'node-receipt' }
const pythonFolder = { path: '.venv', bytes: 2048, reason: null, receipt: 'python-receipt' }
const measurement = (row, folders, options = {}) => ({
    path: row.path, identity: row.identity, bytes: 4096, complete: true, cached: false, folders, ...options,
})

test('repository selection groups linked projects and includes known archived repositories', () => {
    const { repositories, preferredId } = worktreeManagement.worktreeRepositories(projects, 'linked')
    assert.deepEqual(repositories.map(project => project.id), ['main', 'archived'])
    assert.equal(preferredId, 'main')
    assert.equal(worktreeManagement.worktreeRepositories(projects).preferredId, '')
})

test('removal requires a clean named branch and an exact server receipt', () => {
    for (const row of [
        { ...clean, is_main: true },
        { ...clean, locked: true },
        { ...clean, detached: true },
        { ...clean, branch: null },
        { ...clean, identity: null },
        { ...clean, blockers: ['ignored_files'] },
        { ...clean, removable: false },
    ]) {
        assert.equal(worktreeManagement.worktreeRemovalRequest(inventory([row]), row, 'main'), null)
    }
    assert.deepEqual(worktreeManagement.worktreeRemovalRequest(inventory([clean]), clean, 'main'), {
        project_id: 'main', path: clean.path, branch: clean.branch,
        commit: clean.commit, common_dir: '/repos/main/.git', identity: clean.identity,
    })
})

test('changing the repository ignores old responses and keeps an empty inventory distinct from failure', async t => {
    const { requests, find, choose, click, route } = mountPage(t)
    assert.equal(requests.length, 0)
    choose('main')
    assert.equal(route.query.project, 'main')
    choose('archived')
    assert.equal(requests[0].options.signal.aborted, true)
    assert.equal(requests[1].url, '/api/worktrees/?project_id=archived')

    requests[1].resolve(response({}, false))
    await flush()
    assert.equal(find('worktrees-error').length, 1)
    assert.equal(find('worktrees-empty').length, 0)
    requests[0].resolve(response(inventory([clean])))
    await flush()
    assert.equal(find('worktree-row').length, 0)

    click('worktrees-refresh')
    requests[2].resolve(response(inventory([], 'archived')))
    await flush()
    assert.equal(find('worktrees-error').length, 0)
    assert.equal(find('worktrees-empty').length, 1)

    // Browser Back supplies the previous repository through the same route.
    route.query = { project: 'main' }
    assert.equal(requests[3].url, '/api/worktrees/?project_id=main')
})

test('a changed worktree requires a new confirmation using the refreshed receipt', async t => {
    const { requests, find, click } = mountPage(t, 'linked')
    assert.equal(requests[0].url, '/api/worktrees/?project_id=main')
    requests[0].resolve(response(inventory([clean, { ...clean, path: '/other', identity: null }])))
    await flush()
    assert.equal(find('worktree-remove').length, 1)

    await click('worktree-remove')
    assert.equal(requests.length, 1)
    assert.equal(find('worktree-confirmation').length, 1)
    void click('worktree-confirm-remove')
    void click('worktree-confirm-remove')
    assert.equal(requests.length, 2)
    assert.equal(requests[1].url, '/api/worktrees/remove/')
    assert.deepEqual(JSON.parse(requests[1].options.body), {
        project_id: 'main', path: clean.path, branch: clean.branch, commit: clean.commit,
        common_dir: '/repos/main/.git', identity: 'receipt-original',
    })

    requests[1].resolve(response({ code: 'worktree_changed' }, false))
    await flush()
    assert.equal(requests[2].url, requests[0].url)
    requests[2].resolve(response(inventory([{ ...clean, identity: 'receipt-new' }])))
    await flush()
    assert.equal(find('worktrees-result').length, 1)
    assert.equal(find('worktree-confirmation').length, 0)
    assert.equal(requests.length, 3)

    await click('worktree-remove')
    void click('worktree-confirm-remove')
    assert.equal(JSON.parse(requests[3].options.body).identity, 'receipt-new')
    requests[3].resolve(response(null))
    await flush()
    assert.equal(requests[4].url, requests[0].url)
    requests[4].resolve(response(inventory([])))
    await flush()
    assert.equal(find('worktrees-result').length, 1)
    assert.equal(find('worktree-row').length, 0)
})

test('removal reuses the matching repository inventory from either result', async t => {
    const { requests, find, choose, click } = mountPage(t, 'linked')
    requests[0].resolve(response(inventory([clean])))
    await flush()

    await click('worktree-remove')
    void click('worktree-confirm-remove')
    await flush()
    assert.equal(find('worktrees-repository')[0].props.disabled, true)
    requests[1].resolve(response({
        code: 'worktree_changed',
        inventory: inventory([{ ...clean, identity: 'receipt-from-conflict' }]),
    }, false))
    await flush()
    assert.equal(requests.length, 2)
    assert.equal(find('worktrees-result').length, 1)
    assert.equal(find('worktree-confirmation').length, 0)

    await click('worktree-remove')
    void click('worktree-confirm-remove')
    assert.equal(JSON.parse(requests[2].options.body).identity, 'receipt-from-conflict')
    requests[2].resolve(response(inventory([])))
    await flush()
    assert.equal(requests.length, 3)
    assert.equal(find('worktree-row').length, 0)

    choose('archived')
    assert.equal(requests[3].url, '/api/worktrees/?project_id=archived')
    requests[3].resolve(response(inventory([clean], 'main')))
    await flush()
    assert.equal(find('worktrees-error').length, 1)
    assert.equal(find('worktree-row').length, 0)
})

test('filters and sorts with visible activity dates and a case-insensitive path search', () => {
    const { visibleWorktrees, worktreeStatus } = worktreeManagement
    const makeEntry = (branch, path, blockers, activityAt) => {
        const row = { branch, path, blockers, activity_count: 0 }
        return { row, status: worktreeStatus(row, !blockers.length), activityAt }
    }
    const entries = [makeEntry('b2', '/Example/2', [], -Infinity), makeEntry('b10', '/other', ['scheduled_work'], 100),
        makeEntry('b1', '/Example/1', ['ignored_files'], 200)]
    const branches = (filter, search, sort) => visibleWorktrees(entries, filter, search, sort, 'en').map(({ row }) => row.branch)
    assert.deepEqual(branches('all', '', 'status'), ['b2', 'b1', 'b10'])
    assert.deepEqual(branches('all', '', 'branch'), ['b1', 'b2', 'b10'])
    assert.deepEqual(branches('all', '', 'activity'), ['b1', 'b10', 'b2'])
    assert.deepEqual(branches('all', ' eXampLE ', 'branch'), ['b1', 'b2'])
    assert.deepEqual(branches('in-use', '', 'branch'), ['b10'])
})

test('warning counts include secondary blockers once per checkout and follow status', async t => {
    const { requests, find, root, choose } = mountPage(t, 'main')
    const rows = [
        { ...clean, removable: false, blockers: ['tracked_changes', 'ignored_files', 'ignored_files'] },
        { ...clean, path: '/busy', removable: false, blockers: ['active_terminals', 'ignored_files'] },
        { ...clean, path: '/ready' },
    ]
    requests[0].resolve(response(inventory(rows)))
    await flush()
    const warnings = () => find('worktrees-warning-filter')[0]
    const ignoredText = () => {
        const option = warnings().children.find(node => node.props.value === 'ignored_files')
        return option.text.trim()
    }
    const setStatus = status => descendants(root, node => node.props['data-worktree-filter'] === status)[0].props.onClick()
    const setWarning = value => warnings().props.onChange({ target: { value } })
    assert.equal(ignoredText(), 'Contains ignored files (2)')
    setWarning('ignored_files')
    await flush()
    assert.equal(find('worktree-row').length, 2)
    setStatus('review')
    await flush()
    assert.equal(warnings().props['.value'], 'all')
    assert.equal(ignoredText(), 'Contains ignored files (1)')
    setWarning('ignored_files')
    await flush()
    choose('archived')
    requests[1].resolve(response(inventory(rows, 'archived')))
    await flush()
    assert.equal(warnings().props['.value'], 'all')
})

test('bulk selection applies only to currently displayed eligible folders and preserves hidden selections', async t => {
    const { requests, storageRequests, find, click, check } = mountPage(t, 'main', { fullStorage: true })
    const matching = { ...clean, branch: 'scope-match', path: '/match', removable: false, blockers: ['ignored_files'] }
    const pending = { ...matching, branch: 'scope-pending', path: '/pending' }
    const hidden = { ...matching, branch: 'outside-search', path: '/hidden' }
    const blocked = { ...matching, branch: 'scope-blocked', path: '/blocked' }
    requests[0].resolve(response(inventory([matching, pending, hidden, blocked])))
    await flush()
    let controller
    storageRequests[0].resolve({ ok: true, body: new ReadableStream({ start(value) { controller = value } }) })
    const add = record => controller.enqueue(encoder.encode(JSON.stringify(record) + '\n'))
    add(measurement(matching, [nodeFolder, pythonFolder]))
    add(measurement(hidden, [nodeFolder]))
    add(measurement(blocked, [{ ...nodeFolder, receipt: null, reason: 'protected' }]))
    await flush()

    const checkboxIn = branch => find('worktree-select').findIndex(node => node.props['aria-label'].includes(branch))
    const selectSearch = value => find('worktrees-search')[0].props.onInput({ target: { value } })
    check('worktree-select', checkboxIn('outside-search'))
    selectSearch('scope')
    find('worktrees-warning-filter')[0].props.onChange({ target: { value: 'ignored_files' } })
    await flush()
    assert.equal(find('worktree-select').length, 1)
    assert.equal(find('worktrees-deselect-all')[0].props.disabled, true)
    click('worktrees-select-all')
    await flush()
    assert.equal(find('worktree-select')[0].props.checked, true)
    assert.equal(find('worktrees-select-all')[0].props.disabled, true)

    add(measurement(pending, [pythonFolder]))
    controller.close()
    await flush()
    assert.equal(find('worktree-select')[checkboxIn('scope-pending')].props.checked, false)
    click('worktrees-selected-only')
    await flush()
    assert.equal(find('worktree-row').length, 1)
    click('worktrees-deselect-all')
    selectSearch('')
    await flush()
    assert.equal(find('worktree-row').length, 1)
    assert.ok(checkboxIn('outside-search') >= 0)
    assert.equal(find('worktree-select')[0].props.checked, true)
})

test('last message uses its own timestamp, sorts newest first, and puts missing times last', async t => {
    const { requests, find } = mountPage(t, 'main')
    const older = '2026-12-24T08:00:00Z'
    const newer = '2026-12-25T08:00:00Z'
    requests[0].resolve(response(inventory([
        { ...clean, branch: 'a', last_visible_message_at: older, last_visible_chat_activity_at: '2026-12-26T20:00:00Z' },
        { ...clean, branch: 'b', path: '/newer', last_visible_message_at: newer },
        { ...clean, branch: 'c', path: '/missing', last_visible_message_at: null, last_visible_chat_activity_at: '2026-12-26T23:00:00Z' },
    ])))
    await flush()
    find('worktrees-sort')[0].props.onChange({ target: { value: 'message' } })
    await flush()
    assert.deepEqual(find('worktree-last-message').map(cell => cell.children.at(-1).props.datetime ?? cell.children.at(-1).text), [
        newer, older, '—',
    ])
})

test('discussion requires the exact present receipt and allows blocked or detached worktrees', () => {
    const request = row => worktreeManagement.worktreeDiscussionRequest(inventory([row]), row, 'main')
    assert.equal(request({ ...clean, identity: null }), null)
    assert.equal(request({ ...clean, blockers: ['missing'] }), null)
    assert.equal(request({ ...clean, blockers: ['ambiguous_path'] }), null)
    assert.equal(worktreeManagement.worktreeDiscussionRequest({ ...inventory([clean]), review_project_id: null }, clean, 'main'), null)
    assert.deepEqual(request({ ...clean, branch: null, project_id: null, blockers: ['detached', 'unknown_safety'] }), {
        path: clean.path, branch: null, commit: clean.commit, common_dir: '/repos/main/.git',
        identity: clean.identity, project_id: 'main', target_project_id: null, review_project_id: 'main',
    })
})

test('review of an archived checkout opens an unsent main-project draft with encoded data', async t => {
    const trustArgs = []
    const { requests, storageRequests, find, click, drafts, navigations } = mountPage(t, 'main', {
        trust: id => { trustArgs.push(id); return { state: false } },
        fullStorage: true,
    })
    const row = { ...clean, archived: true, path: '/odd path/"quoted"\nnext', blockers: ['tracked_changes'], removable: false }
    requests[0].resolve(response(inventory([row])))
    await flush()
    storageRequests[0].resolve(storageResponse([measurement(row, [nodeFolder])]))
    await flush()
    click('worktree-discuss')
    await flush()
    assert.equal(requests.length, 1)
    assert.equal(find('worktree-confirm-review').length, 1)
    click('worktree-confirm-cancel')
    await flush()
    assert.equal(requests.length, 1)
    click('worktree-discuss')
    await flush()
    click('worktree-confirm-review')
    await flush()
    assert.equal(requests[1].url, '/api/worktrees/discuss/')
    assert.deepEqual(JSON.parse(requests[1].options.body), {
        project_id: 'main', target_project_id: 'linked', path: row.path, branch: row.branch,
        identity: row.identity, common_dir: '/repos/main/.git', commit: row.commit, review_project_id: 'main',
    })
    requests[1].resolve(mainResponse())
    await flush()
    assert.deepEqual(trustArgs, ['main'])
    assert.deepEqual(navigations.at(-1), { name: 'session', params: { projectId: 'main', sessionId: 'draft-in-main-false' } })
    assert.equal(drafts.get('previous'), 'previous draft')
    const [prompt, encoded] = drafts.get('draft-in-main-false').split('\n\n')
    assert.match(prompt, /read-only/)
    assert.deepEqual(JSON.parse(encoded), {
        main_path: '/repos/main', path: row.path, branch: row.branch, commit: row.commit,
        identity: row.identity, reasons: ['tracked_changes'],
        storage: { bytes: 4096, complete: true, cached: false, dependency_bytes: 1024,
            folders: [{ path: nodeFolder.path, bytes: nodeFolder.bytes, reason: null }] },
    })
    assert.equal(requests.length, 2)
})

test('an old discussion response cannot create a draft after navigating to another repository', async t => {
    const { requests, click, drafts, route } = mountPage(t, 'main')
    requests[0].resolve(response(inventory([clean])))
    await flush()
    click('worktree-discuss')
    await flush()
    click('worktree-confirm-review')
    route.query = { project: 'archived' }
    requests[1].resolve(mainResponse())
    await flush()
    assert.equal(drafts.size, 1)
    assert.equal(requests[2].url, '/api/worktrees/?project_id=archived')
})

test('cancelled and unresolved main-project trust preserve existing drafts', async t => {
    let trust = false
    const { requests, click, find, drafts, navigations } = mountPage(t, 'main', { trust: () => trust })
    requests[0].resolve(response(inventory([{ ...clean, project_id: null }])))
    await flush()
    click('worktree-discuss')
    await flush()
    click('worktree-confirm-review')
    assert.equal(JSON.parse(requests[1].options.body).target_project_id, null)
    requests[1].resolve(mainResponse())
    await flush()
    assert.deepEqual([...drafts], [['previous', 'previous draft']])
    assert.equal(navigations.length, 0)
    assert.equal(requests.length, 2)
    trust = { state: null }
    click('worktree-discuss')
    await flush()
    click('worktree-confirm-review')
    requests[2].resolve(mainResponse())
    await flush()
    assert.equal(drafts.size, 1)
    assert.equal(navigations.length, 0)
    assert.equal(find('worktree-discuss')[0].props.disabled, true)
    assert.equal(find('worktrees-result').length, 1)
})

test('inventory appears first, chunked storage updates rows, and changing repos cancels the reader', async t => {
    const { requests, storageRequests, find, choose, click, root } = mountPage(t, 'main', { fullStorage: true })
    const linked = { ...clean, path: '/repo/café', branch: 'bigger', project_id: null, removable: false,
        visible_sessions: [{ id: 'session-from-nested-project', project_id: 'nested', title: 'Nested chat' }] }
    requests[0].resolve(response(inventory([clean, linked])))
    await flush()
    assert.equal(find('worktree-row').length, 2)
    assert.deepEqual(JSON.parse(storageRequests[0].options.body), { project_id: 'main', common_dir: '/repos/main/.git', refresh: false })
    let controller
    let cancelled = false
    storageRequests[0].resolve({ ok: true, body: new ReadableStream({
        start(value) { controller = value }, cancel() { cancelled = true },
    }) })
    const line = encoder.encode(JSON.stringify(measurement(linked, [nodeFolder])) + '\n')
    const split = line.indexOf(0xc3) + 1
    controller.enqueue(line.slice(0, split))
    await flush()
    assert.equal(find('worktree-select').length, 0)
    controller.enqueue(line.slice(split))
    await flush()
    assert.equal(find('worktree-select').length, 1)
    click('worktree-details-toggle')
    await flush()
    assert.deepEqual(descendants(root, node => node.type === 'a').map(node => node.props.to), [
        { name: 'session', params: { projectId: 'nested', sessionId: 'session-from-nested-project' } },
    ])
    choose('archived')
    await flush()
    assert.ok(storageRequests[0].options.signal.aborted)
    assert.ok(cancelled)
    assert.equal(find('worktree-select').length, 0)
})

test('cleanup submits only folders explicitly selected across checkouts and reports each outcome', async t => {
    const { requests, storageRequests, find, click, check, root } = mountPage(t, 'main', { fullStorage: true })
    const first = { ...clean, blockers: ['ignored_files'], removable: false }
    const second = { ...first, path: '/other', branch: 'second', identity: 'second-id' }
    const partial = { ...first, path: '/partial', branch: 'partial', identity: 'partial-id' }
    requests[0].resolve(response(inventory([first, second, partial])))
    await flush()
    storageRequests[0].resolve(storageResponse([
        measurement(first, [nodeFolder, pythonFolder]),
        measurement(second, [nodeFolder, { ...pythonFolder, reason: 'protected', receipt: null }], { bytes: 3072 }),
        measurement(partial, [nodeFolder], { complete: false }),
    ]))
    await flush()
    assert.equal(find('worktree-select').length, 2)
    assert.equal(find('worktrees-preview-cleanup')[0].props.disabled, true)
    click('worktree-details-toggle')
    await flush()
    check('worktree-folder-select', 1)
    check('worktree-select', 1)
    await flush()
    click('worktrees-selected-only')
    await flush()
    assert.equal(find('worktree-row').length, 2)
    click('worktrees-preview-cleanup')
    await flush()
    click('worktree-confirm-cancel')
    await flush()
    assert.equal(requests.length, 1)
    click('worktrees-preview-cleanup')
    await flush()
    click('worktree-confirm-clear')
    click('worktree-confirm-clear')
    assert.equal(requests.length, 2)
    assert.equal(requests[1].url, '/api/worktrees/clear-dependencies/')
    assert.deepEqual(JSON.parse(requests[1].options.body), {
        project_id: 'main', common_dir: '/repos/main/.git', items: [
            { path: first.path, branch: first.branch, commit: first.commit, identity: first.identity,
                folders: [{ path: pythonFolder.path, receipt: pythonFolder.receipt }] },
            { path: second.path, branch: second.branch, commit: second.commit, identity: second.identity,
                folders: [{ path: nodeFolder.path, receipt: nodeFolder.receipt }] },
        ],
    })
    requests[1].resolve(response({ results: [
        { path: first.path, folder: pythonFolder.path, status: 'partial' },
        { path: second.path, folder: nodeFolder.path, status: 'changed' },
    ] }))
    await flush()
    assert.deepEqual(descendants(root, node => node.props['data-result']).map(node => node.props['data-result']), ['partial', 'changed'])
    assert.equal(requests[2].url, requests[0].url)
    requests[2].resolve(response(inventory([first, second, partial])))
    await flush()
    assert.equal(find('worktree-row').length, 3)
    assert.equal(find('worktrees-selected-only')[0].props['aria-pressed'], false)
    assert.equal(JSON.parse(storageRequests[1].options.body).refresh, true)
})

test('reopening uses the completed snapshot without selection, and Rescan bypasses both caches', async t => {
    const { requests, storageRequests, choose, click, find, check } = mountPage(t, 'main', { fullStorage: true })
    requests[0].resolve(response(inventory([clean])))
    await flush()
    storageRequests[0].resolve(storageResponse([measurement(clean, [nodeFolder])]))
    await flush()
    check('worktree-select')
    await flush()
    assert.equal(find('worktree-select')[0].props.checked, true)
    choose('archived')
    requests[1].resolve(response(inventory([], 'archived')))
    await flush()
    choose('main')
    await flush()
    assert.equal(requests.length, 2)
    assert.equal(storageRequests.length, 1)
    assert.equal(find('worktree-select')[0].props.checked, false)

    const now = Date.now()
    t.mock.method(Date, 'now', () => now + 301_000)
    choose('archived')
    await flush()
    choose('main')
    await flush()
    assert.equal(requests.length, 2)
    assert.equal(find('worktree-row').length, 1)
    assert.equal(find('worktree-select').length, 0)
    click('worktrees-refresh')
    requests[2].resolve(response(inventory([clean])))
    await flush()
    assert.equal(JSON.parse(storageRequests[1].options.body).refresh, true)
    storageRequests[1].resolve(storageResponse([measurement(clean, [nodeFolder])]))
    await flush()
    assert.equal(find('worktree-select').length, 1)
})

test('worktree snapshots are bounded and isolated by application, project and root', () => {
    const store = {}
    const cache = worktreeManagement.worktreeCache(store)
    for (let id = 1; id <= 9; id++) cache.save(id, { root: '/main', id })
    assert.equal(cache.get(1, '/main'), undefined)
    assert.equal(cache.get(9, '/changed'), undefined)
    assert.equal(worktreeManagement.worktreeCache({}).get(9, '/main'), undefined)
    assert.equal(worktreeManagement.worktreeCache(store).get(9, '/main').id, 9)
    cache.invalidate(9)
    assert.equal(cache.get(9, '/main'), undefined)
})
