import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compileComponent, deferred, descendants, flush, makeRenderer } from '../../../tests/helpers/scrollerComponentHarness.js'
import * as worktreeManagement from '../../utils/worktreeManagement.js'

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
    blockers: [],
}

const inventory = (worktrees, project_id = 'main') => ({
    project_id,
    repository_path: '/repos/main',
    common_dir: '/repos/main/.git',
    worktrees,
})

function mountDialog(t, projectId) {
    const requests = []
    const Dialog = compileComponent(new URL('./WorktreesDialog.vue', import.meta.url), {
        'vue-router': { RouterLink: { render: () => null } },
        '../../stores/data': { useDataStore: () => ({ projects, getProjectDisplayName: id => projects[id].name ?? id }) },
        '../../utils/api': {
            apiFetch(url, options) {
                const task = deferred()
                requests.push({ ...task, url, options })
                return task.promise
            },
        },
        '../../utils/worktreeManagement.js': worktreeManagement,
        '../help/HelpIconButton.vue': { render: () => null },
    })
    const { renderer, root } = makeRenderer(140, node => { node.focus = () => {} })
    const app = renderer.createApp(Dialog, { projectId })
    app.mount(root)
    t.after(() => app.unmount())
    const find = className => descendants(root, node => node.props.class === className)
    const click = className => find(className)[0].props.onClick()
    const choose = id => find('worktrees-repository')[0].props.onChange({ target: { value: id } })
    return { requests, find, click, choose }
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
    const { requests, find, choose, click } = mountDialog(t)
    assert.equal(requests.length, 0)
    choose('main')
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
})

test('a changed worktree requires a new confirmation using the refreshed receipt', async t => {
    const { requests, find, click } = mountDialog(t, 'linked')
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
    const { requests, find, choose, click } = mountDialog(t, 'linked')
    requests[0].resolve(response(inventory([clean])))
    await flush()

    await click('worktree-remove')
    void click('worktree-confirm-remove')
    assert.equal(find('worktrees-repository').length, 0)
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
