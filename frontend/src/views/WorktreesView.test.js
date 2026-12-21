import assert from 'node:assert/strict'
import { test } from 'node:test'
import { reactive } from 'vue'
import { compileComponent, deferred, descendants, flush, makeRenderer } from '../../tests/helpers/scrollerComponentHarness.js'
import * as worktreeManagement from '../utils/worktreeManagement.js'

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
    common_dir: '/repos/main/.git',
    worktrees,
})

function mountPage(t, projectId, { trust = () => ({ state: true }) } = {}) {
    const requests = []
    const drafts = new Map([['previous', 'previous draft']])
    const navigations = []
    const route = reactive({ name: 'worktrees', query: projectId ? { project: projectId } : {} })
    function navigate(location) {
        navigations.push(location)
        Object.assign(route, { query: {}, ...location })
    }
    const stub = { render: () => null }
    const Worktrees = compileComponent(new URL('./WorktreesView.vue', import.meta.url), {
        'vue-router': { RouterLink: stub, useRoute: () => route, useRouter: () => ({ push: navigate, replace: navigate }) },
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
                requests.push({ ...task, url, options })
                return task.promise
            },
        },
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
    const click = className => {
        const button = find(className)[0]
        return button.props.onClick({ currentTarget: button })
    }
    const choose = id => find('worktrees-repository')[0].props.onChange({ target: { value: id } })
    return { requests, find, click, choose, route, drafts, navigations }
}

const response = (body, ok = true) => ({ ok, json: async () => body })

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

test('discussion requires the exact present receipt and allows blocked or detached worktrees', () => {
    const request = row => worktreeManagement.worktreeDiscussionRequest(inventory([row]), row, 'main')
    assert.equal(request({ ...clean, identity: null }), null)
    assert.equal(request({ ...clean, blockers: ['missing'] }), null)
    assert.equal(request({ ...clean, blockers: ['ambiguous_path'] }), null)
    assert.deepEqual(request({ ...clean, branch: null, project_id: null, blockers: ['detached', 'unknown_safety'] }), {
        path: clean.path, branch: null, commit: clean.commit, common_dir: '/repos/main/.git',
        identity: clean.identity, project_id: 'main', target_project_id: null,
    })
})

test('archived discussion confirms explicitly, then opens an exact unsent draft with encoded data', async t => {
    const trustArgs = []
    const { requests, find, click, drafts, navigations } = mountPage(t, 'main', {
        trust: id => { trustArgs.push(id); return { state: false } },
    })
    const row = { ...clean, archived: true, path: '/odd path/"quoted"\nnext', blockers: ['tracked_changes'], removable: false }
    requests[0].resolve(response(inventory([row])))
    await flush()
    click('worktree-discuss')
    await flush()
    assert.equal(requests.length, 1)
    assert.equal(find('worktree-confirm-unarchive').length, 1)
    click('worktree-confirm-cancel')
    await flush()
    assert.equal(requests.length, 1)
    click('worktree-discuss')
    await flush()
    click('worktree-confirm-unarchive')
    await flush()
    assert.equal(requests[1].url, '/api/worktrees/discuss/')
    assert.deepEqual(JSON.parse(requests[1].options.body), {
        project_id: 'main', target_project_id: 'linked', path: row.path, branch: row.branch,
        identity: row.identity, common_dir: '/repos/main/.git', commit: row.commit, confirm_unarchive: true,
    })
    requests[1].resolve(response({ project_id: 'linked', project: { id: 'linked', directory: row.path } }))
    await flush()
    assert.deepEqual(trustArgs, ['linked'])
    assert.deepEqual(navigations.at(-1), { name: 'session', params: { projectId: 'linked', sessionId: 'draft-in-linked-false' } })
    assert.equal(drafts.get('previous'), 'previous draft')
    const [prompt, encoded] = drafts.get('draft-in-linked-false').split('\n\n')
    assert.match(prompt, /read-only/)
    assert.deepEqual(JSON.parse(encoded), { branch: row.branch, path: row.path, reasons: ['Contains changes to tracked files'] })
    assert.equal(requests.length, 2)
})

test('an old discussion response cannot create a draft after navigating to another repository', async t => {
    const { requests, click, drafts, route } = mountPage(t, 'main')
    requests[0].resolve(response(inventory([clean])))
    await flush()
    click('worktree-discuss')
    route.query = { project: 'archived' }
    requests[1].resolve(response({ project_id: 'linked', project: { id: 'linked' } }))
    await flush()
    assert.equal(drafts.size, 1)
    assert.equal(requests[2].url, '/api/worktrees/?project_id=archived')
})

test('cancelling trust after registering an external worktree refreshes its preview and preserves drafts', async t => {
    const { requests, click, drafts, navigations } = mountPage(t, 'main', { trust: () => false })
    requests[0].resolve(response(inventory([{ ...clean, project_id: null }])))
    await flush()
    click('worktree-discuss')
    assert.equal(JSON.parse(requests[1].options.body).target_project_id, null)
    requests[1].resolve(response({ project_id: 'linked', project: { id: 'linked' } }))
    await flush()
    assert.deepEqual([...drafts], [['previous', 'previous draft']])
    assert.equal(navigations.length, 0)
    assert.equal(requests[2].url, requests[0].url)
    requests[2].resolve(response(inventory([clean])))
    await flush()
    click('worktree-discuss')
    assert.equal(JSON.parse(requests[3].options.body).target_project_id, 'linked')
})
