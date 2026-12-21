<script setup>
import { computed, useId } from 'vue'
import { useSettingsStore } from '../../stores/settings'
import AppTooltip from '../ui/AppTooltip.vue'

defineOptions({ inheritAttrs: false })

defineProps({
    text: { type: String, required: true },
    icon: { type: String, default: 'triangle-exclamation' },
    variant: { type: String, default: 'warning' },
})

const id = `agent-setting-notice-${useId()}`
const settings = useSettingsStore()
const trigger = computed(() => settings.isTouchDevice ? 'click' : 'hover focus')
</script>

<template>
    <button
        v-bind="$attrs"
        :id="id"
        type="button"
        class="agent-setting-notice"
        :class="`notice-${variant}`"
        :aria-label="text"
    ><wa-icon :name="icon" aria-hidden="true"></wa-icon></button>
    <AppTooltip :for="id" class="agent-setting-notice-tooltip" :trigger="trigger" force>
        {{ text }}
    </AppTooltip>
</template>

<style scoped>
.agent-setting-notice {
    display: inline-grid;
    place-items: center;
    flex-shrink: 0;
    min-width: 1.5rem;
    min-height: 1.5rem;
    padding: 0;
    border: 0;
    border-radius: var(--wa-border-radius-s);
    background: none;
    font-size: var(--wa-font-size-m);
    cursor: help;
}
.agent-setting-notice:focus-visible {
    outline: var(--wa-focus-ring);
}
.notice-warning {
    color: var(--wa-color-warning-60);
}
.notice-brand {
    color: var(--wa-color-brand-60);
}
</style>
