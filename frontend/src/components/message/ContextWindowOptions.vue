<script setup>
import { computed } from 'vue'
import { contextWindowLabel } from '../../utils/contextWindowChoices.js'
import SegmentedControl from '../ui/SegmentedControl.vue'

const props = defineProps({
    settings: { type: Object, required: true },
})

const {
    session, providerHelpers, contextWindow, isStarting,
    selectedModel, activeModel, selectedContextMax, activeContextMax,
} = props.settings
const options = computed(() => contextWindow.value.choices.map(({ value, label }) => ({
    value: String(value), label, disabled: contextWindow.value.disabled,
})))

const pending = computed(() => {
    const { selected, configured } = contextWindow.value
    if (session.value?.draft || selected == null || selected === configured) return null
    if (selectedModel.value === activeModel.value && selectedContextMax.value === activeContextMax.value) return null
    return {
        selected: contextWindowLabel(providerHelpers.value, selected),
        configured: contextWindowLabel(providerHelpers.value, configured),
    }
})

function selectWindow(value) {
    const { disabled, choices } = contextWindow.value
    const choice = choices.find(choice => String(choice.value) === value)
    if (!disabled && choices.length > 1 && choice) selectedContextMax.value = choice.value
}
</script>

<template>
    <div class="context-window-options">
        <SegmentedControl
            v-if="options.length > 1"
            :model-value="String(contextWindow.selected)"
            :options="options"
            :label="$t('session.stats.context.label')"
            @update:model-value="selectWindow"
        />
        <strong v-else-if="options.length === 1" class="context-window-fixed">{{ options[0].label }}</strong>
        <span v-else>{{ $t(contextWindow.loading ? 'common.status.loading' : 'common.labels.unknown') }}</span>

        <small v-if="contextWindow.help">{{ contextWindow.help }}</small>
        <small v-else-if="options.length === 1">{{ $t('agentSettings.codex.fixedContext') }}</small>
        <small v-else-if="isStarting">{{ $t('session.process.starting') }}</small>

        <small v-if="pending" class="context-window-pending" role="status">
            <span v-if="pending.configured">{{ $t('session.stats.context.configured', { size: pending.configured }) }}</span>
            <span>{{ $t('session.stats.context.pendingWindow', { size: pending.selected }) }}</span>
        </small>
    </div>
</template>

<style scoped>
.context-window-options {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wa-space-2xs) var(--wa-space-s);
}
.context-window-options small {
    color: var(--wa-color-text-quiet);
}
.context-window-pending {
    display: flex;
    flex-wrap: wrap;
    flex-basis: 100%;
    column-gap: var(--wa-space-s);
}
</style>
