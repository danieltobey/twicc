<script setup>
// The trigger reports the configured window. Inside, the choice follows the
// model selected in Agent Settings and stages a change in the same composer.
import { computed, nextTick, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import { contextWindowLabel } from '../../utils/contextWindowChoices.js'
import { vPopoverFocusFix } from '../../directives/vPopoverFocusFix'
import AppTooltip from '../ui/AppTooltip.vue'
import ContextWindowOptions from './ContextWindowOptions.vue'

const props = defineProps({
    settings: { type: Object, required: true },
    buttonLabel: { type: String, required: true },
    sendingLocked: Boolean,
})

const emit = defineEmits(['open-model-picker'])
const { t, n } = useI18n()
const {
    session, providerHelpers, contextWindow, processState, isStarting,
    selectedModel, activeModel, selectedContextMax, activeContextMax,
} = props.settings
const ringId = `context-usage-ring-${useId()}`
const trigger = ref(null)
const heading = ref(null)
const popover = ref(null)
const open = ref(false)
let closeAction = null

const contextMax = computed(() => contextWindow.value.configured)
const windowLabel = computed(() => contextWindowLabel(providerHelpers.value, contextMax.value))
const selectedLabel = computed(() => contextWindowLabel(providerHelpers.value, contextWindow.value.selected))
const contextChanged = computed(() => selectedContextMax.value !== activeContextMax.value)
const pending = computed(() => !session.value?.draft && selectedLabel.value &&
    contextWindow.value.selected !== contextMax.value &&
    (contextChanged.value || selectedModel.value !== activeModel.value))
const canDiscardWindow = computed(() => pending.value && !contextWindow.value.disabled &&
    contextChanged.value)

const contextUsagePercentage = computed(() => {
    const usage = session.value?.context_usage
    if (usage == null || !windowLabel.value) return null
    return Math.round((usage / contextMax.value) * 100)
})

const triggerLabel = computed(() => {
    if (!windowLabel.value) return t('session.stats.context.label')
    if (contextUsagePercentage.value === null) return t('session.agentSettings.contextWindow', { size: windowLabel.value })
    return t('session.stats.context.usedPercent', { percent: contextUsagePercentage.value, size: windowLabel.value })
})

const contextUsageColor = computed(() => {
    const pct = contextUsagePercentage.value
    if (pct == null) return null
    if (pct > 70) return 'var(--wa-color-danger)'
    if (pct > 50) return 'var(--wa-color-warning)'
    return 'var(--glow-context-ring)'
})

function closePopup(action) {
    closeAction = action
    popover.value?.hide()
}

function handleAfterHide() {
    open.value = false
    const action = closeAction
    closeAction = null
    // Wait for the focus directive to finish and for the panel to be removed.
    nextTick(() => {
        if (action === 'escape') trigger.value?.focus()
        if (action === 'model') emit('open-model-picker')
    })
}

function handleEscape(event) {
    if (!popover.value?.open) return
    event.stopPropagation()
    event.preventDefault()
    closePopup('escape')
}
</script>

<template>
    <template v-if="session">
        <button
            :id="ringId"
            ref="trigger"
            type="button"
            class="context-window-trigger"
            aria-haspopup="dialog"
            :aria-expanded="open"
            :aria-label="triggerLabel"
            @keydown.esc="handleEscape"
        >
            <wa-progress-ring
                v-if="contextUsagePercentage !== null"
                class="context-usage-ring"
                aria-hidden="true"
                :value="Math.min(contextUsagePercentage, 100)"
                :style="{ '--indicator-color': contextUsageColor }"
            ><span class="wa-font-weight-bold">{{ contextUsagePercentage }}%</span></wa-progress-ring>
            <span v-else>{{ windowLabel || $t('session.stats.context.label') }}</span>
        </button>
        <AppTooltip v-if="windowLabel && !open" :for="ringId">
            {{ $t('session.stats.context.usageTooltip', { maximum: windowLabel }) }}
        </AppTooltip>
        <wa-popover
            ref="popover"
            v-popover-focus-fix
            :for="ringId"
            placement="top"
            class="context-window-popover"
            @wa-show.self="open = true"
            @wa-after-show.self="heading?.focus()"
            @wa-after-hide.self="handleAfterHide"
            @keydown.esc="handleEscape"
        >
            <div v-if="open" class="context-window-panel">
                <h3 ref="heading" tabindex="-1">{{ $t('session.stats.context.label') }}</h3>
                <div class="context-window-status">
                    <span v-if="windowLabel">{{ $t('session.stats.context.configured', { size: windowLabel }) }}</span>
                    <span v-if="session.context_usage != null">
                        {{ $t('session.stats.context.tokensUsed', { count: n(session.context_usage) }, session.context_usage) }}
                    </span>
                    <span v-else>{{ $t('session.stats.context.awaitingUsage') }}</span>
                </div>

                <ContextWindowOptions :settings="settings" />
                <div v-if="pending" class="context-window-pending" role="status">
                    <strong>{{ $t('session.stats.context.pendingWindow', { size: selectedLabel }) }}</strong>
                    <small v-if="sendingLocked">{{ $t('session.agentSettings.popover.pending') }}</small>
                    <small v-else-if="!isStarting">{{ $t('session.agentSettings.popover.applyHint', { button: buttonLabel }) }}</small>
                    <small v-if="processState?.state === 'assistant_turn'">{{ providerHelpers?.getIdleWarningText({ hasMessageText: false }) }}</small>
                </div>
                <div class="context-window-actions">
                    <wa-button appearance="plain" size="small" @click="closePopup('model')">
                        {{ $t('session.agentSettings.popover.picker') }}
                    </wa-button>
                    <wa-button v-if="canDiscardWindow" appearance="plain" size="small" @click="selectedContextMax = activeContextMax">
                        {{ $t('session.stats.context.discardWindow') }}
                    </wa-button>
                </div>
            </div>
        </wa-popover>
    </template>
</template>

<style scoped>
.context-window-trigger {
    display: inline-grid;
    place-items: center;
    flex-shrink: 0;
    min-width: 2rem;
    min-height: 2rem;
    border: 0;
    border-radius: var(--wa-border-radius-s);
    padding: 0 var(--wa-space-2xs);
    background: transparent;
    color: var(--wa-color-text-normal);
    font: var(--wa-font-weight-semibold) var(--wa-font-size-xs) var(--wa-font-sans);
    cursor: pointer;
}
.context-window-trigger:hover {
    background: var(--wa-color-neutral-fill-quiet);
}
.context-window-trigger:focus-visible {
    outline: var(--wa-focus-ring);
}
.context-usage-ring {
    --size: 2rem;
    --track-width: 3px;
    font-size: var(--wa-font-size-2xs);
    flex-shrink: 0;
}
.context-window-popover {
    --max-width: min(20rem, calc(100vw - 2rem));
}
.context-window-panel {
    display: grid;
    gap: var(--wa-space-s);
}
.context-window-panel h3 {
    justify-self: start;
    margin: 0;
    font-size: var(--wa-font-size-m);
}
.context-window-panel h3:focus-visible {
    outline: var(--wa-focus-ring);
    outline-offset: var(--wa-focus-ring-offset);
}
.context-window-status,
.context-window-pending {
    display: grid;
    gap: var(--wa-space-2xs);
    font-size: var(--wa-font-size-s);
}
.context-window-status,
.context-window-pending small {
    color: var(--wa-color-text-quiet);
}
.context-window-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wa-space-xs);
}
</style>
