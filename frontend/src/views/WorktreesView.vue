<script setup>
import { computed, nextTick, onBeforeUnmount, ref, shallowReactive, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useCommandRegistry } from '../composables/useCommandRegistry'
import { useNewSessionCreation } from '../composables/useNewSessionCreation'
import { usePeerSystemConfigured } from '../composables/usePeerSystemConfigured'
import { ensureProjectTrust } from '../composables/useTrustGate'
import { useDataStore } from '../stores/data'
import { usePeersStore } from '../stores/peers'
import { apiFetch } from '../utils/api'
import { formatSize } from '../utils/formatSize.js'
import { sessionRouteLocation } from '../utils/sessionRoute.js'
import {
    worktreeCache, eligibleDependencyFolders, readStorageStream, storageMeasurement, visibleWorktrees, worktreeDiscussionRequest,
    worktreeDiscussionText, worktreeRemovalRequest, worktreeRepositories, worktreeStatus, worktreeWarningCodes, WORKTREE_BLOCKERS,
} from '../utils/worktreeManagement.js'
import HelpIconButton from '../components/help/HelpIconButton.vue'
import SidebarRail from '../components/sidebar/SidebarRail.vue'
import WorktreeDiagnostics from '../components/project/WorktreeDiagnostics.vue'

const { t, locale, n } = useI18n()
const store = useDataStore()
const route = useRoute()
const router = useRouter()
const peers = usePeersStore()
const peerConfigured = usePeerSystemConfigured()
const { openPalette } = useCommandRegistry()
const createSession = useNewSessionCreation()

const picker = ref(null)
const refreshButton = ref(null)
const dialog = ref(null)
const cancelButton = ref(null)
const cleanupResult = ref(null)
const inventoryList = ref(null)
const inventory = shallowRef(null)
const cache = worktreeCache(store)
const scannedAt = ref(null)
const previewExpired = ref(false)
let previewTimer
let previewDeadline = 0
const measurements = shallowReactive(new Map())
const selected = shallowReactive(new Map())
const confirmation = shallowRef(null)
const operation = ref(null)
const loading = ref(false)
const scanning = ref(false)
const inventoryError = ref(false)
const storageError = ref(false)
const actionError = ref('')
const trustUnavailable = ref(false)
const removed = ref(false)
const cleanupResults = shallowRef([])
const filter = ref('all')
const warning = ref('')
const selectedOnly = ref(false)
const search = ref('')
const sort = ref('size')
const expanded = ref(new Set())
const lockedOrder = shallowRef(null)
let inventoryRequest = null
let storageRequest = null
let pointerOrdering = null
let scopeRevision = 0
let disposed = false

const FILTERS = {
    all: 'worktrees.manager.filter.all',
    ready: 'worktrees.manager.ready',
    review: 'worktrees.manager.review',
    'in-use': 'worktrees.manager.filter.inUse',
}
const PARTS = {
    node: 'worktrees.manager.storage.node',
    python: 'worktrees.manager.storage.python',
    other: 'worktrees.manager.storage.other',
}
const REMOVE_ERRORS = {
    invalid_path: 'worktrees.manager.error.changed',
    worktree_changed: 'worktrees.manager.error.changed',
    blocked: 'worktrees.manager.error.blocked',
    remove_timeout: 'worktrees.manager.error.timeout',
}
const DISCUSS_STALE_CODES = new Set(['worktree_changed', 'ambiguous_project', 'checkout_unavailable', 'review_project_unavailable'])
const FOLDER_REASONS = new Set(['blocked', 'changed', 'unknown', 'protected'])
const CLEAR_RESULTS = new Set(['cleared', 'blocked', 'changed', 'failed', 'partial'])
const CLEANUP_LIMIT = 100

const requestedId = computed(() => typeof route.query.project === 'string' ? route.query.project : '')
const repositories = computed(() => worktreeRepositories(store.projects, requestedId.value))
const choices = computed(() => repositories.value.repositories.map(project => ({
    id: project.id, name: store.getProjectDisplayName(project.id), path: project.git_root,
})).sort((left, right) => left.name.localeCompare(right.name, locale.value) || left.path.localeCompare(right.path)))
const repositoryId = computed(() => choices.value.some(choice => choice.id === requestedId.value) ? requestedId.value : '')
const selectedPath = computed(() => choices.value.find(choice => choice.id === repositoryId.value)?.path)
const waitingForProjects = computed(() => !choices.value.length && !store.projectsLoaded && !store.didProjectsListFailToLoad)
const dateFormat = computed(() => new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short' }))
const baseEntries = computed(() => (inventory.value?.worktrees ?? []).map(row => {
    const removal = worktreeRemovalRequest(inventory.value, row, repositoryId.value)
    const messageAt = Date.parse(row.last_visible_message_at)
    return {
        row, removal,
        discussion: worktreeDiscussionRequest(inventory.value, row, repositoryId.value),
        status: worktreeStatus(row, removal),
        activityAt: Date.parse(row.last_visible_chat_activity_at) || -Infinity,
        messageAt: Number.isFinite(messageAt) ? messageAt : null,
        warnings: worktreeWarningCodes(row),
    }
}))
const entries = computed(() => baseEntries.value.map(entry => {
    const storage = measurements.get(entry.row.path)
    return { ...entry, storage, eligible: previewExpired.value ? [] : eligibleDependencyFolders(entry.row, storage, entry.status) }
}))
const counts = computed(() => {
    const result = { all: baseEntries.value.length, ready: 0, review: 0, 'in-use': 0 }
    for (const { status } of baseEntries.value) result[status]++
    return result
})
const warningCounts = computed(() => {
    const countsByCode = new Map()
    for (const { status, warnings } of baseEntries.value) {
        if (filter.value !== 'all' && status !== filter.value) continue
        for (const code of warnings) countsByCode.set(code, (countsByCode.get(code) ?? 0) + 1)
    }
    return countsByCode
})
const warningOptions = computed(() => {
    const options = new Set(warningCounts.value.keys())
    if (warning.value) options.add(warning.value)
    return [...options].map(code => ({ code, label: blockerLabel(code), count: warningCounts.value.get(code) ?? 0 }))
        .sort((left, right) => left.label.localeCompare(right.label, locale.value))
})
const overview = computed(() => {
    const totals = { measured: 0, partial: 0, cached: 0, bytes: 0, max: 0, dependencies: 0, parts: { node: 0, python: 0, other: 0 } }
    for (const storage of measurements.values()) {
        if (storage?.bytes != null) {
            totals.measured++
            totals.bytes += storage.bytes
            totals.max = Math.max(totals.max, storage.bytes)
        }
        if (storage?.bytes != null && !storage.complete) totals.partial++
        if (storage?.bytes != null && storage.cached) totals.cached++
        if (storage) {
            totals.dependencies += storage.dependencyBytes
            for (const part of Object.keys(PARTS)) totals.parts[part] += storage.parts[part]
        }
    }
    return totals
})
const overviewSize = computed(() => {
    if (!overview.value.measured) return size(null)
    const measured = size(overview.value.bytes)
    if (overview.value.measured < counts.value.all || overview.value.partial) {
        return t('worktrees.manager.storage.atLeast', { size: measured })
    }
    return measured
})
const rows = computed(() => visibleWorktrees(entries.value, filter.value, search.value, sort.value, locale.value,
    selectedOnly.value ? selected : null, lockedOrder.value, warning.value))
const primaryBlocker = ({ row, status }) => {
    const blockers = row.blockers ?? []
    if (status === 'in-use') return blockers.find(code => ['active_agents', 'active_terminals', 'scheduled_work'].includes(code))
    return blockers.find(code => code !== 'ignored_files') ?? blockers[0]
}

const selectedItems = computed(() => entries.value.flatMap(({ row, eligible }) => {
    if (!selected.has(row.path)) return []
    const folders = eligible.filter(folder => selected.get(row.path).has(folder.path))
    if (!folders.length) return []
    return [{ path: row.path, branch: row.branch, commit: row.commit, identity: row.identity, folders }]
}))
const selectedTotals = computed(() => {
    let count = 0
    let bytes = 0
    for (const item of selectedItems.value) {
        count += item.folders.length
        for (const folder of item.folders) bytes += folder.bytes
    }
    return { count, bytes }
})
const matchingSelections = computed(() => {
    let canSelect = false
    let canDeselect = false
    for (const { row, eligible } of rows.value) {
        const folders = selected.get(row.path)
        canSelect ||= eligible.some(folder => !folders?.has(folder.path))
        canDeselect ||= eligible.some(folder => folders?.has(folder.path))
        if (canSelect && canDeselect) break
    }
    return { canSelect, canDeselect }
})
const tooManySelected = computed(() => selectedItems.value.length > CLEANUP_LIMIT)
const mutating = computed(() => operation.value === 'remove' || operation.value === 'clear')
const dialogLabel = computed(() => ({
    review: 'worktrees.manager.discuss.title',
    clear: 'worktrees.manager.cleanup.title',
    remove: 'worktrees.manager.confirmTitle',
})[confirmation.value?.kind] ?? 'worktrees.manager.confirmTitle')
const dialogAction = computed(() => ({
    review: 'worktrees.manager.discuss.openDraft',
    clear: 'worktrees.manager.cleanup.action',
    remove: 'worktrees.manager.remove',
})[confirmation.value?.kind] ?? 'worktrees.manager.remove')

function blockerLabel(code) {
    return t(WORKTREE_BLOCKERS.includes(code) ? `worktrees.manager.blocker.${code}` : 'worktrees.manager.blocker.unknown')
}

function folderReason(folder) {
    return FOLDER_REASONS.has(folder.reason) ? folder.reason : 'unknown'
}

function reviewUnavailable(entry) {
    if (trustUnavailable.value) return 'worktrees.manager.discuss.trustUnavailable'
    if (!inventory.value?.review_project_id) return 'worktrees.manager.discuss.mainUnavailable'
    if (!entry.discussion) return 'worktrees.manager.discuss.targetUnavailable'
    return ''
}

function formatCreator(actor) {
    if (actor === 'user' || actor === 'agent') return t(`worktrees.manager.creator.${actor}`)
    return t('common.labels.unknown')
}

function formatDate(value) {
    const time = Date.parse(value)
    return Number.isFinite(time) ? dateFormat.value.format(time) : t('worktrees.manager.unknownDate')
}

function sessionLocation(session, row) {
    const project_id = session.project_id ?? row.project_id
    return project_id && sessionRouteLocation({ id: session.id, project_id }, route)
}

function size(bytes) {
    return bytes == null ? t('common.labels.unknown') : formatSize(bytes, locale.value)
}

function measurementLabel(storage) {
    if (storage?.bytes == null) return t(!storage && scanning.value ? 'worktrees.manager.storage.measuring' : 'common.labels.unknown')
    if (!storage.complete) return t('worktrees.manager.storage.atLeast', { size: size(storage.bytes) })
    return size(storage.bytes)
}

function partWidth(part, denominator) {
    return denominator > 0 ? Math.min(100, 100 * part / denominator) + '%' : '0%'
}

function changeRepository(id) {
    if (id === repositoryId.value || operation.value || confirmation.value) return
    router.push({ name: 'worktrees', query: { ...route.query, project: id } })
}

function toggleDetails(path) {
    if (!expanded.value.delete(path)) expanded.value.add(path)
}

function holdRowOrder() {
    if (scanning.value && !lockedOrder.value && (sort.value === 'size' || sort.value === 'dependencies')) {
        lockedOrder.value = new Map(rows.value.map(({ row }, index) => [row.path, index]))
    }
}

function holdPointerRowOrder() {
    holdRowOrder()
    if (!lockedOrder.value || pointerOrdering) return
    const pointer = new AbortController()
    pointerOrdering = pointer
    const release = () => {
        pointer.abort()
        // The native click follows pointerup. Keep its row in place through activation.
        requestAnimationFrame(() => {
            if (pointerOrdering !== pointer) return
            pointerOrdering = null
            if (!inventoryList.value?.contains(document.activeElement)) lockedOrder.value = null
        })
    }
    window.addEventListener('pointerup', release, { signal: pointer.signal })
    window.addEventListener('pointercancel', release, { signal: pointer.signal })
}

function releaseRowFocus(event) {
    if (!pointerOrdering && !event.currentTarget.contains(event.relatedTarget)) lockedOrder.value = null
}

function toggleFolders(entry, paths, checked) {
    if (operation.value || confirmation.value) return
    const next = new Set(selected.get(entry.row.path))
    for (const folder of entry.eligible) {
        if (!paths.includes(folder.path)) continue
        if (checked) next.add(folder.path)
        else next.delete(folder.path)
    }
    if (next.size) selected.set(entry.row.path, next)
    else selected.delete(entry.row.path)
}

function selectMatchingFolders(checked) {
    if (operation.value || confirmation.value) return
    for (const entry of rows.value) {
        if (entry.eligible.length) toggleFolders(entry, entry.eligible.map(folder => folder.path), checked)
    }
}

function isInventory(data, projectId) {
    return data?.project_id === projectId && Array.isArray(data.worktrees)
        && data.worktrees.every(row => row && typeof row.path === 'string')
}

function expirePreview() {
    previewExpired.value = true
    selected.clear()
    selectedOnly.value = false
    if (confirmation.value?.kind === 'clear' && !operation.value) closeConfirmation()
}

function setScanTime(started) {
    scannedAt.value = started
    // Receipts last five minutes. A server-cached measurement can already
    // be 30 seconds old when this scan starts.
    previewDeadline = started + 270_000
    const remaining = previewDeadline - Date.now()
    if (remaining <= 0) expirePreview()
    else previewTimer = setTimeout(expirePreview, remaining)
}

function stopStorage() {
    clearTimeout(previewTimer)
    scannedAt.value = null
    previewExpired.value = false
    const previous = storageRequest
    storageRequest = null
    previous?.abort()
    scanning.value = false
    storageError.value = false
    measurements.clear()
    selected.clear()
    selectedOnly.value = false
    pointerOrdering?.abort()
    pointerOrdering = null
    lockedOrder.value = null
}

async function scanStorage(data, refresh) {
    stopStorage()
    const started = Date.now()
    const root = selectedPath.value
    setScanTime(started)
    if (!data.worktrees.length) {
        cache.save(data.project_id, { root, started, data, measurements: [] })
        return
    }
    if (!data.common_dir) return
    const request = new AbortController()
    storageRequest = request
    scanning.value = true
    const byPath = new Map(data.worktrees.map(row => [row.path, row]))
    try {
        const response = await apiFetch('/api/worktrees/storage/', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ project_id: data.project_id, common_dir: data.common_dir, refresh }),
            signal: request.signal,
        })
        if (!response.ok || !response.body) throw new Error('Worktree storage request failed')
        await readStorageStream(response.body, request.signal, records => {
            if (storageRequest !== request) return
            for (const record of records) {
                const storage = storageMeasurement(record, byPath)
                if (storage && !measurements.has(storage.path)) measurements.set(storage.path, storage)
            }
        })
    } catch {
        if (storageRequest === request) storageError.value = true
    } finally {
        if (storageRequest === request) {
            if (measurements.size !== data.worktrees.length) storageError.value = true
            if (!storageError.value) {
                cache.save(data.project_id, { root, started, data, measurements: [...measurements] })
            }
            storageRequest = null
            scanning.value = false
        }
    }
}

async function refreshInventory(refresh = false) {
    inventoryRequest?.abort()
    inventoryRequest = null
    stopStorage()
    inventory.value = null
    inventoryError.value = false
    trustUnavailable.value = false
    expanded.value.clear()
    const projectId = repositoryId.value
    loading.value = !!projectId
    if (!projectId) return

    const snapshot = !refresh && cache.get(projectId, selectedPath.value)
    // A newly hidden chat must not reappear through a cached list of titles.
    if (snapshot && !snapshot.data.worktrees.some(row =>
        row.visible_sessions?.some(session => store.sessions?.[session.id]?.hidden))) {
        inventory.value = snapshot.data
        for (const [path, storage] of snapshot.measurements) measurements.set(path, storage)
        setScanTime(snapshot.started)
        loading.value = false
        return
    }
    cache.invalidate(projectId)
    const request = new AbortController()
    inventoryRequest = request
    try {
        const query = new URLSearchParams({ project_id: projectId })
        const response = await apiFetch(`/api/worktrees/?${query}`, {
            signal: AbortSignal.any([request.signal, AbortSignal.timeout(20_000)]),
        })
        if (!response.ok) throw new Error('Worktree inventory failed')
        const data = await response.json()
        if (!isInventory(data, projectId)) throw new Error('Invalid worktree inventory')
        if (inventoryRequest === request) {
            inventory.value = data
            void scanStorage(data, refresh)
        }
    } catch {
        if (inventoryRequest === request) inventoryError.value = true
    } finally {
        if (inventoryRequest === request) {
            inventoryRequest = null
            loading.value = false
        }
    }
}

function openConfirmation(details, trigger) {
    if (loading.value || operation.value || confirmation.value) return
    confirmation.value = { ...details, trigger, revision: scopeRevision }
    dialog.value.open = true
}

function closeConfirmation() {
    if (dialog.value) dialog.value.open = false
}

function beforeConfirmationHide(event) {
    if (mutating.value) event.preventDefault()
}

function afterConfirmationHide() {
    const current = confirmation.value
    const trigger = current?.trigger
    confirmation.value = null
    if (current?.showResults && cleanupResult.value) cleanupResult.value.focus()
    else if (trigger?.isConnected && !trigger.disabled) trigger.focus()
    else if (repositoryId.value) refreshButton.value?.focus()
    else picker.value?.focus()
}

function currentPreview(request, revision) {
    return !disposed && route.name === 'worktrees' && scopeRevision === revision && repositoryId.value === request.project_id
}

async function confirmRemoval(request, revision) {
    cache.invalidate(request.project_id)
    operation.value = 'remove'
    let refreshed = null
    let error = ''
    try {
        const response = await apiFetch('/api/worktrees/remove/', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(request), signal: AbortSignal.timeout(30_000),
        })
        const result = await response.json().catch(() => null)
        if (response.ok) refreshed = result
        else {
            error = REMOVE_ERRORS[result?.code] ?? 'worktrees.manager.error.remove'
            refreshed = result?.inventory
        }
    } catch (failure) {
        error = failure.name === 'TimeoutError' ? 'worktrees.manager.error.timeout' : 'worktrees.manager.error.remove'
    } finally {
        cache.invalidate(request.project_id)
        operation.value = null
        if (!disposed) {
            if (currentPreview(request, revision)) {
                actionError.value = error
                removed.value = !error
                if (isInventory(refreshed, request.project_id)) {
                    inventory.value = refreshed
                    expanded.value.clear()
                    void scanStorage(refreshed, true)
                } else void refreshInventory(true)
            } else if (repositoryId.value === request.project_id) void refreshInventory(true)
            closeConfirmation()
        }
    }
}

function startReview(entry, event) {
    if (reviewUnavailable(entry)) return
    openConfirmation({ kind: 'review', entry, mainPath: inventory.value.main_path }, event.currentTarget)
}

async function discuss({ entry, mainPath, revision, trigger }) {
    const request = entry.discussion
    operation.value = 'discuss'
    actionError.value = ''
    removed.value = false
    closeConfirmation()
    try {
        const response = await apiFetch('/api/worktrees/discuss/', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(request), signal: AbortSignal.timeout(20_000),
        })
        const result = await response.json().catch(() => null)
        if (!currentPreview(request, revision)) return
        if (!response.ok) {
            if (DISCUSS_STALE_CODES.has(result?.code)) {
                actionError.value = 'worktrees.manager.discuss.changed'
                void refreshInventory(true)
            } else actionError.value = 'worktrees.manager.discuss.error'
            return
        }
        if (result?.project_id !== request.review_project_id || result.project?.id !== result.project_id
            || result.project.directory !== mainPath || result.project.archived || result.project.worktree_removed_at) {
            actionError.value = 'worktrees.manager.discuss.error'
            return
        }
        store.addProject(result.project)
        const trust = await ensureProjectTrust(result.project_id)
        if (!currentPreview(request, revision) || trust === false) return
        if (typeof trust?.state !== 'boolean') {
            trustUnavailable.value = true
            actionError.value = 'worktrees.manager.discuss.trustUnavailable'
            return
        }
        const id = store.createDraftSession(result.project_id, trust.state)
        store.setDraftMessage(id, worktreeDiscussionText(request, mainPath, entry.row.blockers ?? [],
            measurements.get(entry.row.path)))
        await router.push({ name: 'session', params: { projectId: result.project_id, sessionId: id } })
    } catch {
        if (currentPreview(request, revision)) actionError.value = 'worktrees.manager.discuss.error'
    } finally {
        operation.value = null
        if (currentPreview(request, revision) && !confirmation.value) {
            await nextTick()
            if (trigger?.isConnected && !trigger.disabled) trigger.focus()
            else refreshButton.value?.focus()
        }
    }
}

function startCleanup(event) {
    if (Date.now() >= previewDeadline) return expirePreview()
    if (!selectedTotals.value.count || tooManySelected.value) return
    const items = selectedItems.value
    const request = {
        project_id: repositoryId.value, common_dir: inventory.value.common_dir,
        items: items.map(({ folders, ...item }) => ({
            ...item, folders: folders.map(({ path, receipt }) => ({ path, receipt })),
        })),
    }
    openConfirmation({ kind: 'clear', items, request, bytes: selectedTotals.value.bytes }, event.currentTarget)
}

async function confirmCleanup({ items, request, revision }) {
    cache.invalidate(request.project_id)
    operation.value = 'clear'
    actionError.value = ''
    removed.value = false
    cleanupResults.value = []
    let outcomes = []
    try {
        const response = await apiFetch('/api/worktrees/clear-dependencies/', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(request),
        })
        const data = await response.json()
        if (response.ok && Array.isArray(data?.results)) outcomes = data.results
    } catch {
        // A lost response leaves completion uncertain. Refresh before another preview.
    } finally {
        cache.invalidate(request.project_id)
        operation.value = null
        if (!disposed) {
            if (currentPreview(request, revision)) {
                const byFolder = new Map(outcomes.filter(result => result && CLEAR_RESULTS.has(result.status))
                    .map(result => [JSON.stringify([result.path, result.folder]), result.status]))
                cleanupResults.value = items.flatMap(item => item.folders.map(folder => ({
                    path: item.path, folder: folder.path,
                    status: byFolder.get(JSON.stringify([item.path, folder.path])) ?? 'unreported',
                })))
                confirmation.value = { ...confirmation.value, showResults: true }
                void refreshInventory(true)
            } else if (repositoryId.value === request.project_id) void refreshInventory(true)
            closeConfirmation()
        }
    }
}

function confirmAction() {
    const current = confirmation.value
    if (!current || current.submitted || operation.value || current.revision !== scopeRevision) return
    if (current.kind === 'clear' && Date.now() >= previewDeadline) return expirePreview()
    confirmation.value = { ...current, submitted: true }
    if (current.kind === 'remove') void confirmRemoval(current.entry.removal, current.revision)
    if (current.kind === 'review') void discuss(current)
    if (current.kind === 'clear') void confirmCleanup(current)
}

function navigateRail(mode) {
    router.push({ name: mode === 'home' ? 'home' : mode === 'artifacts' ? 'projects-artifacts' : 'projects-all' })
}

function openInbox() {
    window.dispatchEvent(new CustomEvent('twicc:open-peer-inbox'))
}

watch([requestedId, repositories], ([requested, available]) => {
    const preferred = available.preferredId
    const isLinked = requested && choices.value.some(choice => choice.id === store.projects[requested]?.worktree_of)
    if (preferred && preferred !== requested && (!requested || isLinked)) {
        router.replace({ name: 'worktrees', query: { ...route.query, project: preferred } })
    }
}, { immediate: true })

watch([repositoryId, selectedPath], () => {
    scopeRevision++
    actionError.value = ''
    removed.value = false
    cleanupResults.value = []
    selectedOnly.value = false
    if (confirmation.value && !mutating.value) closeConfirmation()
    void refreshInventory()
}, { immediate: true, flush: 'sync' })

watch([filter, repositoryId], () => { warning.value = '' }, { flush: 'sync' })

onBeforeUnmount(() => {
    disposed = true
    const request = inventoryRequest
    inventoryRequest = null
    request?.abort()
    stopStorage()
})
</script>

<template>
    <div class="worktrees-page">
        <SidebarRail class="worktrees-rail" mode="worktrees" :peer-configured="peerConfigured" :inbox-count="peers.inboxCount"
            @home="navigateRail('home')" @select-mode="navigateRail" @new-session="createSession"
            @palette="openPalette" @inbox="openInbox" />
        <main class="worktrees-content">
            <header class="worktrees-header">
                <h1>{{ $t('worktrees.manager.title') }}</h1>
                <div class="worktrees-controls">
                    <wa-select ref="picker" class="worktrees-repository" size="small" :aria-label="$t('worktrees.manager.repository')"
                        :placeholder="$t('worktrees.manager.chooseRepository')" :value.prop="repositoryId"
                        :disabled="!choices.length || !!operation || !!confirmation" @change="changeRepository($event.target.value)">
                        <wa-option v-for="project in choices" :key="project.id" :value="project.id">
                            {{ project.name === project.path ? project.name : $t('worktrees.manager.repositoryOption', project) }}
                        </wa-option>
                    </wa-select>
                    <wa-button ref="refreshButton" class="worktrees-refresh" appearance="outlined" size="small" :aria-label="$t('worktrees.manager.refresh')"
                        :disabled="!repositoryId || loading || !!operation || !!confirmation" @click="refreshInventory(true)">
                        <wa-icon slot="start" name="arrows-rotate"></wa-icon><span>{{ $t('worktrees.manager.refresh') }}</span>
                    </wa-button>
                    <HelpIconButton help-key="worktrees" />
                </div>
            </header>

            <wa-callout v-if="actionError" class="worktrees-result" variant="danger" role="alert">{{ $t(actionError) }}</wa-callout>
            <p v-else-if="removed" class="worktrees-result" role="status">{{ $t('worktrees.manager.removed') }}</p>

            <section v-if="cleanupResults.length" ref="cleanupResult" class="worktrees-cleanup-results" tabindex="-1"
                aria-labelledby="worktrees-cleanup-results-title">
                <h2 id="worktrees-cleanup-results-title">{{ $t('worktrees.manager.cleanup.results') }}</h2>
                <p v-if="cleanupResults.some(result => result.status === 'unreported')" role="status">
                    {{ $t('worktrees.manager.cleanup.uncertain') }}
                </p>
                <ul class="worktrees-result-list">
                    <li v-for="result in cleanupResults" :key="JSON.stringify([result.path, result.folder])">
                        <code dir="ltr">{{ result.path }}/{{ result.folder }}</code>
                        <strong :data-result="result.status">{{ $t(`worktrees.manager.cleanup.result.${result.status}`) }}</strong>
                    </li>
                </ul>
            </section>

            <p v-if="loading || waitingForProjects" class="worktrees-loading" role="status">
                <wa-spinner></wa-spinner>{{ $t('common.status.loading') }}
            </p>
            <wa-callout v-else-if="inventoryError || store.didProjectsListFailToLoad && !choices.length"
                class="worktrees-error" variant="danger" role="alert">{{ $t('worktrees.manager.error.inventory') }}</wa-callout>
            <p v-else-if="!choices.length" class="worktrees-empty">{{ $t('worktrees.manager.noRepositories') }}</p>
            <p v-else-if="!repositoryId && requestedId" class="worktrees-empty">{{ $t('worktrees.manager.repositoryUnavailable') }}</p>
            <section v-else-if="inventory" class="worktrees-inventory" :aria-label="$t('worktrees.manager.title')">
                <div class="worktrees-overview">
                    <div class="worktrees-overview-line">
                        <div class="worktrees-measured">
                            <strong>{{ overviewSize }}</strong>
                            <span>{{ $t('worktrees.manager.storage.checkoutCount', { count: n(counts.all) }, counts.all) }}</span>
                        </div>
                        <span v-if="overview.measured || overview.dependencies" class="worktrees-dependencies">
                            {{ $t('worktrees.manager.storage.dependencies', { size: size(overview.dependencies) }) }}
                        </span>
                    </div>
                    <div class="worktree-bar worktree-overview-bar" aria-hidden="true">
                        <span v-for="(_, part) in PARTS" :key="part" :data-part="part"
                            :style="{ width: partWidth(overview.parts[part], overview.parts.node + overview.parts.python + overview.parts.other) }"></span>
                    </div>
                    <ul class="worktrees-legend">
                        <li v-for="(label, part) in PARTS" :key="part">
                            <span class="worktree-dot" :data-part="part" aria-hidden="true"></span>
                            {{ $t(label) }}
                            <strong v-if="overview.measured || overview.parts[part]">{{ size(overview.parts[part]) }}</strong>
                        </li>
                    </ul>
                    <p v-if="inventory.main_path" class="worktree-main-path">
                        {{ $t('worktrees.manager.discuss.mainPath') }} <code dir="ltr">{{ inventory.main_path }}</code>
                    </p>
                    <div class="worktrees-scan-state" role="status">
                        <span v-if="scanning" class="worktrees-loading">
                            <wa-spinner></wa-spinner>{{ $t('worktrees.manager.storage.scanning', { measured: n(measurements.size), total: n(counts.all) }) }}
                        </span>
                        <span v-else-if="storageError">{{ $t('worktrees.manager.storage.error') }}</span>
                        <span v-else-if="scannedAt">{{ $t('worktrees.manager.scannedAt', { time: dateFormat.format(scannedAt) }) }}</span>
                        <span v-if="previewExpired && overview.dependencies">{{ $t('worktrees.manager.rescanRequired') }}</span>
                        <span v-if="counts.all > overview.measured && !scanning">
                            {{ $t('worktrees.manager.storage.unknownCount', { count: n(counts.all - overview.measured) }, counts.all - overview.measured) }}
                        </span>
                        <span v-if="overview.partial">{{ $t('worktrees.manager.storage.partialCount', { count: n(overview.partial) }, overview.partial) }}</span>
                        <span v-if="overview.cached">{{ $t('worktrees.manager.storage.cachedCount', { count: n(overview.cached) }, overview.cached) }}</span>
                    </div>
                </div>

                <div class="worktrees-toolbar">
                    <div class="worktrees-filters" role="group" :aria-label="$t('worktrees.manager.filter.label')">
                        <button v-for="(label, value) in FILTERS" :key="value" type="button" :data-worktree-filter="value"
                            :aria-pressed="filter === value" @click="filter = value">
                            {{ $t(label) }} <span>{{ n(counts[value]) }}</span>
                        </button>
                    </div>
                    <div class="worktrees-query">
                        <wa-input class="worktrees-search" type="search" size="small" :aria-label="$t('worktrees.manager.search')"
                            :placeholder="$t('worktrees.manager.search')" :value.prop="search" @input="search = $event.target.value">
                            <wa-icon slot="start" name="magnifying-glass" />
                        </wa-input>
                        <wa-select class="worktrees-filter-select" size="small" :aria-label="$t('worktrees.manager.filter.label')"
                            :value.prop="filter" @change="filter = $event.target.value">
                            <wa-option v-for="(label, value) in FILTERS" :key="value" :value="value">
                                {{ $t(label) }} ({{ n(counts[value]) }})
                            </wa-option>
                        </wa-select>
                        <wa-select class="worktrees-sort" size="small" :aria-label="$t('worktrees.manager.sort.label')"
                            :value.prop="sort" @change="sort = $event.target.value">
                            <wa-option value="size">{{ $t('worktrees.manager.sort.size') }}</wa-option>
                            <wa-option value="dependencies">{{ $t('worktrees.manager.sort.dependencies') }}</wa-option>
                            <wa-option value="branch">{{ $t('worktrees.manager.sort.branch') }}</wa-option>
                            <wa-option value="status">{{ $t('worktrees.manager.sort.status') }}</wa-option>
                            <wa-option value="activity">{{ $t('worktrees.manager.lastActivity') }}</wa-option>
                            <wa-option value="message">{{ $t('worktrees.manager.sort.message') }}</wa-option>
                        </wa-select>
                        <wa-select class="worktrees-warning-filter" size="small" :aria-label="$t('worktrees.manager.filter.warning')"
                            :value.prop="warning || 'all'" @change="warning = $event.target.value === 'all' ? '' : $event.target.value">
                            <wa-option value="all">{{ $t('worktrees.manager.filter.allWarnings') }}</wa-option>
                            <wa-option v-for="option in warningOptions" :key="option.code" :value="option.code">
                                {{ option.label }} ({{ n(option.count) }})
                            </wa-option>
                        </wa-select>
                        <div class="worktrees-selection-tools">
                            <wa-button class="worktrees-select-all" appearance="outlined" size="small"
                                :disabled="!matchingSelections.canSelect || !!operation || !!confirmation" @click="selectMatchingFolders(true)">
                                {{ $t('worktrees.manager.cleanup.selectAll') }}
                            </wa-button>
                            <wa-button class="worktrees-deselect-all" appearance="outlined" size="small"
                                :disabled="!matchingSelections.canDeselect || !!operation || !!confirmation" @click="selectMatchingFolders(false)">
                                {{ $t('worktrees.manager.cleanup.deselectAll') }}
                            </wa-button>
                            <button class="worktrees-selected-only" type="button" :aria-pressed="selectedOnly"
                                :data-has-selection="!!selectedTotals.count" @click="selectedOnly = !selectedOnly">
                                {{ $t('worktrees.manager.cleanup.selectedOnly') }}
                            </button>
                        </div>
                    </div>
                </div>

                <p v-if="!entries.length" class="worktrees-empty">{{ $t('worktrees.manager.empty') }}</p>
                <p v-else-if="!rows.length" class="worktrees-empty" role="status">{{ $t('worktrees.manager.noMatches') }}</p>
                <ul v-else ref="inventoryList" class="worktree-inventory" @focusin="holdRowOrder" @focusout="releaseRowFocus"
                    @pointerdown.capture="holdPointerRowOrder">
                    <li v-for="entry in rows" :key="entry.row.path" class="worktree-row" :data-status="entry.status"
                        :data-selected="!!selected.get(entry.row.path)?.size">
                        <div class="worktree-grid">
                            <input v-if="entry.eligible.length" class="worktree-select" type="checkbox"
                                :checked="selected.get(entry.row.path)?.size === entry.eligible.length"
                                :indeterminate.prop="!!selected.get(entry.row.path)?.size && selected.get(entry.row.path).size < entry.eligible.length"
                                :disabled="!!operation || !!confirmation"
                                :aria-label="$t('worktrees.manager.cleanup.selectCheckout', { checkout: entry.row.branch ?? entry.row.path })"
                                @change="toggleFolders(entry, entry.eligible.map(folder => folder.path), $event.target.checked)">
                            <div class="worktree-identity">
                                <h2>
                                    <button class="worktree-details-toggle" type="button" :aria-expanded="expanded.has(entry.row.path)"
                                        @click="toggleDetails(entry.row.path)">
                                        <span class="worktree-disclosure" aria-hidden="true"></span>
                                        <bdi v-if="entry.row.branch" dir="ltr">{{ entry.row.branch }}</bdi>
                                        <span v-else-if="entry.row.detached">{{ $t('worktrees.manager.detached', { commit: entry.row.commit || $t('common.labels.unknown') }) }}</span>
                                        <span v-else>{{ $t('common.labels.unknown') }}</span>
                                    </button>
                                </h2>
                                <p class="worktree-meta">
                                    {{ $t(FILTERS[entry.status]) }}
                                    <template v-if="primaryBlocker(entry) || entry.status !== 'ready' && entry.status !== 'in-use'">
                                        · {{ blockerLabel(primaryBlocker(entry)) }}
                                    </template>
                                    <template v-if="entry.row.archived"> · {{ $t('common.status.archived') }}</template>
                                </p>
                            </div>
                            <div class="worktree-bar worktree-row-bar" aria-hidden="true">
                                <template v-if="entry.storage?.bytes != null">
                                    <span v-for="(_, part) in PARTS" :key="part" :data-part="part"
                                        :style="{ width: partWidth(entry.storage.parts[part], overview.max) }"></span>
                                </template>
                            </div>
                            <div class="worktree-size">
                                <strong>{{ measurementLabel(entry.storage) }}</strong>
                                <small v-if="entry.storage?.cached">{{ $t('worktrees.manager.storage.cached') }}</small>
                            </div>
                            <p class="worktree-last-message">
                                <span>{{ $t('worktrees.manager.lastMessage') }}</span>
                                <time v-if="entry.messageAt !== null" :datetime="entry.row.last_visible_message_at">
                                    {{ dateFormat.format(entry.messageAt) }}
                                </time>
                                <span v-else :aria-label="$t('common.labels.unknown')">—</span>
                            </p>
                            <div class="worktree-actions">
                                <wa-button class="worktree-discuss" appearance="outlined" size="small"
                                    :disabled="!!reviewUnavailable(entry) || !!operation || !!confirmation"
                                    @click="startReview(entry, $event)">{{ $t('worktrees.manager.discuss.action') }}</wa-button>
                                <wa-button v-if="entry.removal" class="worktree-remove" appearance="outlined" variant="danger" size="small"
                                    :disabled="!!operation || !!confirmation" :aria-label="$t('worktrees.manager.removeSpecific', { branch: entry.row.branch })"
                                    @click="openConfirmation({ kind: 'remove', entry }, $event.currentTarget)">{{ $t('worktrees.manager.remove') }}</wa-button>
                                <small v-if="reviewUnavailable(entry)" class="worktree-review-unavailable">{{ $t(reviewUnavailable(entry)) }}</small>
                            </div>
                        </div>

                        <div v-if="expanded.has(entry.row.path)" class="worktree-detail">
                            <p class="worktree-path"><code dir="ltr">{{ entry.row.path }}</code></p>
                            <p class="worktree-meta">
                                <span v-if="entry.row.project_name">{{ entry.row.project_name }} · </span>
                                {{ $t(entry.row.archived ? 'common.status.archived' : entry.row.project_id ? 'worktrees.manager.projectActive' : 'worktrees.manager.projectUnregistered') }}
                                · {{ $t('worktrees.manager.creation', { date: formatDate(entry.row.created_at), creator: formatCreator(entry.row.created_by) }) }}
                            </p>
                            <p v-if="entry.row.commit" class="worktree-meta">
                                {{ $t('worktrees.manager.commit') }} <code dir="ltr">{{ entry.row.commit }}</code>
                            </p>
                            <ul v-if="entry.storage?.bytes != null || entry.storage?.folders.length" class="worktree-folders">
                                <li v-for="folder in entry.storage.folders" :key="folder.path">
                                    <label v-if="entry.eligible.includes(folder)" class="worktree-folder-label">
                                        <input class="worktree-folder-select" type="checkbox"
                                            :checked="!!selected.get(entry.row.path)?.has(folder.path)" :disabled="!!operation || !!confirmation"
                                            @change="toggleFolders(entry, [folder.path], $event.target.checked)">
                                        <code dir="ltr">{{ folder.path }}</code>
                                    </label>
                                    <span v-else>
                                        <code dir="ltr">{{ folder.path }}</code>
                                        <small v-if="previewExpired && folder.receipt">{{ $t('worktrees.manager.rescanRequired') }}</small>
                                        <small v-else>{{ $t(`worktrees.manager.cleanup.reason.${folderReason(folder)}`) }}</small>
                                    </span>
                                    <strong>{{ size(folder.bytes) }}</strong>
                                </li>
                                <li v-if="entry.storage.bytes != null">
                                    <span>{{ $t(PARTS.other) }}</span>
                                    <strong>{{ size(entry.storage.parts.other) }}</strong>
                                </li>
                            </ul>
                            <div class="worktree-activity">
                                <RouterLink v-if="entry.row.project_id && entry.row.visible_chat_count > 0"
                                    :to="{ name: 'project', params: { projectId: entry.row.project_id } }">
                                    {{ $t('worktrees.manager.chats', { count: n(entry.row.visible_chat_count) }, entry.row.visible_chat_count) }}
                                </RouterLink>
                                <span v-else>{{ $t('worktrees.manager.chats', { count: n(entry.row.visible_chat_count ?? 0) }, entry.row.visible_chat_count ?? 0) }}</span>
                                · {{ $t('worktrees.manager.activity', { count: n(entry.row.activity_count ?? 0) }) }}
                                · {{ $t('worktrees.manager.lastActivityValue', { date: formatDate(entry.row.last_visible_chat_activity_at) }) }}
                            </div>
                            <ul v-if="entry.row.visible_sessions?.length" class="worktree-session-list">
                                <li v-for="session in entry.row.visible_sessions" :key="session.id">
                                    <RouterLink v-if="sessionLocation(session, entry.row)" :to="sessionLocation(session, entry.row)">
                                        {{ session.title || $t('session.title.untitled') }}
                                    </RouterLink>
                                    <span v-else>{{ session.title || $t('session.title.untitled') }}</span>
                                </li>
                            </ul>
                            <ul v-if="entry.row.blockers?.length" class="worktree-blockers">
                                <li v-for="code in entry.row.blockers" :key="code">{{ blockerLabel(code) }}</li>
                            </ul>
                            <WorktreeDiagnostics :row="entry.row" />
                        </div>
                    </li>
                </ul>
                <footer v-if="entries.length" class="worktrees-footer" :data-has-selection="!!selectedTotals.count">
                    <span role="status">
                        <template v-if="tooManySelected">
                            {{ $t('worktrees.manager.cleanup.limit', { count: n(CLEANUP_LIMIT) }) }}
                        </template>
                        <template v-else-if="selectedTotals.count">
                            {{ $t('worktrees.manager.cleanup.selection', { count: n(selectedTotals.count), size: size(selectedTotals.bytes) }, selectedTotals.count) }}
                        </template>
                        <template v-else>{{ $t('worktrees.manager.cleanup.selectHint') }}</template>
                    </span>
                    <wa-button class="worktrees-preview-cleanup" appearance="outlined" size="small" variant="brand"
                        :disabled="!selectedTotals.count || tooManySelected || !!operation || !!confirmation" @click="startCleanup">
                        {{ $t('worktrees.manager.cleanup.preview') }}
                    </wa-button>
                </footer>
            </section>
        </main>

        <wa-dialog ref="dialog" class="worktrees-confirm-dialog" :label="$t(dialogLabel)"
            @wa-after-show.self="cancelButton?.focus()" @wa-hide.self="beforeConfirmationHide" @wa-after-hide.self="afterConfirmationHide">
            <div v-if="confirmation" class="worktree-confirmation">
                <template v-if="confirmation.kind === 'clear'">
                    <p>{{ $t('worktrees.manager.cleanup.estimate', { size: size(confirmation.bytes) }) }}</p>
                    <p>{{ $t('worktrees.manager.cleanup.effect') }}</p>
                    <p>{{ $t('worktrees.manager.confirmExternal') }}</p>
                    <ul class="worktrees-preview-list">
                        <li v-for="item in confirmation.items" :key="item.path">
                            <strong>{{ item.branch ?? $t('worktrees.manager.detached', { commit: item.commit }) }}</strong>
                            <ul>
                                <li v-for="folder in item.folders" :key="folder.path">
                                    <code dir="ltr">{{ item.path }}/{{ folder.path }}</code>
                                    <strong>{{ size(folder.bytes) }}</strong>
                                </li>
                            </ul>
                        </li>
                    </ul>
                </template>
                <template v-else>
                    <p>{{ $t(confirmation.kind === 'review' ? 'worktrees.manager.discuss.effect' : 'worktrees.manager.confirmEffect') }}</p>
                    <dl class="worktree-confirm-target">
                        <template v-if="confirmation.kind === 'review'">
                            <dt>{{ $t('worktrees.manager.discuss.mainPath') }}</dt>
                            <dd><code dir="ltr">{{ confirmation.mainPath }}</code></dd>
                        </template>
                        <dt>{{ $t('project.worktrees.pathLabel') }}</dt>
                        <dd><code dir="ltr">{{ confirmation.entry.row.path }}</code></dd>
                        <dt>{{ $t('git.test.branch') }}</dt>
                        <dd><code dir="ltr">{{ confirmation.entry.row.branch ?? confirmation.entry.row.commit }}</code></dd>
                    </dl>
                    <p v-if="confirmation.kind === 'remove'">{{ $t('worktrees.manager.confirmExternal') }}</p>
                </template>
            </div>
            <wa-button ref="cancelButton" slot="footer" class="worktree-confirm-cancel" appearance="outlined"
                :disabled="mutating" @click="closeConfirmation">{{ $t('common.actions.cancel') }}</wa-button>
            <wa-button slot="footer" :class="`worktree-confirm-${confirmation?.kind ?? 'remove'}`"
                :variant="confirmation?.kind === 'review' ? 'brand' : 'danger'" :loading="mutating"
                :disabled="!!operation || !!confirmation?.submitted" @click="confirmAction">{{ $t(dialogAction) }}</wa-button>
        </wa-dialog>
    </div>
</template>

<style scoped>
.worktrees-page {
    min-height: 100dvh;
    padding-inline-start: var(--rail-width);
}
.worktrees-page > .worktrees-rail {
    position: fixed;
    inset-block: 0;
    inset-inline-start: 0;
    height: 100dvh;
}
.worktrees-content {
    --worktrees-line: var(--wa-color-surface-border);
    --worktrees-node: light-dark(#007689, #36c5d8);
    --worktrees-python: light-dark(#544fc1, #9c9bff);
    --worktrees-other: light-dark(#9aabb4, #5e7d89);
    --worktrees-padding: clamp(var(--wa-space-s), 2vw, var(--wa-space-l));
    max-inline-size: 77rem;
    margin-inline: auto;
    padding: var(--worktrees-padding);
    font-variant-numeric: tabular-nums;
}
.worktrees-header,
.worktrees-controls,
.worktrees-loading,
.worktrees-filters,
.worktrees-query,
.worktrees-selection-tools,
.worktrees-overview-line,
.worktrees-measured,
.worktrees-legend,
.worktrees-scan-state,
.worktrees-footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wa-space-s);
}
.worktrees-header {
    padding-block-end: var(--wa-space-m);
    align-items: end;
    justify-content: space-between;
}
.worktrees-header h1 {
    margin: 0;
    font-size: var(--wa-font-size-2xl);
}
.worktrees-controls {
    flex: 0 1 34rem;
    align-items: end;
}
.worktrees-repository,
.worktrees-search,
.worktrees-sort,
.worktrees-warning-filter {
    min-inline-size: 0;
    max-inline-size: 100%;
}
.worktrees-repository {
    flex: 1 1 16rem;
}
.worktrees-repository::part(display-input) {
    text-overflow: ellipsis;
}
.worktrees-inventory,
.worktrees-cleanup-results {
    border: 1px solid var(--worktrees-line);
    border-radius: var(--wa-border-radius-m);
    background: var(--wa-color-surface-default);
}
.worktrees-result,
.worktrees-cleanup-results {
    margin-block: 0 var(--wa-space-m);
}
.worktrees-cleanup-results,
.worktrees-overview,
.worktrees-toolbar,
.worktrees-empty,
.worktree-row,
.worktrees-footer {
    padding: var(--wa-space-s) var(--worktrees-padding);
}
.worktrees-overview-line {
    justify-content: space-between;
}
.worktrees-measured {
    gap: var(--wa-space-xs) var(--wa-space-s);
    align-items: baseline;
}
.worktrees-measured strong {
    font-size: var(--wa-font-size-2xl);
}
.worktrees-dependencies {
    font-weight: var(--wa-font-weight-semibold);
}
.worktree-bar {
    display: flex;
    min-inline-size: 0;
    block-size: .43rem;
    border-radius: var(--wa-border-radius-s);
    overflow: hidden;
    background: color-mix(in srgb, var(--worktrees-line) 50%, transparent);
}
.worktree-overview-bar {
    block-size: .75rem;
    margin-block: var(--wa-space-xs);
}
.worktree-bar > span {
    flex-shrink: 0;
}
.worktree-dot,
.worktree-bar span {
    background: var(--worktree-part-color);
}
[data-part='node'] { --worktree-part-color: var(--worktrees-node); }
[data-part='python'] { --worktree-part-color: var(--worktrees-python); }
[data-part='other'] { --worktree-part-color: var(--worktrees-other); }
.worktrees-legend,
.worktree-inventory,
.worktree-folders,
.worktrees-result-list,
.worktrees-preview-list,
.worktrees-preview-list ul {
    margin: 0;
    padding: 0;
    list-style: none;
}
.worktrees-legend {
    gap: var(--wa-space-2xs) var(--wa-space-m);
}
.worktrees-legend li {
    display: inline-flex;
    gap: var(--wa-space-2xs);
    align-items: center;
}
.worktree-dot {
    inline-size: .56rem;
    block-size: .56rem;
}
.worktree-main-path {
    margin: var(--wa-space-xs) 0 0;
}
.worktree-meta,
.worktree-main-path,
.worktrees-scan-state,
.worktrees-legend,
.worktree-size small,
.worktree-review-unavailable {
    color: var(--wa-color-text-quiet);
    font-size: var(--wa-font-size-s);
}
.worktrees-scan-state {
    gap: var(--wa-space-2xs) var(--wa-space-m);
    min-block-size: 1lh;
    margin-block-start: var(--wa-space-2xs);
}
.worktrees-toolbar {
    display: grid;
    gap: var(--wa-space-xs);
    border-block: 1px solid var(--worktrees-line);
}
.worktrees-filters,
.worktrees-query,
.worktrees-selection-tools {
    gap: var(--wa-space-xs);
}
.worktrees-search {
    flex: 1 1 12rem;
}
.worktrees-sort,
.worktrees-warning-filter {
    flex: 0 1 14rem;
}
.worktrees-warning-filter::part(display-input) {
    text-overflow: ellipsis;
}
.worktrees-filters button,
.worktrees-selected-only {
    border: 1px solid var(--worktrees-line);
    border-radius: var(--wa-border-radius-s);
    padding: var(--wa-space-2xs) var(--wa-space-s);
    color: var(--wa-color-text-normal);
    background: var(--wa-color-surface-default);
    font: inherit;
    font-size: var(--wa-font-size-s);
    cursor: pointer;
}
.worktrees-selected-only {
    min-block-size: 2rem;
}
.worktrees-filters button[aria-pressed='true'],
.worktrees-selected-only[aria-pressed='true'] {
    color: var(--wa-color-brand-on-quiet);
    background: var(--wa-color-brand-fill-quiet);
    border-color: var(--wa-color-brand-border-normal);
}
.worktrees-filters button > span {
    margin-inline-start: var(--wa-space-2xs);
}
.worktrees-inventory .worktrees-empty {
    margin: 0;
}
.worktree-row,
.worktrees-result-list li {
    overflow-wrap: anywhere;
}
.worktree-row + .worktree-row,
.worktrees-preview-list > li:not(:first-child),
.worktrees-footer {
    border-block-start: 1px solid var(--worktrees-line);
}
.worktree-row[data-selected='true'] {
    background: color-mix(in srgb, var(--worktrees-node) 8%, transparent);
}
.worktree-grid {
    display: grid;
    grid-template-columns: 1rem minmax(7rem, 1.35fr) minmax(4rem, 1fr) 7.5rem 9rem 11rem;
    grid-template-areas: 'check identity bar size message actions';
    align-items: center;
    gap: var(--wa-space-xs) var(--wa-space-s);
}
.worktree-select { grid-area: check; }
.worktree-identity { grid-area: identity; }
.worktree-row-bar { grid-area: bar; }
.worktree-size { grid-area: size; }
.worktree-last-message { grid-area: message; }
.worktree-actions { grid-area: actions; }
.worktree-row :is(h2, p) {
    margin: 0;
}
.worktree-row h2,
.worktrees-cleanup-results h2 {
    font-size: var(--wa-font-size-m);
}
.worktree-details-toggle {
    display: flex;
    gap: var(--wa-space-xs);
    align-items: baseline;
    text-align: start;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
    padding: var(--wa-space-2xs) 0;
    min-block-size: 2rem;
}
.worktree-details-toggle:hover {
    color: var(--wa-color-brand-on-quiet);
}
.worktree-disclosure {
    flex: none;
    inline-size: .45em;
    block-size: .45em;
    border-inline-end: .11em solid currentColor;
    border-block-end: .11em solid currentColor;
    transform: rotate(-45deg);
}
.worktree-details-toggle[aria-expanded='true'] .worktree-disclosure {
    transform: rotate(45deg);
}
.worktree-size {
    text-align: end;
    min-inline-size: 0;
}
.worktree-size small {
    display: block;
}
.worktree-last-message {
    display: grid;
    color: var(--wa-color-text-quiet);
    font-size: var(--wa-font-size-s);
}
.worktree-last-message time {
    color: var(--wa-color-text-normal);
}
.worktree-actions {
    display: flex;
    flex-direction: column;
    align-items: end;
    gap: var(--wa-space-2xs);
    max-inline-size: 19rem;
}
.worktree-review-unavailable {
    text-align: end;
}
.worktree-actions wa-button {
    max-inline-size: 100%;
}
.worktree-actions wa-button::part(label) {
    white-space: normal;
}
.worktree-folder-label {
    display: inline-flex;
    align-items: center;
    gap: var(--wa-space-s);
    padding-block: var(--wa-space-2xs);
    min-block-size: 1.85rem;
    cursor: pointer;
}
.worktree-select,
.worktree-folder-label input {
    inline-size: 1rem;
    block-size: 1rem;
    margin: 0;
    accent-color: var(--worktrees-node);
    cursor: pointer;
    flex-shrink: 0;
}
.worktree-detail {
    margin: var(--wa-space-xs) 0 0 calc(1rem + var(--wa-space-s));
    padding-block-start: var(--wa-space-xs);
    border-block-start: 1px solid var(--worktrees-line);
    overflow-wrap: anywhere;
}
.worktree-detail code,
.worktree-main-path code,
.worktree-confirmation code,
.worktrees-result-list code {
    overflow-wrap: anywhere;
    white-space: pre-wrap;
}
.worktree-folders,
.worktree-activity,
.worktree-blockers,
.worktree-session-list {
    margin-block: var(--wa-space-xs);
}
.worktree-blockers,
.worktree-session-list {
    padding-inline-start: var(--wa-space-l);
}
.worktree-folders,
.worktree-activity,
.worktree-blockers {
    font-size: var(--wa-font-size-s);
}
.worktree-folders li,
.worktrees-preview-list ul > li,
.worktrees-result-list li {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: var(--wa-space-xs) var(--wa-space-m);
    padding-block: var(--wa-space-2xs);
}
.worktree-folders > li:not(:first-child),
.worktrees-result-list > li:not(:first-child) {
    border-block-start: 1px solid var(--worktrees-line);
}
.worktree-folders small {
    display: block;
    color: var(--wa-color-text-quiet);
}
.worktree-folders li > strong,
.worktrees-preview-list ul > li > strong {
    flex-shrink: 0;
}
.worktrees-footer {
    position: sticky;
    z-index: 1;
    inset-block-end: 0;
    justify-content: space-between;
    background: var(--wa-color-surface-default);
    border-end-start-radius: inherit;
    border-end-end-radius: inherit;
    font-size: var(--wa-font-size-s);
}
.worktrees-confirm-dialog {
    --width: min(35rem, calc(100dvw - 2rem));
}
.worktree-confirmation p {
    margin-block: 0 var(--wa-space-s);
}
.worktree-confirm-target {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: var(--wa-space-2xs) var(--wa-space-s);
}
.worktree-confirm-target dd {
    margin: 0;
    min-inline-size: 0;
}
.worktrees-preview-list {
    margin-block: var(--wa-space-m);
}
.worktrees-preview-list > li {
    padding-block: var(--wa-space-xs);
}
.worktrees-result-list strong[data-result='cleared'] {
    color: var(--wa-color-success-on-quiet);
}
.worktrees-result-list strong:not([data-result='cleared']) {
    color: var(--wa-color-warning-on-quiet);
}
.worktrees-filter-select { display: none; }
@media (width < 63rem) {
    .worktree-grid {
        grid-template-columns: 1rem minmax(0, 1fr) 7rem;
        grid-template-areas:
            'check identity size'
            '. bar bar'
            '. message message'
            '. actions actions';
    }
    .worktree-last-message {
        display: flex;
        flex-wrap: wrap;
        gap: 0 var(--wa-space-xs);
    }
    .worktree-actions {
        flex-direction: row;
        flex-wrap: wrap;
        justify-content: start;
        max-inline-size: 100%;
    }
    .worktree-review-unavailable {
        text-align: start;
    }
}
@media (width < 37rem) {
    .worktrees-header {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto auto;
        gap: var(--wa-space-xs);
        align-items: center;
        padding-block-end: var(--wa-space-xs);
    }
    .worktrees-controls {
        display: contents;
    }
    .worktrees-repository {
        grid-area: 2 / 1 / 3 / -1;
    }
    .worktrees-refresh wa-icon {
        display: none;
    }
    .worktrees-filters { display: none; }
    .worktrees-filter-select {
        display: block;
        min-inline-size: 0;
    }
    .worktrees-overview-line {
        gap: 0 var(--wa-space-xs);
    }
    .worktrees-overview,
    .worktrees-toolbar,
    .worktree-row {
        padding-block: var(--wa-space-xs);
    }
    .worktrees-measured strong { font-size: var(--wa-font-size-xl); }
    .worktrees-dependencies,
    .worktrees-measured > span { font-size: var(--wa-font-size-s); }
    .worktree-main-path,
    .worktrees-legend strong { display: none; }
    .worktrees-scan-state:empty { display: none; }
    .worktrees-query {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        align-items: stretch;
    }
    .worktrees-search,
    .worktrees-warning-filter,
    .worktrees-selection-tools {
        grid-column: 1 / -1;
    }
    .worktrees-selected-only[data-has-selection='false'][aria-pressed='false'] { display: none; }
    .worktree-grid {
        grid-template-columns: 1rem minmax(0, 1fr) minmax(0, max-content);
    }
    .worktree-size {
        max-inline-size: 7em;
        font-size: var(--wa-font-size-s);
    }
    .worktree-detail {
        margin-inline-start: 0;
    }
    .worktree-confirm-target {
        grid-template-columns: minmax(0, 1fr);
    }
    .worktree-confirm-target dt:not(:first-child) {
        margin-block-start: var(--wa-space-2xs);
    }
    .worktrees-footer {
        gap: var(--wa-space-2xs) var(--wa-space-s);
    }
    .worktrees-footer[data-has-selection='false'] { position: static; }
    .worktrees-result-list li { display: grid; }
}
@media (width <= 400px) {
    .worktrees-query {
        grid-template-columns: minmax(0, 1fr);
    }
}
</style>
