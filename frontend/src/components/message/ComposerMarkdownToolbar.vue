<script setup>
import { computed, ref, watch } from 'vue'
import { useResizeObserver } from '@vueuse/core'

const props = defineProps({
    formatted: Boolean,
    busy: Boolean,
    compact: Boolean,
})
const emit = defineEmits(['mode', 'format', 'capture-focus', 'clear-focus', 'measure'])

const rawModeValue = 'raw-mode'
const directActions = [
    { action: 'bold', icon: 'bold' },
    { action: 'italic', icon: 'italic' },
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
const overflowActions = computed(() => props.compact ? [...directActions, ...menuActions] : menuActions)
const toolbar = ref(null)
const wideControls = ref(null)
const dropdown = ref(null)
const trigger = ref(null)

// The hidden controls keep their intrinsic width while compact. This lets
// the parent check a translated label's actual size without oscillating.
useResizeObserver([wideControls, trigger], () => {
    if (!toolbar.value || !wideControls.value?.offsetWidth || !trigger.value?.offsetWidth) return
    const gap = parseFloat(getComputedStyle(toolbar.value).columnGap) || 0
    emit('measure', Math.ceil(wideControls.value.getBoundingClientRect().width
        + trigger.value.getBoundingClientRect().width + gap))
})

watch(() => props.compact, () => {
    const active = globalThis.document?.activeElement
    const ownsFocus = active && (wideControls.value?.contains(active) || dropdown.value?.contains(active))
    if (dropdown.value?.open) dropdown.value.open = false
    if (ownsFocus) trigger.value?.focus({ preventScroll: true })
})

function select(event) {
    const selected = event.detail.item
    if (selected.value === rawModeValue) {
        // Web Awesome toggles immediately. Keep the checkmark tied to the
        // actual editor, including while a switch waits for IME or loading.
        selected.checked = !props.formatted
        emit('mode', !props.formatted)
        return
    }
    const item = overflowActions.value.find(({ action, value }) => action + (value || '') === selected.value)
    if (item) emit('format', item.action, item.value)
}

function keepMenuItemVisible(event) {
    const item = event.target
    if (item.localName !== 'wa-dropdown-item') return
    const menu = dropdown.value?.shadowRoot?.querySelector('[part="menu"]')
    if (!menu) return
    const { top, bottom } = item.getBoundingClientRect()
    const viewport = menu.getBoundingClientRect()
    if (top < viewport.top) menu.scrollTop += top - viewport.top
    else if (bottom > viewport.bottom) menu.scrollTop += bottom - viewport.bottom
}
</script>

<template>
    <div ref="toolbar" class="composer-markdown-toolbar">
        <div :class="{ 'composer-markdown-measure-only': compact }" :inert="compact">
            <div ref="wideControls" class="composer-markdown-wide">
                <div role="group" :aria-label="$t('composer.markdown.mode')">
                    <button type="button" :aria-pressed="!formatted" :disabled="busy"
                        @pointerdown.prevent @click="emit('mode', false)">{{ $t('composer.markdown.raw') }}</button>
                    <button type="button" :aria-pressed="formatted" :disabled="busy"
                        @pointerdown.prevent @click="emit('mode', true)">{{ $t('composer.markdown.formatted') }}</button>
                </div>
                <div role="group" :aria-label="$t('composer.markdown.formatting')">
                    <button v-for="{ action, icon } in directActions" :key="action" type="button"
                        :aria-label="$t(`composer.markdown.${action}`)" :title="$t(`composer.markdown.${action}`)" :disabled="busy"
                        @pointerdown.prevent @click="emit('format', action)">
                        <wa-icon :name="icon"></wa-icon>
                    </button>
                </div>
            </div>
        </div>
        <wa-dropdown ref="dropdown" :disabled="busy" placement="top-end" @wa-select="select" @wa-hide.self="emit('clear-focus')" @focusin="keepMenuItemVisible">
            <button ref="trigger" type="button" slot="trigger" :aria-disabled="busy || undefined"
                :aria-label="$t('composer.markdown.more')" :title="$t('composer.markdown.more')"
                @pointerdown="emit('capture-focus')">
                <wa-icon name="ellipsis"></wa-icon>
            </button>
            <wa-dropdown-item v-if="compact" type="checkbox" :checked="!formatted" :value="rawModeValue">
                {{ $t('composer.markdown.raw') }}
            </wa-dropdown-item>
            <wa-divider v-if="compact"></wa-divider>
            <wa-dropdown-item v-for="{ action, value, icon } in overflowActions" :key="action + (value || '')"
                :value="action + (value || '')">
                <wa-icon v-if="icon" slot="icon" :name="icon"></wa-icon>
                {{ value ? $t('composer.markdown.heading', { level: value }) : $t(`composer.markdown.${action}`) }}
            </wa-dropdown-item>
        </wa-dropdown>
    </div>
</template>

<style scoped>
.composer-markdown-toolbar {
    display: flex;
    align-items: center;
    gap: 0.1rem;
    font-size: var(--wa-font-size-xs);
}
.composer-markdown-wide {
    display: flex;
    inline-size: max-content;
    align-items: center;
    gap: var(--wa-space-xs);
}
.composer-markdown-wide > div {
    display: inline-flex;
    gap: 0.1rem;
    align-items: center;
}
.composer-markdown-measure-only {
    position: absolute;
    inline-size: 0;
    block-size: 0;
    overflow: hidden;
    visibility: hidden;
}
.composer-markdown-toolbar wa-dropdown::part(menu) {
    overscroll-behavior: contain;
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
