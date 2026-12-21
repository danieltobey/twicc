<script setup>
import { computed } from 'vue'

const props = defineProps({ row: { type: Object, required: true } })
const diagnostics = computed(() => props.row.diagnostics)
const runtimeCodes = new Set([
    'terminal_inventory_unavailable', 'terminal_inventory_timeout', 'terminal_process_unavailable',
    'agent_process_unavailable', 'removed_checkout_marker', 'ambiguous_project',
])
const inspectionCodes = new Set([
    'timeout', 'budget_exhausted', 'permission_denied', 'git_failed', 'git_warning',
    'filesystem_error', 'index_flags', 'configured_filter', 'checkout_changed', 'invalid_output',
])
const stages = new Set(['registration', 'filesystem', 'operation', 'index', 'config', 'status'])
const categories = ['generated', 'local_dev_data', 'unknown']
const kinds = new Set(['tracked', 'untracked', 'ignored'])
const groups = computed(() => {
    const byCategory = new Map(categories.map(category => [category, []]))
    for (const change of diagnostics.value?.changes ?? []) {
        (byCategory.get(change.category) ?? byCategory.get('unknown')).push(change)
    }
    return [...byCategory].filter(([, changes]) => changes.length)
})
</script>

<template>
    <div class="worktree-checks">
        <p v-if="diagnostics?.inspection_error" class="worktree-inspection-error">
            {{ $t('worktrees.manager.diagnostics.inspection', {
                reason: $t(`worktrees.manager.diagnostics.error.${inspectionCodes.has(diagnostics.inspection_error.code) ? diagnostics.inspection_error.code : 'unknown'}`),
                stage: $t(`worktrees.manager.diagnostics.stage.${stages.has(diagnostics.inspection_error.stage) ? diagnostics.inspection_error.stage : 'unknown'}`),
            }) }}
        </p>
        <ul v-if="row.runtime_diagnostics?.length">
            <li v-for="code in row.runtime_diagnostics" :key="code">
                {{ $t(`worktrees.manager.diagnostics.runtime.${runtimeCodes.has(code) ? code : 'unknown'}`) }}
            </li>
        </ul>
        <section v-if="diagnostics?.operation_markers?.length">
            <h3>{{ $t('worktrees.manager.diagnostics.markers') }}</h3>
            <ul>
                <li v-for="marker in diagnostics.operation_markers" :key="marker"><code dir="ltr">{{ marker }}</code></li>
            </ul>
        </section>
        <section v-for="[category, changes] in groups" :key="category">
            <h3>{{ $t(`worktrees.manager.diagnostics.category.${category}`) }}</h3>
            <ul>
                <li v-for="(change, index) in changes" :key="index" class="worktree-change">
                    <span>{{ $t(`worktrees.manager.diagnostics.kind.${kinds.has(change.kind) ? change.kind : 'unknown'}`) }}</span>
                    <code dir="ltr">{{ change.path }}</code>
                </li>
            </ul>
        </section>
        <p v-if="diagnostics?.has_more_changes">{{ $t('worktrees.manager.diagnostics.more') }}</p>
        <p v-if="!groups.length && !diagnostics?.has_more_changes && !diagnostics?.operation_markers?.length
            && !diagnostics?.inspection_error && !row.runtime_diagnostics?.length">{{ $t('worktrees.manager.diagnostics.empty') }}</p>
    </div>
</template>

<style scoped>
.worktree-checks {
    display: grid;
    gap: var(--wa-space-s);
    margin-block-start: var(--wa-space-s);
}
.worktree-checks p,
.worktree-checks ul,
.worktree-checks h3 {
    margin: 0;
}
.worktree-checks h3 {
    font-size: var(--wa-font-size-s);
    margin-block-end: var(--wa-space-2xs);
}
.worktree-checks ul {
    padding-inline-start: var(--wa-space-l);
}
.worktree-change > span {
    display: inline-block;
    color: var(--wa-color-text-quiet);
    margin-inline-end: var(--wa-space-xs);
}
.worktree-checks code {
    overflow-wrap: anywhere;
    white-space: pre-wrap;
}
.worktree-inspection-error {
    color: var(--wa-color-warning-on-quiet);
}
</style>
