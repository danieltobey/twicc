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
const ignored = {
    ...clean, path: '/repos/worktrees/ignored', branch: 'ignored', identity: 'ignored-id',
    removable: false, blockers: ['ignored_files'], ignored_receipt: 'server-ignored-receipt',
    diagnostics: { changes: [
        { kind: 'ignored', path: 'local/settings.toml' },
        { kind: 'ignored', path: 'local data/db.sqlite' },
    ] },
}
const override = {
    ...clean, path: '/repos/worktrees/detached', branch: null, detached: true, identity: 'detached-id',
    removable: false, blockers: ['detached', 'tracked_changes', 'untracked_files', 'ignored_files', 'stale_rebase'],
    override_receipt: 'server-override-receipt', diagnostics: { changes: [
        { kind: 'tracked', path: 'src/local change.js' },
        { kind: 'untracked', path: 'notes.txt' },
        { kind: 'ignored', path: 'data/store.sqlite' },
    ] },
}

const inventory = (worktrees, project_id = 'main') => ({
    project_id,
    repository_path: '/repos/main',
    main_path: '/repos/main',
    review_project_id: 'main',
    common_dir: '/repos/main/.git',
    worktrees,
})

function mountPage(t, projectId, { fullStorage = false } = {}) {
    const requests = []
    const storageRequests = []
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
        '../stores/data': { useDataStore: () => ({
            projects,
            projectsLoaded: true,
            getProjectDisplayName: id => projects[id].name ?? id,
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
    return { requests, storageRequests, find, click, check, choose, route, navigations, root }
}

const response = (body, ok = true) => ({ ok, status: ok ? 200 : 409, json: async () => body })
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

test('ignored removal requires the exact receipt and only the ignored-files blocker', () => {
    const request = row => worktreeManagement.worktreeIgnoredRemovalRequest(inventory([row]), row, 'main')
    assert.deepEqual(request(ignored), {
        project_id: 'main', path: ignored.path, branch: ignored.branch, commit: ignored.commit,
        common_dir: '/repos/main/.git', identity: ignored.identity, ignored_receipt: ignored.ignored_receipt,
    })
    assert.equal(worktreeManagement.worktreeRemovalRequest(inventory([ignored]), ignored, 'main'), null)
    for (const fields of [
        { ignored_receipt: '  ' }, { ignored_receipt: null }, { removable: true }, { blockers: [] },
        { blockers: ['ignored_files', 'active_agents'] }, { blockers: ['ignored_files', 'tracked_changes'] },
        { activity_count: 1 }, { locked: true }, { detached: true }, { is_main: true }, { identity: null },
    ]) assert.equal(request({ ...ignored, ...fields }), null)
})

test('override receipts are scoped to supported blockers and exact detached identity', () => {
    const request = row => worktreeManagement.worktreeOverrideRemovalRequest(inventory([row]), row, 'main')
    assert.deepEqual(request(override), {
        project_id: 'main', path: override.path, branch: null, commit: override.commit,
        common_dir: '/repos/main/.git', identity: override.identity, override_receipt: override.override_receipt,
    })
    const branchRow = { ...override, branch: 'edit', detached: false, blockers: ['tracked_changes'] }
    assert.equal(request(branchRow).branch, 'edit')
    assert.equal(worktreeManagement.worktreeRemovalRequest(inventory([override]), override, 'main'), null)
    for (const fields of [
        { override_receipt: '' }, { override_receipt: '  ' }, { removable: true }, { blockers: [] },
        { blockers: ['detached', 'operation_in_progress'] }, { blockers: ['detached', 'active_agents'] },
        { blockers: ['detached', 'submodules'] }, { blockers: ['tracked_changes'] },
        { activity_count: 1 }, { locked: true }, { detached: false }, { is_main: true },
        { identity: null }, { branch: 'unexpected' },
    ]) assert.equal(request({ ...override, ...fields }), null)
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

test('a removal batch previews blocked entries, confirms a count, and stops after an uncertain outcome', async t => {
    const { requests, find, click, root } = mountPage(t, 'main')
    const first = { ...clean, branch: 'a' }
    const blocked = { ...clean, branch: 'b', path: '/blocked', removable: false, blockers: ['ignored_files'] }
    const uncertain = { ...clean, branch: 'c', path: '/uncertain' }
    const skipped = { ...clean, branch: 'd', path: '/skipped' }
    const rows = [first, blocked, uncertain, skipped]
    requests[0].resolve(response(inventory(rows)))
    await flush()
    assert.equal(find('worktree-select').length, 4)
    click('worktrees-select-all')
    await flush()
    click('worktrees-preview-removal')
    await flush()
    assert.equal(find('worktree-confirm-remove')[0].text.trim(), 'Remove 3 worktrees')
    assert.deepEqual(find('worktree-preview-path').map(node => node.text), [first, uncertain, skipped, blocked].map(row => row.path))
    click('worktree-confirm-cancel')
    await flush()
    assert.equal(requests.length, 1)

    click('worktrees-preview-removal')
    await flush()
    click('worktree-confirm-remove')
    click('worktree-confirm-remove')
    assert.equal(requests.length, 2)
    assert.equal(requests[1].url, '/api/worktrees/remove/')
    assert.deepEqual(JSON.parse(requests[1].options.body), {
        ...worktreeManagement.worktreeRemovalRequest(inventory(rows), first, 'main'), batch_item: true,
    })
    requests[1].resolve(response({ removed: true }))
    await flush()
    assert.equal(JSON.parse(requests[2].options.body).path, uncertain.path)
    requests[2].resolve(response({ code: 'remove_failed' }, false))
    await flush()
    assert.equal(requests.length, 4)
    assert.equal(requests[3].url, requests[0].url)
    assert.deepEqual(descendants(root, node => node.props['data-result']).map(node => node.props['data-result']), [
        'removed', 'unreported', 'skipped', 'blocked',
    ])
})

test('the ignored-only opt-in resets on cancel and attaches receipts only to confirmed ignored rows', async t => {
    const { requests, find, click, check, root } = mountPage(t, 'main')
    const active = { ...ignored, path: '/busy', branch: 'a-busy', blockers: ['ignored_files', 'active_agents'] }
    const rows = [active, ignored, clean]
    requests[0].resolve(response(inventory(rows)))
    await flush()
    click('worktrees-select-all')
    await flush()
    click('worktrees-preview-removal')
    await flush()
    const submit = () => find('worktree-confirm-remove')[0]
    const optIn = () => find('worktree-include-exceptions')[0]
    assert.match(find('worktree-removal-warning')[0].text, /permanently deletes.*databases/)
    assert.equal(optIn().props.checked, false)
    assert.equal(submit().text.trim(), 'Remove 1 worktree')
    assert.deepEqual(find('worktree-preview-path').map(node => node.text), [clean.path, ignored.path, active.path])
    assert.deepEqual(find('worktree-change-sample-path').map(node => node.children.find(child => child.type === 'code').text), [
        'local/settings.toml', 'local data/db.sqlite',
    ])
    assert.match(find('worktree-change-sample')[0].children[0].text, /list is incomplete/)
    check('worktree-include-exceptions')
    await flush()
    assert.equal(submit().text.trim(), 'Delete anyway (2 worktrees)')
    click('worktree-confirm-cancel')
    await flush()
    assert.equal(requests.length, 1)

    click('worktrees-preview-removal')
    await flush()
    assert.equal(optIn().props.checked, false)
    check('worktree-include-exceptions')
    await flush()
    click('worktree-confirm-remove')
    assert.equal(JSON.parse(requests[1].options.body).path, clean.path)
    assert.equal(Object.hasOwn(JSON.parse(requests[1].options.body), 'ignored_receipt'), false)
    requests[1].resolve(response({ removed: true }))
    await flush()
    assert.deepEqual(JSON.parse(requests[2].options.body), {
        ...worktreeManagement.worktreeIgnoredRemovalRequest(inventory(rows), ignored, 'main'), batch_item: true,
    })
    requests[2].resolve(response({ code: 'worktree_changed' }, false))
    await flush()
    assert.equal(requests[3].url, requests[0].url)
    assert.deepEqual(descendants(root, node => node.props['data-result']).map(node => node.props['data-result']), [
        'removed', 'changed', 'blocked',
    ])
})

test('ignored worktrees remain blocked by default in both ignored-only and mixed previews', async t => {
    const { requests, find, click, check } = mountPage(t, 'main')
    requests[0].resolve(response(inventory([clean, ignored])))
    await flush()
    const ignoredIndex = find('worktree-select').findIndex(node => node.props['aria-label'].includes(ignored.branch))
    check('worktree-select', ignoredIndex)
    await flush()
    click('worktrees-preview-removal')
    await flush()
    assert.equal(find('worktree-confirm-remove')[0].props.disabled, true)
    click('worktree-confirm-remove')
    assert.equal(requests.length, 1)
    click('worktree-confirm-cancel')
    await flush()
    click('worktrees-select-all')
    await flush()
    click('worktrees-preview-removal')
    await flush()
    click('worktree-confirm-remove')
    assert.equal(JSON.parse(requests[1].options.body).path, clean.path)
    requests[1].resolve(response({ removed: true }))
    await flush()
    assert.equal(requests.length, 3)
    assert.equal(requests[2].url, requests[0].url)
})

test('one opt-in covers both receipt types and shows file, detached, and stale rebase risks', async t => {
    const { requests, find, click, check, root } = mountPage(t, 'main')
    const legacy = { ...ignored, override_receipt: 'prefer-legacy-receipt' }
    const inProgress = { ...override, path: '/repos/worktrees/rebasing', blockers: ['detached', 'operation_in_progress'] }
    const unretained = { ...override, path: '/repos/worktrees/unretained', blockers: ['detached'], override_receipt: null }
    const rows = [override, inProgress, unretained, legacy, clean]
    requests[0].resolve(response(inventory(rows)))
    await flush()
    click('worktrees-select-all')
    await flush()
    click('worktrees-preview-removal')
    await flush()
    assert.equal(find('worktree-include-exceptions').length, 1)
    assert.equal(find('worktree-include-exceptions')[0].props.checked, false)
    assert.match(find('worktree-removal-warning')[0].text, /permanently discards tracked edits.*untracked and ignored files/)
    assert.equal(find('worktree-confirm-remove')[0].text.trim(), 'Remove 1 worktree')
    assert.deepEqual(find('worktree-preview-path').map(node => node.text), [clean, override, legacy, inProgress, unretained].map(row => row.path))
    assert.deepEqual(find('worktree-change-kind').map(node => node.text), ['Tracked', 'Untracked', 'Ignored'])
    const blockerReasons = find('worktree-preview-blockers').flatMap(list => list.children.map(node => node.text))
    assert.ok(blockerReasons.includes('Detached commit retained by a local branch'))
    assert.ok(blockerReasons.includes('Verified stale rebase marker (REBASE_HEAD)'))
    assert.ok(blockerReasons.includes('A Git operation is in progress'))
    check('worktree-include-exceptions')
    await flush()
    assert.equal(find('worktree-confirm-remove')[0].text.trim(), 'Delete anyway (3 worktrees)')
    click('worktree-confirm-remove')
    assert.equal(JSON.parse(requests[1].options.body).path, clean.path)
    requests[1].resolve(response({ removed: true }))
    await flush()
    assert.deepEqual(JSON.parse(requests[2].options.body), {
        ...worktreeManagement.worktreeOverrideRemovalRequest(inventory(rows), override, 'main'), batch_item: true,
    })
    requests[2].resolve(response({ code: 'worktree_changed' }, false))
    await flush()
    assert.deepEqual(JSON.parse(requests[3].options.body), {
        ...worktreeManagement.worktreeIgnoredRemovalRequest(inventory(rows), legacy, 'main'), batch_item: true,
    })
    requests[3].resolve(response({ removed: true }))
    await flush()
    assert.equal(requests[4].url, requests[0].url)
    assert.deepEqual(descendants(root, node => node.props['data-result']).map(node => node.props['data-result']), [
        'removed', 'changed', 'removed', 'blocked', 'blocked',
    ])
})

test('a changed checkout is reported, the next checkout is checked, and a new batch uses a fresh receipt', async t => {
    const { requests, find, click, check, root } = mountPage(t, 'main')
    const first = { ...clean, branch: 'a' }
    const second = { ...clean, branch: 'b', path: '/other' }
    requests[0].resolve(response(inventory([first, second])))
    await flush()
    click('worktrees-select-all')
    await flush()
    click('worktrees-preview-removal')
    await flush()
    click('worktree-confirm-remove')
    requests[1].resolve(response({ code: 'worktree_changed' }, false))
    await flush()
    assert.equal(JSON.parse(requests[2].options.body).path, second.path)
    requests[2].resolve(response({ removed: true }))
    await flush()
    assert.deepEqual(descendants(root, node => node.props['data-result']).map(node => node.props['data-result']), ['changed', 'removed'])

    requests[3].resolve(response(inventory([{ ...first, identity: 'receipt-new' }])))
    await flush()
    assert.equal(find('worktree-select')[0].props.checked, false)
    check('worktree-select')
    await flush()
    click('worktrees-preview-removal')
    await flush()
    click('worktree-confirm-remove')
    assert.equal(JSON.parse(requests[4].options.body).identity, 'receipt-new')
    requests[4].reject(new DOMException('Request timed out', 'TimeoutError'))
    await flush()
    assert.equal(requests[5].url, requests[0].url)
    assert.deepEqual(descendants(root, node => node.props['data-result']).map(node => node.props['data-result']), ['unreported'])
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

test('selection is scoped to matching rows, covers blocked worktrees, and clears when filters hide a row', async t => {
    const { requests, find, click, check, root } = mountPage(t, 'main')
    const matching = { ...clean, branch: 'scope-match', path: '/match', removable: false, blockers: ['ignored_files'] }
    const hidden = { ...clean, branch: 'outside-search', path: '/hidden' }
    const blocked = { ...matching, branch: 'scope-blocked', path: '/blocked', blockers: ['active_agents', 'ignored_files'] }
    requests[0].resolve(response(inventory([matching, hidden, blocked])))
    await flush()
    const checkboxIn = branch => find('worktree-select').findIndex(node => node.props['aria-label'].includes(branch))
    const searchFor = value => find('worktrees-search')[0].props.onInput({ target: { value } })
    const warnFor = value => find('worktrees-warning-filter')[0].props.onChange({ target: { value } })
    const selectStatus = value => descendants(root, node => node.props['data-worktree-filter'] === value)[0].props.onClick()

    check('worktree-select', checkboxIn('outside-search'))
    await flush()
    click('worktrees-selected-only')
    await flush()
    assert.equal(find('worktrees-select-all')[0].props.disabled, true)
    click('worktrees-select-all')
    await flush()
    assert.equal(find('worktree-row').length, 1)

    click('worktrees-selected-only')
    searchFor('scope')
    await flush()
    click('worktrees-select-all')
    await flush()
    assert.equal(find('worktree-select').every(node => node.props.checked), true)
    searchFor('')
    await flush()
    assert.equal(find('worktree-select')[checkboxIn('outside-search')].props.checked, false)

    warnFor('active_agents')
    await flush()
    assert.equal(find('worktree-select').length, 1)
    assert.equal(find('worktree-select')[0].props.checked, true)
    selectStatus('review')
    await flush()
    assert.equal(find('worktree-select').length, 1)
    assert.equal(find('worktree-select')[0].props.checked, false)
})

test('the displayed activity uses message, chat or file time in that order and drives newest-first sorting', async t => {
    const { requests, storageRequests, find } = mountPage(t, 'main', { fullStorage: true })
    const messageAt = '2026-12-24T08:00:00Z'
    const chatAt = '2026-12-25T08:00:00Z'
    const fileAt = '2026-12-26T08:00:00Z'
    const message = { ...clean, branch: 'a', last_visible_message_at: messageAt, last_visible_chat_activity_at: chatAt }
    const chat = { ...clean, branch: 'b', path: '/chat', last_visible_chat_activity_at: chatAt }
    const files = { ...clean, branch: 'c', path: '/files', last_visible_message_at: 'invalid' }
    const missing = { ...clean, branch: 'd', path: '/missing' }
    requests[0].resolve(response(inventory([message, chat, files, missing])))
    await flush()
    storageRequests[0].resolve(storageResponse([
        measurement(message, [], { last_modified_at: fileAt }),
        measurement(chat, [], { last_modified_at: fileAt }),
        measurement(files, [], { last_modified_at: fileAt }),
        measurement(missing, [], { last_modified_at: null }),
    ]))
    await flush()
    find('worktrees-sort')[0].props.onChange({ target: { value: 'message' } })
    await flush()
    assert.deepEqual(find('worktree-last-message').map(cell => [
        cell.children[0].text, cell.children.at(-1).props.datetime ?? cell.children.at(-1).text,
    ]), [
        ['Last activity (files)', fileAt], ['Last activity', chatAt], ['Last message', messageAt], ['Last message', '—'],
    ])
    assert.equal(find('worktree-discuss').length, 0)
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
    assert.equal(find('worktree-select').length, 2)
    controller.enqueue(line.slice(split))
    await flush()
    assert.equal(find('worktree-select').length, 2)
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

test('cleanup narrows eligible folders in the preview and reports blocked worktrees and each outcome', async t => {
    const { requests, storageRequests, find, click, check, root } = mountPage(t, 'main', { fullStorage: true })
    const first = { ...clean, blockers: ['ignored_files'], removable: false }
    const second = { ...first, path: '/other', branch: 'second', identity: 'second-id' }
    const partial = { ...first, path: '/partial', branch: 'partial', identity: 'partial-id' }
    requests[0].resolve(response(inventory([first, second, partial])))
    await flush()
    storageRequests[0].resolve(storageResponse([
        measurement(first, [nodeFolder, pythonFolder]),
        measurement(second, [nodeFolder, { ...pythonFolder, reason: 'protected', receipt: null }], { bytes: 3072 }),
        measurement(partial, [nodeFolder], { complete: false, bytes: 1024 }),
    ]))
    await flush()
    assert.equal(find('worktree-select').length, 3)
    assert.equal(find('worktrees-preview-cleanup')[0].props.disabled, true)
    click('worktrees-select-all')
    await flush()
    click('worktrees-selected-only')
    click('worktrees-preview-cleanup')
    await flush()
    assert.equal(find('worktree-folder-select').length, 3)
    click('worktree-confirm-cancel')
    await flush()
    assert.equal(requests.length, 1)

    click('worktrees-preview-cleanup')
    await flush()
    const nodeCheckbox = find('worktree-folder-select').findIndex(node =>
        node.props['aria-label'].includes(first.path) && node.props['aria-label'].includes(nodeFolder.path))
    check('worktree-folder-select', nodeCheckbox, false)
    await flush()
    assert.equal(find('worktree-confirm-clear')[0].text.trim(), 'Clear 2 dependency folders')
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
    assert.deepEqual(descendants(root, node => node.props['data-result']).map(node => node.props['data-result']), ['partial', 'changed', 'blocked'])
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
    assert.equal(find('worktree-select').length, 1)
    check('worktree-select')
    await flush()
    assert.equal(find('worktrees-preview-cleanup')[0].props.disabled, true)
    assert.equal(find('worktrees-preview-removal')[0].props.disabled, false)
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
