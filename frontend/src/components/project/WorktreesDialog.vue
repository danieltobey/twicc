<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'
import { useDataStore } from '../../stores/data'
import { apiFetch } from '../../utils/api'
import { worktreeRepositories, worktreeRemovalRequest, WORKTREE_BLOCKERS } from '../../utils/worktreeManagement.js'
import HelpIconButton from '../help/HelpIconButton.vue'

const props = defineProps({ projectId: { type: String, default: null } })
const emit = defineEmits(['closed'])
const { t, locale, n } = useI18n()
const store = useDataStore()
const dialog = ref(null)
const picker = ref(null)
const refreshButton = ref(null)
const confirmHeading = ref(null)
const confirmationId = useId()
const repositoryId = ref('')
const inventory = shallowRef(null)
const pending = shallowRef(null)
const loading = ref(false)
const removing = ref(false)
const inventoryError = ref('')
const removalError = ref('')
const removed = ref(false)
let inventoryRequest = null
let disposed = false

const repositories = computed(() => worktreeRepositories(store.projects, props.projectId))
const choices = computed(() => repositories.value.repositories.map(project => ({
    id: project.id,
    name: store.getProjectDisplayName(project.id),
    path: project.git_root,
})).sort((left, right) => left.name.localeCompare(right.name, locale.value) || left.path.localeCompare(right.path)))
const selectedPath = computed(() => choices.value.find(choice => choice.id === repositoryId.value)?.path)
const dateFormat = computed(() => new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short' }))
const rows = computed(() => (inventory.value?.worktrees ?? []).map(row => ({
    row,
    request: worktreeRemovalRequest(inventory.value, row, repositoryId.value),
})))

const REMOVE_ERRORS = {
    invalid_path: 'worktrees.manager.error.changed',
    worktree_changed: 'worktrees.manager.error.changed',
    blocked: 'worktrees.manager.error.blocked',
    remove_timeout: 'worktrees.manager.error.timeout',
}

function blockerLabel(code) {
    return t(WORKTREE_BLOCKERS.includes(code) ? `worktrees.manager.blocker.${code}` : 'worktrees.manager.blocker.unknown')
}

function createdBy(actor) {
    if (actor === 'user') return t('worktrees.manager.creator.user')
    if (actor === 'agent') return t('worktrees.manager.creator.agent')
    return t('common.labels.unknown')
}

function createdAt(value) {
    if (typeof value !== 'string') return t('common.labels.unknown')
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? t('common.labels.unknown') : dateFormat.value.format(date)
}

function changeRepository(id) {
    if (id === repositoryId.value || removing.value || pending.value) return
    repositoryId.value = id
    removed.value = false
    removalError.value = ''
    refreshInventory()
}

function isInventory(data, projectId) {
    return data?.project_id === projectId && Array.isArray(data.worktrees)
        && data.worktrees.every(row => row && typeof row.path === 'string')
}

watch(() => repositories.value.preferredId, id => {
    if (id && !repositoryId.value) changeRepository(id)
}, { immediate: true })

async function refreshInventory() {
    inventoryRequest?.abort()
    inventory.value = null
    inventoryError.value = ''
    if (!repositoryId.value) {
        loading.value = false
        return
    }

    const request = new AbortController()
    const projectId = repositoryId.value
    inventoryRequest = request
    loading.value = true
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

async function startConfirmation(request) {
    if (!request || request.project_id !== repositoryId.value || loading.value || removing.value || pending.value) return
    pending.value = request
    removed.value = false
    removalError.value = ''
    await nextTick()
    confirmHeading.value?.focus()
}

async function cancelConfirmation() {
    if (removing.value) return
    const path = pending.value?.path
    pending.value = null
    await nextTick()
    const button = Array.from(dialog.value?.querySelectorAll('.worktree-remove') ?? [])
        .find(candidate => candidate.dataset.path === path)
    if (button) button.focus()
    else picker.value?.focus()
}

async function confirmRemoval() {
    const request = pending.value
    if (!request || removing.value) return
    removing.value = true
    let refreshedInventory = null
    try {
        const response = await apiFetch('/api/worktrees/remove/', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(request),
            signal: AbortSignal.timeout(30_000),
        })
        const result = await response.json().catch(() => null)
        if (response.ok) {
            removed.value = true
            refreshedInventory = result
        } else {
            removalError.value = Object.hasOwn(REMOVE_ERRORS, result?.code)
                ? REMOVE_ERRORS[result.code]
                : 'worktrees.manager.error.remove'
            refreshedInventory = result?.inventory
        }
    } catch (error) {
        removalError.value = error.name === 'TimeoutError' ? 'worktrees.manager.error.timeout' : 'worktrees.manager.error.remove'
    } finally {
        if (!disposed) {
            pending.value = null
            // The server normally returns a fresh scan. A timeout or a response
            // without one still needs an explicit refresh.
            if (isInventory(refreshedInventory, request.project_id)) {
                inventory.value = refreshedInventory
                inventoryError.value = ''
            } else {
                await refreshInventory()
            }
            removing.value = false
            await nextTick()
            refreshButton.value?.focus()
        }
    }
}

function confirmClose(event) {
    if (removing.value) event.preventDefault()
}

onMounted(() => { dialog.value.open = true })
onBeforeUnmount(() => {
    disposed = true
    const request = inventoryRequest
    inventoryRequest = null
    request?.abort()
})
</script>

<template>
    <wa-dialog
        ref="dialog"
        class="worktrees-dialog"
        :label="$t('worktrees.manager.title')"
        @wa-after-show.self="picker?.focus()"
        @wa-hide.self="confirmClose"
        @wa-after-hide.self="emit('closed')"
    >
        <section v-if="pending" class="worktree-confirmation" :aria-labelledby="confirmationId">
            <h2 :id="confirmationId" ref="confirmHeading" tabindex="-1">{{ $t('worktrees.manager.confirmTitle') }}</h2>
            <p>{{ $t('worktrees.manager.confirmEffect') }}</p>
            <dl class="worktree-confirm-target">
                <dt>{{ $t('project.worktrees.pathLabel') }}</dt>
                <dd><code dir="ltr">{{ pending.path }}</code></dd>
                <dt>{{ $t('git.test.branch') }}</dt>
                <dd><code dir="ltr">{{ pending.branch }}</code></dd>
            </dl>
            <p>{{ $t('worktrees.manager.confirmExternal') }}</p>
        </section>

        <template v-else>
            <div class="worktrees-controls">
                <wa-select
                    ref="picker"
                    class="worktrees-repository"
                    :label="$t('worktrees.manager.repository')"
                    :placeholder="$t('worktrees.manager.chooseRepository')"
                    :value.prop="repositoryId"
                    :disabled="!choices.length || removing"
                    @change="changeRepository($event.target.value)"
                >
                    <wa-option v-for="project in choices" :key="project.id" :value="project.id">
                        {{ project.name === project.path ? project.name : $t('worktrees.manager.repositoryOption', project) }}
                    </wa-option>
                </wa-select>
                <wa-button
                    ref="refreshButton"
                    class="worktrees-refresh"
                    appearance="outlined"
                    :disabled="!repositoryId || loading || removing"
                    @click="refreshInventory"
                ><wa-icon slot="start" name="arrows-rotate"></wa-icon>{{ $t('worktrees.manager.refresh') }}</wa-button>
                <HelpIconButton help-key="worktrees" />
            </div>
            <wa-callout v-if="removalError" class="worktrees-result" variant="danger" role="alert">
                {{ $t(removalError) }}
            </wa-callout>
            <p v-else-if="removed" class="worktrees-result" role="status">{{ $t('worktrees.manager.removed') }}</p>
            <p v-if="loading" class="worktrees-loading" role="status">
                <wa-spinner></wa-spinner>{{ $t('common.status.loading') }}
            </p>
            <wa-callout v-else-if="inventoryError" class="worktrees-error" variant="danger" role="alert">
                {{ $t(inventoryError) }}
            </wa-callout>
            <p v-else-if="!choices.length" class="worktrees-empty">{{ $t('worktrees.manager.noRepositories') }}</p>
            <template v-else-if="inventory">
                <p v-if="inventory.repository_path && inventory.repository_path !== selectedPath" class="worktree-path">
                    <code dir="ltr">{{ inventory.repository_path }}</code>
                </p>
                <p v-if="!rows.length" class="worktrees-empty">{{ $t('worktrees.manager.empty') }}</p>
                <ul v-else class="worktree-inventory">
                    <li v-for="({ row, request }, index) in rows" :key="`${index}:${row.path}`" class="worktree-row">
                        <div class="worktree-row-heading">
                            <strong v-if="row.branch" dir="ltr">{{ row.branch }}</strong>
                            <strong v-else-if="row.detached">{{ $t('worktrees.manager.detached', { commit: row.commit || $t('common.labels.unknown') }) }}</strong>
                            <strong v-else>{{ $t('common.labels.unknown') }}</strong>
                            <span>{{ request ? $t('worktrees.manager.ready') : $t('worktrees.manager.review') }}</span>
                        </div>
                        <p class="worktree-path"><code dir="ltr">{{ row.path }}</code></p>
                        <p class="worktree-details">
                            <span v-if="row.project_name">{{ row.project_name }}</span>
                            <RouterLink
                                v-if="row.project_id && row.visible_chat_count > 0"
                                :to="{ name: 'project', params: { projectId: row.project_id } }"
                                @click="dialog.open = false"
                            >{{ $t('worktrees.manager.chats', { count: n(row.visible_chat_count) }, row.visible_chat_count) }}</RouterLink>
                            <span v-else-if="Number.isInteger(row.visible_chat_count)">
                                {{ $t('worktrees.manager.chats', { count: n(row.visible_chat_count) }, row.visible_chat_count) }}
                            </span>
                            <span v-if="Number.isInteger(row.activity_count)">
                                {{ $t('worktrees.manager.activity', { count: n(row.activity_count) }, row.activity_count) }}
                            </span>
                            <span v-if="row.created_at || ['user', 'agent'].includes(row.created_by)">
                                {{ $t('worktrees.manager.creation', { date: createdAt(row.created_at), creator: createdBy(row.created_by) }) }}
                            </span>
                            <span v-else>{{ $t('worktrees.manager.originUnknown') }}</span>
                        </p>
                        <ul v-if="row.blockers?.length" class="worktree-blockers">
                            <li v-for="code in row.blockers" :key="code">{{ blockerLabel(code) }}</li>
                        </ul>
                        <p v-else-if="!request" class="worktree-blockers">{{ blockerLabel() }}</p>
                        <wa-button
                            v-if="request"
                            class="worktree-remove"
                            appearance="outlined"
                            variant="danger"
                            size="small"
                            :disabled="loading || removing"
                            :data-path="row.path"
                            :aria-label="$t('worktrees.manager.removeSpecific', { branch: row.branch })"
                            @click="startConfirmation(request)"
                        >{{ $t('worktrees.manager.remove') }}</wa-button>
                    </li>
                </ul>
            </template>
        </template>

        <template v-if="pending">
            <wa-button slot="footer" appearance="outlined" :disabled="removing" @click="cancelConfirmation">
                {{ $t('common.actions.cancel') }}
            </wa-button>
            <wa-button slot="footer" class="worktree-confirm-remove" variant="danger" :loading="removing" :disabled="removing" @click="confirmRemoval">
                {{ $t('worktrees.manager.remove') }}
            </wa-button>
        </template>
        <wa-button v-else slot="footer" appearance="outlined" :disabled="removing" @click="dialog.open = false">
            {{ $t('common.actions.close') }}
        </wa-button>
    </wa-dialog>
</template>

<style scoped>
.worktrees-dialog {
    --width: min(45rem, calc(100vw - 2rem));
}
.worktrees-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: var(--wa-space-s);
}
.worktrees-repository {
    flex: 1 1 16rem;
    min-width: 0;
}
.worktrees-controls :deep(.help-icon-button) {
    align-self: center;
}
.worktrees-loading,
.worktree-row-heading,
.worktree-details {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wa-space-2xs) var(--wa-space-s);
}
.worktrees-result,
.worktrees-error {
    margin-block-start: var(--wa-space-m);
}
.worktree-inventory {
    list-style: none;
    margin: 0;
    padding: 0;
}
.worktree-row {
    display: grid;
    gap: var(--wa-space-2xs);
    border-block-start: 1px solid var(--wa-color-surface-border);
    padding: var(--wa-space-s) 0;
}
.worktree-row-heading,
.worktree-path,
.worktree-confirm-target dd {
    overflow-wrap: anywhere;
    min-width: 0;
}
.worktree-row-heading > span,
.worktree-details {
    color: var(--wa-color-text-quiet);
    font-size: var(--wa-font-size-s);
}
.worktree-row p {
    margin: 0;
}
.worktree-confirmation h2 {
    margin: 0;
    font-size: var(--wa-font-size-l);
}
.worktree-blockers {
    color: var(--wa-color-warning-on-quiet);
    margin: 0;
}
.worktree-remove {
    justify-self: start;
}
.worktree-confirm-target {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: var(--wa-space-2xs) var(--wa-space-s);
}
.worktree-confirm-target dd {
    margin: 0;
}
</style>
