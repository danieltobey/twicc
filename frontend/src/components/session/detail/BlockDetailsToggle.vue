<script setup>
import { computed } from 'vue'
import { useDataStore } from '../../../stores/data'
import AppTooltip from '../../ui/AppTooltip.vue'
import CodeCommentsIndicator from '../../ui/CodeCommentsIndicator.vue'

const props = defineProps({
    sessionId: { type: String, required: true },
    detailToggleFor: { type: Number, required: true },
    blockCommentsCount: { type: Number, default: 0 },
})

const dataStore = useDataStore()
const isBlockDetailed = computed(() => {
    return dataStore.isBlockDetailed(props.sessionId, props.detailToggleFor)
})

function toggleBlockDetailed() {
    dataStore.toggleBlockDetailedMode(props.sessionId, props.detailToggleFor)
}
</script>

<template>
    <div class="detail-toggle-wrapper" :class="{ 'detail-toggle-wrapper--comments': blockCommentsCount > 0 }">
        <wa-button
            :id="`detail-toggle-${sessionId}-${detailToggleFor}`"
            class="detail-toggle transcript-detail-toggle"
            :variant="isBlockDetailed ? 'brand' : 'neutral'"
            size="small"
            @click="toggleBlockDetailed"
        >
            <wa-icon :name="isBlockDetailed ? 'compress' : 'expand'"></wa-icon>
        </wa-button>
        <CodeCommentsIndicator :count="blockCommentsCount" :show-tooltip="false" class="detail-toggle-comments" />
    </div>
    <AppTooltip deferred :for="`detail-toggle-${sessionId}-${detailToggleFor}`">
        {{ isBlockDetailed ? $t('session.items.showConversation') : $t('session.items.showDetails') }}
    </AppTooltip>
</template>

<style scoped>
.detail-toggle-wrapper {
    position: absolute;
    top: calc(-1 * var(--wa-space-xs));
    right: calc(-1 * var(--wa-space-xs));
    z-index: 2;
    display: flex;
    align-items: center;
    gap: var(--wa-space-s);
    scale: 0.6;
    transform-origin: top right;
    &.detail-toggle-wrapper--comments {
        right: calc(-1 * var(--wa-space-l));
    }
}

.detail-toggle {
    opacity: 0.5;
    transition: opacity 0.2s;
    &::part(label) {
        scale: 1.3;
    }
    &:hover {
        opacity: 1;
    }
}
/* The inactive toggle shows only while the item is hovered (or the toggle has keyboard
   focus), like the markdown toolbar; once active (details shown) it stays visible. */
:global(.virtual-scroller-item:not(:hover) .transcript-detail-toggle[variant="neutral"]:not(:focus-within)) {
    opacity: 0;
}

.detail-toggle-comments {
    font-size: var(--wa-font-size-xs);
    scale: 1.6;
    transform-origin: center;
}
</style>
