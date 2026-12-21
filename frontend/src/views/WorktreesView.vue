<script setup>
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useCommandRegistry } from '../composables/useCommandRegistry'
import { useNewSessionCreation } from '../composables/useNewSessionCreation'
import { usePeerSystemConfigured } from '../composables/usePeerSystemConfigured'
import { ensureProjectTrust } from '../composables/useTrustGate'
import { useDataStore } from '../stores/data'
import { usePeersStore } from '../stores/peers'
import { apiFetch } from '../utils/api'
import {
    visibleWorktrees, worktreeDiscussionRequest, worktreeDiscussionText, worktreeRemovalRequest,
    worktreeRepositories, worktreeStatus, WORKTREE_BLOCKERS,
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
const inventory = shallowRef(null)
const confirmation = shallowRef(null)
const operation = ref(null)
const loading = ref(false)
const inventoryError = ref('')
const actionError = ref('')
const removed = ref(false)
const filter = ref('all')
const search = ref('')
const sort = ref('status')
const expanded = ref(new Set())
let inventoryRequest = null
let scopeRevision = 0
let disposed = false
let afterConfirmation = null

const FILTERS = {
    all: 'worktrees.manager.filter.all',
    ready: 'worktrees.manager.ready',
    review: 'worktrees.manager.review',
    'in-use': 'worktrees.manager.filter.inUse',
}
const REMOVE_ERRORS = {
    invalid_path: 'worktrees.manager.error.changed',
    worktree_changed: 'worktrees.manager.error.changed',
    blocked: 'worktrees.manager.error.blocked',
    remove_timeout: 'worktrees.manager.error.timeout',
}
const DISCUSS_STALE_CODES = new Set(['worktree_changed', 'ambiguous_project', 'checkout_unavailable'])

const requestedId = computed(() => typeof route.query.project === 'string' ? route.query.project : '')
const repositories = computed(() => worktreeRepositories(store.projects, requestedId.value))
const choices = computed(() => repositories.value.repositories.map(project => ({
    id: project.id, name: store.getProjectDisplayName(project.id), path: project.git_root,
})).sort((left, right) => left.name.localeCompare(right.name, locale.value) || left.path.localeCompare(right.path)))
const repositoryId = computed(() => choices.value.some(choice => choice.id === requestedId.value) ? requestedId.value : '')
const selectedPath = computed(() => choices.value.find(choice => choice.id === repositoryId.value)?.path)
const waitingForProjects = computed(() => !choices.value.length && !store.projectsLoaded && !store.didProjectsListFailToLoad)
const dateFormat = computed(() => new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short' }))
const entries = computed(() => (inventory.value?.worktrees ?? []).map((row, index) => {
    const removal = worktreeRemovalRequest(inventory.value, row, repositoryId.value)
    return {
        key: `${index}:${row.path}`, row, removal,
        discussion: worktreeDiscussionRequest(inventory.value, row, repositoryId.value),
        status: worktreeStatus(row, removal),
        activityAt: Date.parse(row.last_visible_chat_activity_at) || -Infinity,
    }
}))
const counts = computed(() => {
    const result = { all: entries.value.length, ready: 0, review: 0, 'in-use': 0 }
    for (const { status } of entries.value) result[status]++
    return result
})
const rows = computed(() => visibleWorktrees(entries.value, filter.value, search.value, sort.value, locale.value))

function blockerLabel(code) {
    return t(WORKTREE_BLOCKERS.includes(code) ? `worktrees.manager.blocker.${code}` : 'worktrees.manager.blocker.unknown')
}

function formatCreator(actor) {
    if (actor === 'user' || actor === 'agent') return t(`worktrees.manager.creator.${actor}`)
    return t('common.labels.unknown')
}

function formatDate(value) {
    const time = Date.parse(value)
    return Number.isFinite(time) ? dateFormat.value.format(time) : t('worktrees.manager.unknownDate')
}

function changeRepository(id) {
    if (id === repositoryId.value || operation.value || confirmation.value) return
    router.push({ name: 'worktrees', query: { ...route.query, project: id } })
}

function toggleDetails(key, open) {
    if (open) expanded.value.add(key)
    else expanded.value.delete(key)
}

function isInventory(data, projectId) {
    return data?.project_id === projectId && Array.isArray(data.worktrees)
        && data.worktrees.every(row => row && typeof row.path === 'string')
}

async function refreshInventory() {
    inventoryRequest?.abort()
    inventoryRequest = null
    inventory.value = null
    inventoryError.value = ''
    expanded.value.clear()
    const projectId = repositoryId.value
    loading.value = !!projectId
    if (!projectId) return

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
        if (inventoryRequest === request) inventory.value = data
    } catch {
        if (inventoryRequest === request) inventoryError.value = 'worktrees.manager.error.inventory'
    } finally {
        if (inventoryRequest === request) {
            inventoryRequest = null
            loading.value = false
        }
    }
}

function openConfirmation(kind, entry, trigger) {
    confirmation.value = { kind, entry, trigger }
    dialog.value.open = true
}

function closeConfirmation() {
    dialog.value.open = false
}

function beforeConfirmationHide(event) {
    if (operation.value === 'remove') event.preventDefault()
}

function afterConfirmationHide() {
    const trigger = confirmation.value?.trigger
    confirmation.value = null
    const nextAction = afterConfirmation
    afterConfirmation = null
    if (nextAction) nextAction()
    else if (trigger?.isConnected) trigger.focus()
    else if (repositoryId.value) refreshButton.value?.focus()
    else picker.value?.focus()
}

function currentPreview(request, revision) {
    return !disposed && route.name === 'worktrees' && scopeRevision === revision && repositoryId.value === request.project_id
}

async function confirmRemoval(request) {
    operation.value = 'remove'
    const revision = scopeRevision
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
            error = Object.hasOwn(REMOVE_ERRORS, result?.code) ? REMOVE_ERRORS[result.code] : 'worktrees.manager.error.remove'
            refreshed = result?.inventory
        }
    } catch (failure) {
        error = failure.name === 'TimeoutError' ? 'worktrees.manager.error.timeout' : 'worktrees.manager.error.remove'
    } finally {
        operation.value = null
        if (!disposed) {
            const matches = currentPreview(request, revision)
            if (matches) {
                actionError.value = error
                removed.value = !error
                if (isInventory(refreshed, request.project_id)) {
                    inventory.value = refreshed
                    expanded.value.clear()
                } else void refreshInventory()
            } else if (repositoryId.value === request.project_id) void refreshInventory()
            closeConfirmation()
        }
    }
}

async function discuss(entry, trigger, confirmUnarchive = false) {
    const request = entry.discussion
    if (!request || operation.value || request.project_id !== repositoryId.value) return
    operation.value = 'discuss'
    const revision = scopeRevision
    const reasons = entry.row.blockers?.map(blockerLabel) ?? []
    actionError.value = ''
    removed.value = false
    try {
        const response = await apiFetch('/api/worktrees/discuss/', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...request, confirm_unarchive: confirmUnarchive }),
            signal: AbortSignal.timeout(20_000),
        })
        const result = await response.json().catch(() => null)
        if (!currentPreview(request, revision)) return
        if (!response.ok) {
            if (result?.code === 'confirmation_required' && !confirmUnarchive) openConfirmation('unarchive', entry, trigger)
            else if (DISCUSS_STALE_CODES.has(result?.code)) {
                actionError.value = 'worktrees.manager.discuss.changed'
                void refreshInventory()
            } else actionError.value = 'worktrees.manager.discuss.error'
            return
        }
        if (typeof result?.project_id !== 'string' || result.project?.id !== result.project_id
            || (request.target_project_id && request.target_project_id !== result.project_id)) {
            actionError.value = 'worktrees.manager.discuss.error'
            return
        }
        store.addProject(result.project)
        const trust = await ensureProjectTrust(result.project_id)
        if (!currentPreview(request, revision)) return
        if (!trust) {
            if (confirmUnarchive || !request.target_project_id) void refreshInventory()
            return
        }
        // A fresh ID leaves every prior draft and its attachments intact.
        const id = store.createDraftSession(result.project_id, trust.state)
        store.setDraftMessage(id, worktreeDiscussionText(t, request, reasons))
        await router.push({ name: 'session', params: { projectId: result.project_id, sessionId: id } })
    } catch {
        if (currentPreview(request, revision)) actionError.value = 'worktrees.manager.discuss.error'
    } finally {
        operation.value = null
        if (currentPreview(request, revision) && !confirmation.value) {
            await nextTick()
            if (trigger?.isConnected) trigger.focus()
            else refreshButton.value?.focus()
        }
    }
}

function startAction(kind, entry, event) {
    if (loading.value || operation.value || confirmation.value) return
    const trigger = event.currentTarget
    if (kind === 'remove' && entry.removal) openConfirmation(kind, entry, trigger)
    else if (kind === 'discuss' && entry.discussion) {
        if (entry.row.archived === true) openConfirmation('unarchive', entry, trigger)
        else void discuss(entry, trigger)
    }
}

function confirmAction() {
    const current = confirmation.value
    if (!current || operation.value) return
    if (current.kind === 'remove') {
        void confirmRemoval(current.entry.removal)
    } else {
        const revision = scopeRevision
        afterConfirmation = () => {
            if (currentPreview(current.entry.discussion, revision)) void discuss(current.entry, current.trigger, true)
        }
        closeConfirmation()
    }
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

watch(repositoryId, () => {
    scopeRevision++
    actionError.value = ''
    removed.value = false
    afterConfirmation = null
    if (confirmation.value && operation.value !== 'remove') closeConfirmation()
    void refreshInventory()
}, { immediate: true, flush: 'sync' })

onBeforeUnmount(() => {
    disposed = true
    afterConfirmation = null
    const request = inventoryRequest
    inventoryRequest = null
    request?.abort()
})
</script>

<template>
    <div class="worktrees-page">
        <SidebarRail class="worktrees-rail" mode="worktrees" :peer-configured="peerConfigured" :inbox-count="peers.inboxCount"
            @home="navigateRail('home')" @select-mode="navigateRail" @new-session="createSession"
            @palette="openPalette" @inbox="openInbox" />
        <main class="worktrees-content">
            <h1>{{ $t('worktrees.manager.title') }}</h1>
            <div class="worktrees-controls">
                <wa-select ref="picker" class="worktrees-repository" :label="$t('worktrees.manager.repository')"
                    :placeholder="$t('worktrees.manager.chooseRepository')" :value.prop="repositoryId"
                    :disabled="!choices.length || !!operation || !!confirmation" @change="changeRepository($event.target.value)">
                    <wa-option v-for="project in choices" :key="project.id" :value="project.id">
                        {{ project.name === project.path ? project.name : $t('worktrees.manager.repositoryOption', project) }}
                    </wa-option>
                </wa-select>
                <wa-button ref="refreshButton" class="worktrees-refresh" appearance="outlined"
                    :disabled="!repositoryId || loading || !!operation" @click="refreshInventory">
                    <wa-icon slot="start" name="arrows-rotate"></wa-icon>{{ $t('worktrees.manager.refresh') }}
                </wa-button>
                <HelpIconButton help-key="worktrees" />
            </div>

            <wa-callout v-if="actionError" class="worktrees-result" variant="danger" role="alert">{{ $t(actionError) }}</wa-callout>
            <p v-else-if="removed" class="worktrees-result" role="status">{{ $t('worktrees.manager.removed') }}</p>

            <p v-if="loading || waitingForProjects" class="worktrees-loading" role="status">
                <wa-spinner></wa-spinner>{{ $t('common.status.loading') }}
            </p>
            <wa-callout v-else-if="inventoryError || store.didProjectsListFailToLoad && !choices.length"
                class="worktrees-error" variant="danger" role="alert">{{ $t('worktrees.manager.error.inventory') }}</wa-callout>
            <p v-else-if="!choices.length" class="worktrees-empty">{{ $t('worktrees.manager.noRepositories') }}</p>
            <p v-else-if="!repositoryId && requestedId" class="worktrees-empty">{{ $t('worktrees.manager.repositoryUnavailable') }}</p>
            <template v-else-if="inventory">
                <p v-if="inventory.repository_path && inventory.repository_path !== selectedPath" class="worktree-path">
                    <code dir="ltr">{{ inventory.repository_path }}</code>
                </p>
                <div class="worktrees-filters" role="group" :aria-label="$t('worktrees.manager.filter.label')">
                    <button v-for="(label, value) in FILTERS" :key="value" type="button" :data-worktree-filter="value"
                        :aria-pressed="filter === value" @click="filter = value">
                        {{ $t(label) }} <span>{{ n(counts[value]) }}</span>
                    </button>
                </div>
                <div class="worktrees-controls worktrees-query">
                    <wa-input class="worktrees-search" type="search" :label="$t('worktrees.manager.search')"
                        :value.prop="search" @input="search = $event.target.value"><wa-icon slot="start" name="magnifying-glass" /></wa-input>
                    <wa-select class="worktrees-sort" :label="$t('worktrees.manager.sort.label')" :value.prop="sort" @change="sort = $event.target.value">
                        <wa-option value="status">{{ $t('worktrees.manager.sort.status') }}</wa-option>
                        <wa-option value="branch">{{ $t('git.test.branch') }}</wa-option>
                        <wa-option value="activity">{{ $t('worktrees.manager.lastActivity') }}</wa-option>
                    </wa-select>
                </div>
                <p v-if="!entries.length" class="worktrees-empty">{{ $t('worktrees.manager.empty') }}</p>
                <p v-else-if="!rows.length" class="worktrees-empty" role="status">{{ $t('worktrees.manager.noMatches') }}</p>
                <ul v-else class="worktree-inventory">
                    <li v-for="entry in rows" :key="entry.key" class="worktree-row" :data-status="entry.status">
                        <div class="worktree-grid">
                            <div class="worktree-identity">
                                <h2 v-if="entry.row.branch" dir="ltr">{{ entry.row.branch }}</h2>
                                <h2 v-else-if="entry.row.detached">{{ $t('worktrees.manager.detached', { commit: entry.row.commit || $t('common.labels.unknown') }) }}</h2>
                                <h2 v-else>{{ $t('common.labels.unknown') }}</h2>
                                <p class="worktree-path"><code dir="ltr">{{ entry.row.path }}</code></p>
                                <p class="worktree-meta">
                                    <span v-if="entry.row.project_name">{{ entry.row.project_name }} · </span>
                                    {{ $t(entry.row.archived ? 'common.status.archived' : entry.row.project_id ? 'worktrees.manager.projectActive' : 'worktrees.manager.projectUnregistered') }}
                                </p>
                                <p class="worktree-meta">{{ $t('worktrees.manager.creation', { date: formatDate(entry.row.created_at), creator: formatCreator(entry.row.created_by) }) }}</p>
                            </div>
                            <div class="worktree-activity">
                                <RouterLink v-if="entry.row.project_id && entry.row.visible_chat_count > 0"
                                    :to="{ name: 'project', params: { projectId: entry.row.project_id } }">
                                    {{ $t('worktrees.manager.chats', { count: n(entry.row.visible_chat_count) }, entry.row.visible_chat_count) }}
                                </RouterLink>
                                <p v-else>{{ $t('worktrees.manager.chats', { count: n(entry.row.visible_chat_count ?? 0) }, entry.row.visible_chat_count ?? 0) }}</p>
                                <p class="worktree-meta">{{ $t('worktrees.manager.activity', { count: n(entry.row.activity_count ?? 0) }) }}</p>
                                <p class="worktree-meta">{{ $t('worktrees.manager.lastActivityValue', { date: formatDate(entry.row.last_visible_chat_activity_at) }) }}</p>
                            </div>
                            <div class="worktree-review">
                                <p class="worktree-status">{{ $t(FILTERS[entry.status]) }}</p>
                                <ul v-if="entry.row.blockers?.length" class="worktree-blockers">
                                    <li v-for="code in entry.row.blockers" :key="code">{{ blockerLabel(code) }}</li>
                                </ul>
                                <p v-else-if="!entry.removal" class="worktree-blockers">{{ blockerLabel() }}</p>
                            </div>
                            <div class="worktree-actions">
                                <wa-button class="worktree-discuss" appearance="outlined" size="small" :disabled="!entry.discussion || !!operation"
                                    @click="startAction('discuss', entry, $event)">{{ $t('worktrees.manager.discuss.action') }}</wa-button>
                                <wa-button v-if="entry.removal" class="worktree-remove" appearance="outlined" variant="danger" size="small"
                                    :disabled="!!operation" :aria-label="$t('worktrees.manager.removeSpecific', { branch: entry.row.branch })"
                                    @click="startAction('remove', entry, $event)">{{ $t('worktrees.manager.remove') }}</wa-button>
                            </div>
                        </div>
                        <details @toggle="toggleDetails(entry.key, $event.target.open)">
                            <summary class="worktree-details-toggle">{{ $t('worktrees.manager.diagnostics.expand') }}</summary>
                            <WorktreeDiagnostics v-if="expanded.has(entry.key)" :row="entry.row" />
                        </details>
                    </li>
                </ul>
            </template>
        </main>

        <wa-dialog ref="dialog" class="worktrees-confirm-dialog"
            :label="$t(confirmation?.kind === 'unarchive' ? 'worktrees.manager.discuss.unarchiveTitle' : 'worktrees.manager.confirmTitle')"
            @wa-after-show.self="cancelButton?.focus()" @wa-hide.self="beforeConfirmationHide" @wa-after-hide.self="afterConfirmationHide">
            <div v-if="confirmation" class="worktree-confirmation">
                <p>{{ $t(confirmation.kind === 'unarchive' ? 'worktrees.manager.discuss.unarchiveEffect' : 'worktrees.manager.confirmEffect') }}</p>
                <dl class="worktree-confirm-target">
                    <dt>{{ $t('project.worktrees.pathLabel') }}</dt>
                    <dd><code dir="ltr">{{ confirmation.entry.row.path }}</code></dd>
                    <dt>{{ $t('git.test.branch') }}</dt>
                    <dd><code dir="ltr">{{ confirmation.entry.row.branch ?? confirmation.entry.row.commit }}</code></dd>
                </dl>
                <p v-if="confirmation.kind === 'remove'">{{ $t('worktrees.manager.confirmExternal') }}</p>
            </div>
            <wa-button ref="cancelButton" slot="footer" class="worktree-confirm-cancel" appearance="outlined"
                :disabled="operation === 'remove'" @click="closeConfirmation">{{ $t('common.actions.cancel') }}</wa-button>
            <wa-button slot="footer" :class="confirmation?.kind === 'unarchive' ? 'worktree-confirm-unarchive' : 'worktree-confirm-remove'"
                :variant="confirmation?.kind === 'unarchive' ? 'brand' : 'danger'" :loading="operation === 'remove'"
                :disabled="!!operation" @click="confirmAction">
                {{ $t(confirmation?.kind === 'unarchive' ? 'worktrees.manager.discuss.unarchiveAction' : 'worktrees.manager.remove') }}
            </wa-button>
        </wa-dialog>
    </div>
</template>

<style scoped>
.worktrees-page {
    padding-inline-start: var(--rail-width);
    min-height: 100dvh;
}
.worktrees-page > .worktrees-rail {
    position: fixed;
    inset-block: 0;
    inset-inline-start: 0;
    height: 100dvh;
}
.worktrees-content {
    max-inline-size: 90rem;
    margin-inline: auto;
    padding: clamp(var(--wa-space-s), 3vw, var(--wa-space-xl));
}
.worktrees-content h1 {
    margin-block: 0 var(--wa-space-l);
}
.worktrees-controls,
.worktrees-loading,
.worktrees-filters,
.worktree-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wa-space-s);
}
.worktrees-controls {
    align-items: end;
}
.worktrees-controls :deep(.help-icon-button) {
    align-self: end;
    margin-block-end: var(--wa-space-xs);
}
.worktrees-repository,
.worktrees-search {
    flex: 0 1 28rem;
    min-inline-size: min(16rem, 100%);
    max-inline-size: 100%;
}
.worktrees-sort {
    flex: 0 1 15rem;
}
.worktrees-filters {
    margin-block: var(--wa-space-l) var(--wa-space-m);
    gap: var(--wa-space-xs);
}
.worktrees-filters button {
    border: 1px solid var(--wa-color-surface-border);
    border-radius: var(--wa-border-radius-m);
    padding: var(--wa-space-xs) var(--wa-space-s);
    color: var(--wa-color-text-normal);
    background: var(--wa-color-surface-raised);
    font: inherit;
    cursor: pointer;
}
.worktrees-filters button[aria-pressed='true'] {
    color: var(--wa-color-brand-on-quiet);
    background: var(--wa-color-brand-fill-quiet);
    border-color: var(--wa-color-brand-border-normal);
}
.worktrees-filters button > span {
    font-variant-numeric: tabular-nums;
    margin-inline-start: var(--wa-space-2xs);
}
.worktrees-result,
.worktrees-error {
    margin-block-start: var(--wa-space-m);
}
.worktree-inventory {
    list-style: none;
    padding: 0;
    display: grid;
    gap: var(--wa-space-s);
    margin-block: var(--wa-space-l);
}
.worktree-row {
    border: 1px solid var(--wa-color-surface-border);
    border-radius: var(--wa-border-radius-m);
    background: var(--wa-color-surface-raised);
    padding: var(--wa-space-m);
    overflow-wrap: anywhere;
}
.worktree-grid {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1.25fr) minmax(0, max-content);
    align-items: start;
    gap: var(--wa-space-m);
}
.worktree-row h2,
.worktree-row p {
    margin: 0;
}
.worktree-row h2 {
    font-size: var(--wa-font-size-m);
}
.worktree-path,
.worktree-confirm-target dd {
    overflow-wrap: anywhere;
    white-space: pre-wrap;
    min-inline-size: 0;
}
.worktree-meta {
    font-size: var(--wa-font-size-s);
    color: var(--wa-color-text-quiet);
}
.worktree-status {
    font-weight: var(--wa-font-weight-bold);
}
.worktree-row[data-status='review'] .worktree-status {
    color: var(--wa-color-warning-on-quiet);
}
.worktree-blockers {
    padding-inline-start: var(--wa-space-m);
    margin: 0;
    font-size: var(--wa-font-size-s);
}
.worktree-review p.worktree-blockers {
    padding-inline-start: 0;
}
.worktree-actions {
    align-items: start;
    gap: var(--wa-space-xs);
    flex-direction: column;
}
.worktree-row details {
    margin-block-start: var(--wa-space-s);
}
.worktree-details-toggle {
    width: fit-content;
    cursor: pointer;
    color: var(--wa-color-brand-on-quiet);
}
.worktrees-confirm-dialog {
    --width: min(35rem, calc(100vw - 2rem));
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
}
@media (width < 56rem) {
    .worktree-grid {
        grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    }
    .worktree-identity {
        grid-column: 1 / -1;
    }
    .worktree-actions {
        grid-column: 1 / -1;
        flex-direction: row;
    }
}
@media (width < 36rem) {
    .worktree-grid {
        grid-template-columns: minmax(0, 1fr);
        gap: var(--wa-space-s);
    }
}
</style>
