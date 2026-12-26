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

function worktreeRemovalIdentity(inventory, row, projectId, detached = false) {
    if (!inventory || row.is_main || row.locked) return null
    const { path, branch, commit, identity } = row
    const { common_dir } = inventory
    if (detached ? row.detached !== true || branch !== null : row.detached || !present(branch)) return null
    if (![projectId, path, commit, common_dir, identity].every(present)) return null
    return { project_id: projectId, path, branch, commit, common_dir, identity }
}

export function worktreeRemovalRequest(inventory, row, projectId) {
    if (row.removable !== true || !Array.isArray(row.blockers) || row.blockers.length) return null
    return worktreeRemovalIdentity(inventory, row, projectId)
}

export function worktreeIgnoredRemovalRequest(inventory, row, projectId) {
    if (inventory?.project_id !== projectId || row.removable !== false || row.activity_count > 0
        || !Array.isArray(row.blockers) || row.blockers.length !== 1 || row.blockers[0] !== 'ignored_files'
        || !present(row.ignored_receipt)) return null
    const identity = worktreeRemovalIdentity(inventory, row, projectId)
    return identity ? { ...identity, ignored_receipt: row.ignored_receipt } : null
}

const OVERRIDE_BLOCKERS = new Set(['tracked_changes', 'untracked_files', 'ignored_files', 'detached', 'stale_rebase'])

export function worktreeOverrideRemovalRequest(inventory, row, projectId) {
    if (inventory?.project_id !== projectId || row.removable !== false || row.activity_count > 0
        || !present(row.override_receipt) || !Array.isArray(row.blockers) || !row.blockers.length
        || row.blockers.some(code => !OVERRIDE_BLOCKERS.has(code))) return null
    const identity = worktreeRemovalIdentity(inventory, row, projectId, row.blockers.includes('detached'))
    return identity ? { ...identity, override_receipt: row.override_receipt } : null
}

const present = value => typeof value === 'string' && value.trim().length > 0
const validBytes = value => Number.isSafeInteger(value) && value >= 0
const DEPENDENCY_PATHS = new Set(['node_modules', 'frontend/node_modules', '.venv'])

export function eligibleDependencyFolders(row, storage, status) {
    if (row.is_main || status === 'in-use' || !present(row.identity) || !present(row.commit)
        || storage?.identity !== row.identity || storage.complete !== true || storage.bytes === null) return []
    return storage.folders.filter(folder => folder.reason === null && present(folder.receipt))
}

export function storageMeasurement(data, rows) {
    if (!data || !rows.has(data.path) || rows.get(data.path).identity !== data.identity
        || (data.bytes !== null && !validBytes(data.bytes)) || !Array.isArray(data.folders)) return null
    const folders = new Map()
    for (const folder of data.folders) {
        if (!DEPENDENCY_PATHS.has(folder?.path) || !validBytes(folder.bytes)) continue
        // Duplicates should never produce a selectable folder.
        folders.set(folder.path, folders.has(folder.path) ? { ...folder, receipt: null, reason: 'unknown' } : folder)
    }
    const parts = { node: 0, python: 0, other: 0 }
    for (const folder of folders.values()) parts[folder.path === '.venv' ? 'python' : 'node'] += folder.bytes
    const dependencyBytes = parts.node + parts.python
    parts.other = data.bytes === null ? 0 : Math.max(0, data.bytes - dependencyBytes)
    return { ...data, folders: [...folders.values()], parts, dependencyBytes }
}

// A fetch chunk can end midway through a UTF-8 character, a line, or both.
export async function readStorageStream(body, signal, onRecords) {
    const reader = body.getReader()
    const decoder = new TextDecoder()
    const cancel = () => { void reader.cancel().catch(() => {}) }
    signal.addEventListener('abort', cancel, { once: true })
    let buffer = ''
    try {
        signal.throwIfAborted()
        for (;;) {
            const { value, done } = await reader.read()
            signal.throwIfAborted()
            buffer += decoder.decode(value, { stream: !done })
            const lines = buffer.split('\n')
            buffer = done ? '' : lines.pop()
            const records = lines.filter(line => line.trim()).map(line => JSON.parse(line))
            if (records.length) onRecords(records)
            if (done) return
        }
    } catch (error) {
        cancel()
        throw error
    } finally {
        signal.removeEventListener('abort', cancel)
        reader.releaseLock()
    }
}

const IN_USE = new Set(['active_agents', 'active_terminals', 'scheduled_work'])

export function worktreeStatus(row, removalRequest) {
    if (removalRequest) return 'ready'
    if (row.activity_count > 0 || row.blockers?.some(code => IN_USE.has(code))) return 'in-use'
    return 'review'
}

export function worktreeWarningCodes(row) {
    return new Set(row.blockers?.map(code => WORKTREE_BLOCKERS.includes(code) ? code : 'unknown_safety'))
}

export function validTimestamp(value) {
    const time = Date.parse(value)
    return Number.isFinite(time) ? time : null
}

export function worktreeDisplayTime(row, storage) {
    for (const [source, value] of [
        ['lastMessage', row.last_visible_message_at],
        ['lastChatActivity', row.last_visible_chat_activity_at],
        ['lastFileActivity', storage?.last_modified_at],
    ]) {
        const time = validTimestamp(value)
        if (time !== null) return { source, value, time }
    }
    return null
}

export function visibleWorktrees(entries, filter, search, sort, locale, selected = null, lockedOrder = null, warning = '') {
    const needle = search.trim().toLocaleLowerCase(locale)
    const collator = new Intl.Collator(locale, { numeric: true })
    const statusOrder = { ready: 0, review: 1, 'in-use': 2 }
    const compareBranch = (left, right) => collator.compare(left.row.branch ?? '', right.row.branch ?? '')
        || collator.compare(left.row.path, right.row.path)
    const sorters = {
        branch: compareBranch,
        status: (left, right) => statusOrder[left.status] - statusOrder[right.status] || compareBranch(left, right),
        activity: (left, right) => right.activityAt - left.activityAt || compareBranch(left, right),
        message: (left, right) => (right.timestamp?.time ?? -Infinity) - (left.timestamp?.time ?? -Infinity) || compareBranch(left, right),
        size: (left, right) => (right.storage?.bytes ?? -1) - (left.storage?.bytes ?? -1) || compareBranch(left, right),
        dependencies: (left, right) => (right.storage?.dependencyBytes ?? -1) - (left.storage?.dependencyBytes ?? -1) || compareBranch(left, right),
    }
    const comparer = sorters[sort] ?? sorters.size
    return entries.filter(({ row, status, warnings }) => (filter === 'all' || status === filter)
        && (!warning || (warnings ?? worktreeWarningCodes(row)).has(warning)) && (!selected || selected.has(row.path)))
        .filter(({ row, storage }) => !needle || [row.branch, row.path, ...(storage?.folders.map(folder => folder.path) ?? [])]
            .some(value => value?.toLocaleLowerCase(locale).includes(needle)))
        .sort(lockedOrder ? (left, right) => (lockedOrder.get(left.row.path) ?? Infinity) - (lockedOrder.get(right.row.path) ?? Infinity)
            || comparer(left, right) : comparer)
}

export const WORKTREE_BLOCKERS = [
    'main', 'detached', 'locked', 'missing', 'ambiguous_path', 'tracked_changes',
    'untracked_files', 'ignored_files', 'submodules', 'operation_in_progress',
    'active_agents', 'active_terminals', 'scheduled_work', 'service_data', 'stale_rebase',
]

// A snapshot belongs to the current application store. Never persist chat titles
// or cleanup receipts to browser storage. Bound retention even on long-lived tabs.
const inventories = new WeakMap()
export function worktreeCache(store) {
    if (inventories.has(store)) return inventories.get(store)
    const snapshots = new Map()
    const cache = {
        get(projectId, root) {
            const snapshot = snapshots.get(projectId)
            if (snapshot?.root === root) return snapshot
        },
        save(projectId, snapshot) {
            snapshots.delete(projectId)
            snapshots.set(projectId, snapshot)
            if (snapshots.size > 8) snapshots.delete(snapshots.keys().next().value)
        },
        invalidate(projectId) {
            snapshots.delete(projectId)
        },
    }
    inventories.set(store, cache)
    return cache
}
