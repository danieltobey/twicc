<script setup>
import { computed, ref, shallowRef, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import { useDataStore } from '../../../stores/data'
import { getProviderHelpers } from '../../../providers'
import { activityPreview, chatActivityRows } from '../../../utils/chatLiveActivity.js'

const props = defineProps({
    readActivity: { type: Function, required: true },
    coverStatus: { type: Boolean, default: false },
})

const store = useDataStore()
const { t, n } = useI18n()
const id = useId()
const triggerId = `${id}-chat-activity-trigger`
const panelId = `${id}-chat-activity-panel`
const opened = ref(false)
const body = ref(null)
const hoveredAgent = shallowRef(null)
const activity = computed(() => props.readActivity())
const counts = computed(() => {
    const { mainAgentCount, subagentCount, toolCount } = activity.value
    return t('session.liveActivity.counts', {
        agents: t('session.liveActivity.agentCount', { count: n(mainAgentCount) }, mainAgentCount),
        subagents: t('session.background.subagentCount', { count: n(subagentCount) }, subagentCount),
        tools: t('session.liveActivity.toolCount', { count: n(toolCount) }, toolCount),
    })
})
const rows = computed(() => {
    if (!opened.value) return null
    const { sources, detailsMissing } = activity.value
    const { agents, tools, completed } = chatActivityRows(sources, store.sessions)
    if (completed) tools.push({ ...completed, key: 'completed', completed: true })
    return {
        detailsMissing,
        agents: agents.map(agent => {
            const provider = getProviderHelpers(agent.provider)
            return {
                key: agent.key,
                name: activityPreview(agent.name),
                model: activityPreview(agent.model),
                effort: agent.effort ? activityPreview(provider?.getChoiceLabel('effort', agent.effort) || agent.effort) : '',
                preview: agent.preview,
            }
        }),
        tools: tools.map(tool => ({
            ...tool,
            name: activityPreview(tool.name),
            input: activityPreview(tool.input),
            response: activityPreview(tool.response),
        })),
    }
})
const hoveredPreview = computed(() => {
    const hovered = hoveredAgent.value
    if (!hovered?.element.isConnected) return ''
    return activityPreview(rows.value?.agents.find(agent => agent.key === hovered.key)?.preview)
})

function enterAgent(event, key) {
    if (event.pointerType === 'mouse') hoveredAgent.value = { key, element: event.currentTarget }
}

function leaveAgent(event) {
    if (event.pointerType === 'mouse' && event.currentTarget === hoveredAgent.value?.element) {
        hoveredAgent.value = null
    }
}

function onPointerDown(event) {
    if (event.pointerType !== 'mouse') hoveredAgent.value = null
}

function hideActivity() {
    hoveredAgent.value = null
    opened.value = false
}
</script>

<template>
    <button
        :id="triggerId"
        class="chat-live-activity-trigger"
        :class="{ 'covers-status': coverStatus }"
        type="button"
        aria-haspopup="dialog"
        :aria-expanded="opened"
        :aria-controls="panelId"
    >
        {{ counts }}
    </button>

    <Teleport to="body">
        <wa-popover
            :id="panelId"
            :for="triggerId"
            class="chat-live-activity-popover"
            placement="top-start"
            @wa-show.self="opened = true"
            @wa-hide.self="hideActivity"
            @wa-after-show.self="body?.focus({ preventScroll: true })"
        >
            <div v-if="rows" ref="body" class="chat-live-activity-body" role="region" tabindex="0"
                :aria-label="$t('session.liveActivity.title')" @pointerdown.capture="onPointerDown">
                <p class="activity-counts">{{ counts }}</p>
                <p v-if="rows.detailsMissing" class="activity-unavailable">
                    {{ $t('session.liveActivity.detailsUnavailable') }}
                </p>
                <ul v-if="rows.agents.length" class="activity-rows" :aria-label="$t('session.liveActivity.agents')">
                    <li v-for="agent in rows.agents" :key="agent.key" class="activity-row activity-agent-row"
                        @pointerenter="enterAgent($event, agent.key)" @pointerleave="leaveAgent">
                        <strong>{{ agent.name || $t('session.liveActivity.unavailable') }}</strong>
                        <dl class="activity-settings">
                            <div>
                                <dt>{{ $t('common.labels.model') }}</dt>
                                <dd>{{ agent.model || $t('session.liveActivity.unavailable') }}</dd>
                            </div>
                            <div>
                                <dt>{{ $t('agentSettings.fields.effort') }}</dt>
                                <dd>{{ agent.effort || $t('session.liveActivity.unavailable') }}</dd>
                            </div>
                        </dl>
                    </li>
                </ul>
                <ul v-if="rows.tools.length" class="activity-rows" :aria-label="$t('session.liveActivity.tools')">
                    <li v-for="tool in rows.tools" :key="tool.key" class="activity-row">
                        <strong>{{ tool.name || $t('session.liveActivity.unavailable') }}</strong>
                        <span v-if="tool.completed" class="activity-completed">{{ $t('session.liveActivity.completed') }}</span>
                        <pre v-if="tool.input" class="activity-preview">{{ tool.input }}</pre>
                        <template v-if="tool.response">
                            <div class="activity-response-label">{{ $t('session.liveActivity.response') }}</div>
                            <pre class="activity-preview">{{ tool.response }}</pre>
                        </template>
                    </li>
                </ul>
            </div>
        </wa-popover>
        <wa-popup
            v-if="hoveredPreview"
            :anchor.prop="hoveredAgent.element"
            class="activity-agent-preview-popup"
            active
            placement="right-start"
            distance="8"
            flip
            flip-fallback-placements="left-start bottom-start top-start"
            flip-padding="8"
            shift
            shift-padding="8"
        >
            <p class="activity-agent-preview">{{ hoveredPreview }}</p>
        </wa-popup>
    </Teleport>
</template>

<style scoped>
.chat-live-activity-trigger {
    min-height: 1.75rem;
    max-width: 100%;
    padding: 0 var(--wa-space-xs);
    border: 1px solid var(--wa-color-surface-border);
    border-radius: var(--wa-border-radius-s);
    background: var(--wa-color-surface-default);
    color: var(--wa-color-text-normal);
    font: inherit;
    font-size: var(--wa-font-size-s);
    cursor: pointer;
}

.chat-live-activity-trigger:hover,
.chat-live-activity-trigger[aria-expanded='true'] {
    background: var(--wa-color-surface-raised);
    border-color: currentColor;
}

.chat-live-activity-trigger:focus-visible {
    outline: 2px solid var(--wa-color-focus);
    outline-offset: 2px;
}

.chat-live-activity-trigger.covers-status::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: 1;
}

.chat-live-activity-popover {
    --max-width: min(25rem, calc(100vw - 1.5rem));
}

.chat-live-activity-popover::part(body) {
    box-sizing: border-box;
    padding: 0;
    -webkit-user-select: text;
    user-select: text;
}

.chat-live-activity-body {
    box-sizing: border-box;
    width: min(25rem, calc(100vw - 1.5rem - 2px));
    max-height: min(24rem, 46dvh);
    padding: var(--wa-space-xs) var(--wa-space-m);
    overflow: auto;
    overscroll-behavior: contain;
    overflow-wrap: anywhere;
    font-size: var(--wa-font-size-s);
}

.activity-rows {
    margin: 0;
    padding: 0;
    list-style: none;
}

.activity-counts {
    margin: 0;
    padding-block: var(--wa-space-xs);
    border-bottom: 1px solid var(--wa-color-surface-border);
    font-weight: var(--wa-font-weight-semibold);
}

.activity-row {
    padding-block: var(--wa-space-xs);
}

.activity-row + .activity-row,
.activity-rows + .activity-rows {
    border-top: 1px solid var(--wa-color-surface-border);
}

.activity-settings {
    display: flex;
    flex-wrap: wrap;
    gap: 0 var(--wa-space-m);
    margin: 0;
}

.activity-settings div {
    display: flex;
    flex-wrap: wrap;
    gap: 0 var(--wa-space-2xs);
    min-width: 0;
}

.activity-settings dd {
    margin: 0;
}

.activity-settings dt,
.activity-completed,
.activity-response-label,
.activity-unavailable {
    color: var(--wa-color-text-quiet);
}

.activity-completed {
    margin-inline-start: var(--wa-space-xs);
}

.activity-unavailable {
    margin: var(--wa-space-xs) 0;
}

.activity-response-label,
.activity-preview {
    margin: var(--wa-space-2xs) 0 0;
}

.activity-preview {
    white-space: pre-wrap;
}

/* The preview floats above the scroll area and leaves the pointer on the row. */
.activity-agent-preview-popup::part(popup) {
    pointer-events: none;
}

.activity-agent-preview {
    max-width: min(19rem, calc(100vw - 2rem));
    margin: 0;
    padding: var(--wa-space-xs) var(--wa-space-s);
    border: var(--wa-panel-border-width) solid var(--wa-color-surface-border);
    border-radius: var(--wa-border-radius-m);
    background: var(--wa-color-surface-default);
    box-shadow: var(--wa-shadow-l);
    color: var(--wa-color-text-normal);
    font-size: var(--wa-font-size-s);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
}
</style>
