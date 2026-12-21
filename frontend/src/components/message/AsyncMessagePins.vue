<script setup>
import QuestionMarkdown from './QuestionMarkdown.vue'

defineProps({
    messages: { type: Array, required: true },
})

defineEmits(['reply', 'dismiss'])
</script>

<template>
    <section class="async-message-pins" :aria-label="$t('session.asyncMessagePins.label')">
        <ul class="async-message-pin-list" tabindex="0" :aria-label="$t('session.asyncMessagePins.label')">
            <li v-for="message in messages" :key="message.id" class="async-message-pin" :data-message-id="message.id">
                <QuestionMarkdown class="async-message-pin-text" :source="message.text" />
                <div class="async-message-pin-actions">
                    <wa-button size="small" appearance="outlined" @click="$emit('reply', message.id)">
                        {{ $t('session.asyncMessagePins.reply') }}
                    </wa-button>
                    <wa-button size="small" appearance="plain" @click="$emit('dismiss', message.id)">
                        {{ $t('session.asyncMessagePins.dismiss') }}
                    </wa-button>
                </div>
            </li>
        </ul>
    </section>
</template>

<style scoped>
.async-message-pins {
    display: flex;
    min-height: 0;
    padding: var(--wa-space-xs);
    border-top: var(--divider-size) solid var(--wa-color-surface-border);
}

.async-message-pin-list {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--wa-space-xs);
    width: 100%;
    max-height: min(32dvh, 14rem);
    margin: 0;
    padding: var(--wa-space-2xs);
    overflow-y: auto;
    overscroll-behavior: contain;
    list-style: none;
}

.async-message-pin {
    padding: var(--wa-space-xs) var(--wa-space-s);
    border: 1px solid var(--wa-color-surface-border);
    border-radius: var(--wa-border-radius-m);
    background: var(--wa-color-surface-raised);
}

.async-message-pin-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--wa-space-xs);
    margin-top: var(--wa-space-2xs);
}
</style>
