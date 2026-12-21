<script setup>
import { computed } from 'vue'

const props = defineProps({
    formatted: Boolean,
    busy: Boolean,
    compact: Boolean,
})
const emit = defineEmits(['mode', 'format', 'capture-focus'])

const mainActions = [
    { action: 'bold', icon: 'bold' },
    { action: 'italic', icon: 'italic' },
]
const listActions = [
    { action: 'bulletList', icon: 'list-ul' },
    { action: 'orderedList', icon: 'list-ol' },
]
const menuActions = [
    { action: 'heading', value: 1 },
    { action: 'heading', value: 2 },
    { action: 'heading', value: 3 },
    { action: 'quote' },
    { action: 'inlineCode' },
    { action: 'codeBlock' },
    { action: 'link' },
]
const directActions = computed(() => props.compact ? mainActions : [...mainActions, ...listActions])
const overflowActions = computed(() => props.compact ? [...listActions, ...menuActions] : menuActions)

function select(event) {
    const item = overflowActions.value.find(({ action, value }) => action + (value || '') === event.detail.item.value)
    if (item) emit('format', item.action, item.value)
}
</script>

<template>
    <div class="composer-markdown-toolbar">
        <div role="group" :aria-label="$t('composer.markdown.mode')">
            <button type="button" :aria-pressed="!formatted" :disabled="busy"
                @pointerdown.prevent @click="emit('mode', false)">{{ $t('composer.markdown.raw') }}</button>
            <button type="button" :aria-pressed="formatted" :disabled="busy"
                @pointerdown.prevent @click="emit('mode', true)">{{ $t('composer.markdown.formatted') }}</button>
        </div>
        <div role="group" :aria-label="$t('composer.markdown.formatting')">
            <button v-for="{ action, icon } in directActions" :key="action" type="button"
                :aria-label="$t(`composer.markdown.${action}`)" :title="$t(`composer.markdown.${action}`)" :disabled="props.busy"
                @pointerdown.prevent @click="emit('format', action)">
                <wa-icon :name="icon"></wa-icon>
            </button>
            <wa-dropdown :disabled="busy" placement="top-end" @wa-select="select">
                <button type="button" slot="trigger" :aria-label="$t('composer.markdown.more')" :title="$t('composer.markdown.more')"
                    @pointerdown="emit('capture-focus')">
                    <wa-icon name="ellipsis"></wa-icon>
                </button>
                <wa-dropdown-item v-for="{ action, value, icon } in overflowActions" :key="action + (value || '')"
                    :value="action + (value || '')">
                    <wa-icon v-if="icon" slot="icon" :name="icon"></wa-icon>
                    {{ value ? $t('composer.markdown.heading', { level: value }) : $t(`composer.markdown.${action}`) }}
                </wa-dropdown-item>
            </wa-dropdown>
        </div>
    </div>
</template>

<style scoped>
.composer-markdown-toolbar {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--wa-space-3xs) var(--wa-space-xs);
    font-size: var(--wa-font-size-xs);
    min-inline-size: 0;
    max-inline-size: 100%;
}
.composer-markdown-toolbar > div {
    display: inline-flex;
    gap: 0.1rem;
    align-items: center;
}
.composer-markdown-toolbar button {
    background: transparent;
    color: var(--wa-color-text-quiet);
    border: 1px solid transparent;
    border-radius: var(--wa-border-radius-s);
    padding: 0 var(--wa-space-2xs);
    min-height: 2rem;
    min-width: 1.75rem;
    font: inherit;
    cursor: pointer;
}
.composer-markdown-toolbar button:hover,
.composer-markdown-toolbar button[aria-pressed="true"] {
    color: var(--wa-color-text-normal);
    background: var(--wa-color-surface-raised);
    border-color: var(--wa-color-surface-border);
}
.composer-markdown-toolbar button:focus-visible {
    outline: var(--wa-focus-ring);
    outline-offset: var(--wa-focus-ring-offset);
}
@media (pointer: coarse) {
    .composer-markdown-toolbar button { min-width: 2.25rem; min-height: 2.25rem; }
}
</style>
