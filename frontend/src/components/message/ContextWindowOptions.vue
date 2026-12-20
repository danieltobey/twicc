<script setup>
import { computed } from 'vue'
import SegmentedControl from '../ui/SegmentedControl.vue'

const props = defineProps({
    settings: { type: Object, required: true },
})

const { contextWindow, isStarting, selectedContextMax } = props.settings
const options = computed(() => contextWindow.value.choices.map(({ value, label }) => ({
    value: String(value), label, disabled: contextWindow.value.disabled,
})))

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
</style>
