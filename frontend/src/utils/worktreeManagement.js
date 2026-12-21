export function worktreeRepositories(projects, currentProjectId) {
    function repositoryFor(project) {
        const parent = projects[project?.worktree_of]
        return parent?.git_root ? parent : project
    }

    const byRoot = new Map()
    for (const project of Object.values(projects)) {
        const repository = repositoryFor(project)
        if (repository?.git_root && !byRoot.has(repository.git_root)) {
            byRoot.set(repository.git_root, repository)
        }
    }

    const current = repositoryFor(projects[currentProjectId])
    const repositories = [...byRoot.values()]
    const preferred = byRoot.get(current?.git_root) ?? (repositories.length === 1 ? repositories[0] : null)
    return { repositories, preferredId: preferred?.id ?? '' }
}

export function worktreeRemovalRequest(inventory, row, projectId) {
    if (!inventory || row.removable !== true || row.is_main || row.detached || row.locked) return null
    if (!Array.isArray(row.blockers) || row.blockers.length) return null
    const { path, branch, commit, identity } = row
    const { common_dir } = inventory
    if (![projectId, path, branch, commit, common_dir, identity].every(value => typeof value === 'string' && value.trim())) return null
    return { project_id: projectId, path, branch, commit, common_dir, identity }
}

export function worktreeDiscussionRequest(inventory, row, projectId) {
    const { path, branch, commit, identity } = row
    const commonDir = inventory?.common_dir
    if (inventory?.project_id !== projectId || row.is_main || row.blockers?.some(code => ['missing', 'ambiguous_path'].includes(code))) return null
    if (![projectId, path, commit, commonDir, identity].every(value => typeof value === 'string' && value.trim())) return null
    if (branch !== null && (typeof branch !== 'string' || !branch.trim())) return null
    return { project_id: projectId, path, branch, commit, common_dir: commonDir, identity, target_project_id: row.project_id ?? null }
}

const IN_USE = new Set(['active_agents', 'active_terminals', 'scheduled_work'])

export function worktreeStatus(row, removalRequest) {
    if (removalRequest) return 'ready'
    if (row.activity_count > 0 || row.blockers?.some(code => IN_USE.has(code))) return 'in-use'
    return 'review'
}

export function visibleWorktrees(entries, filter, search, sort, locale) {
    const needle = search.trim().toLocaleLowerCase(locale)
    const collator = new Intl.Collator(locale, { numeric: true })
    const statusOrder = { ready: 0, review: 1, 'in-use': 2 }
    const compareBranch = (left, right) => collator.compare(left.row.branch ?? '', right.row.branch ?? '')
        || collator.compare(left.row.path, right.row.path)
    const sorters = {
        branch: compareBranch,
        status: (left, right) => statusOrder[left.status] - statusOrder[right.status] || compareBranch(left, right),
        activity: (left, right) => right.activityAt - left.activityAt || compareBranch(left, right),
    }
    return entries.filter(({ row, status }) => (filter === 'all' || status === filter)
        && (!needle || [row.branch, row.path].some(value => value?.toLocaleLowerCase(locale).includes(needle))))
        .sort(sorters[sort])
}

// Line breaks, quotes and other special characters in Git data stay inside one JSON value.
export function worktreeDiscussionText(t, request, reasons) {
    const details = JSON.stringify({ branch: request.branch, path: request.path, reasons })
    return `${t('worktrees.manager.discuss.prompt')}\n\n${details}`
}

export const WORKTREE_BLOCKERS = [
    'main', 'detached', 'locked', 'missing', 'ambiguous_path', 'tracked_changes',
    'untracked_files', 'ignored_files', 'submodules', 'operation_in_progress',
    'active_agents', 'active_terminals', 'scheduled_work', 'service_data',
]
