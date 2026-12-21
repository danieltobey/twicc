<script setup>
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { notificationHistory } from '../../composables/notificationHistory.js'
import { useDataStore } from '../../stores/data'
import { sessionRouteLocation } from '../../utils/sessionRoute'
import { resolveUiMessage } from '../../i18n/uiMessages.js'
import AppTooltip from '../ui/AppTooltip.vue'
import PeerInboxBadge from '../peer/PeerInboxBadge.vue'

const { t, locale } = useI18n()
const route = useRoute()
const store = useDataStore()
const { entries, unread, readAll } = notificationHistory
const opened = ref(false)
const popover = ref(null)
const panel = ref(null)
const clock = computed(() => new Intl.DateTimeFormat(locale.value, { timeStyle: 'short' }))
const timestamp = computed(() => new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'medium' }))
const icons = { success: 'circle-check', warning: 'triangle-exclamation', error: 'circle-exclamation', info: 'circle-info' }
const label = computed(() => unread.value
    ? t('notificationPanel.unread', { count: unread.value })
    : t('settings.sections.notifications'))

// Resolve titles and routing only while open. Never copy a session preview or
// mount a toast's original interactive content inside the history.
const rows = computed(() => entries.value.map(entry => {
    const session = entry.sessionId && store.getSession(entry.sessionId)
    const process = entry.sessionId && store.processStates[entry.sessionId]
    const projectId = session?.project_id ?? process?.project_id
    return {
        ...entry,
        title: entry.sessionId && (session?.title || process?.session_title || t('session.toast.unknownTitle')),
        to: projectId && sessionRouteLocation({ id: entry.sessionId, project_id: projectId }, route),
        text: resolveUiMessage({ type: 'local-ui-message', ...entry.summary }),
        timeLabel: clock.value.format(entry.time),
        timeTitle: timestamp.value.format(entry.time),
    }
}))
</script>

<template>
    <button id="sidebar-rail-notifications" type="button" class="rail-button" aria-haspopup="dialog"
        :aria-expanded="opened" :aria-label="label" aria-controls="notification-history">
        <wa-icon name="bell" />
        <PeerInboxBadge :count="unread" />
    </button>
    <AppTooltip for="sidebar-rail-notifications" placement="right">{{ label }}</AppTooltip>
    <Teleport to="body">
        <wa-popover id="notification-history" ref="popover" for="sidebar-rail-notifications"
            placement="right-end" class="notification-popover"
            @wa-show.self="opened = true" @wa-after-hide.self="opened = false"
            @wa-after-show.self="panel?.focus({ preventScroll: true })">
            <section v-if="opened" ref="panel" class="notification-panel" tabindex="-1"
                :aria-label="$t('settings.sections.notifications')"
                @pointerenter="readAll" @pointerdown.capture="readAll" @focusin="readAll">
                <header>
                    <strong>{{ $t('settings.sections.notifications') }}</strong>
                    <button type="button" class="rail-button" :aria-label="$t('common.actions.close')" @click="popover.hide()">
                        <wa-icon name="xmark" />
                    </button>
                </header>
                <p v-if="!rows.length">{{ $t('notificationPanel.empty') }}</p>
                <ol v-else>
                    <li v-for="row in rows" :key="row.id" class="notification-row">
                        <component :is="row.to ? 'RouterLink' : 'div'" :to="row.to || undefined"
                            class="notification-entry" :class="[row.type, { 'is-unread': !row.read }]"
                            @click="row.to && popover.hide()">
                            <wa-icon :name="icons[row.type]" aria-hidden="true" />
                            <span class="summary">
                                <strong v-if="row.title">{{ row.title }}</strong>
                                {{ row.text }}
                            </span>
                            <time :datetime="new Date(row.time).toISOString()" :title="row.timeTitle">{{ row.timeLabel }}</time>
                        </component>
                    </li>
                </ol>
            </section>
        </wa-popover>
    </Teleport>
</template>

<style scoped>
.notification-popover {
    --max-width: min(26rem, calc(100vw - var(--rail-width) - 1.5rem));
}
.notification-popover::part(body) { padding: 0; }
.notification-panel {
    width: calc(var(--max-width) - 2px);
    max-height: min(34rem, 75dvh);
    display: flex;
    flex-direction: column;
    outline: none;
    font-size: var(--wa-font-size-s);
}
header, .notification-entry {
    display: flex;
    align-items: center;
    gap: var(--wa-space-s);
    padding: var(--wa-space-s) var(--wa-space-m);
}
header {
    justify-content: space-between;
    font-size: var(--wa-font-size-m);
    padding-block: var(--wa-space-xs);
    padding-inline-end: var(--wa-space-xs);
    border-bottom: 1px solid var(--wa-color-surface-border);
}
p { margin: var(--wa-space-l); text-align: center; }
ol {
    margin: 0;
    padding: 0;
    list-style: none;
    overflow: auto;
    overscroll-behavior: contain;
}
.notification-row + .notification-row { border-top: 1px solid var(--wa-color-surface-border); }
.notification-entry {
    min-height: 3rem;
    box-sizing: border-box;
    color: inherit;
    text-decoration: none;
}
.notification-entry.is-unread { background: var(--wa-color-brand-fill-quiet); }
a.notification-entry:is(:hover, :focus-visible) { background: var(--wa-color-neutral-fill-quiet); }
a.notification-entry:focus-visible { outline-offset: -2px; }
.summary { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.summary strong { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
time { color: var(--wa-color-text-quiet); font-size: var(--wa-font-size-xs); white-space: nowrap; }
.notification-entry wa-icon { flex: none; font-size: 1rem; color: var(--wa-color-brand-on-quiet); }
.success wa-icon { color: var(--wa-color-success-on-quiet); }
.warning wa-icon { color: var(--wa-color-warning-on-quiet); }
.error wa-icon { color: var(--wa-color-danger-on-quiet); }
@media (width < 640px) {
    header button { width: 2.75rem; height: 2.75rem; }
    .notification-entry { padding-inline: var(--wa-space-s); }
}
</style>
