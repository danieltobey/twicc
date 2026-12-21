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

export const WORKTREE_BLOCKERS = [
    'main', 'detached', 'locked', 'missing', 'ambiguous_path', 'tracked_changes',
    'untracked_files', 'ignored_files', 'submodules', 'operation_in_progress',
    'active_agents', 'active_terminals', 'scheduled_work', 'service_data',
]
