<script setup>
defineProps({
    usage: { type: Object, required: true },
    inline: Boolean,
})
</script>

<template>
    <dl class="message-token-usage" :class="{ 'message-token-usage--inline': inline }">
        <dt>{{ $t(usage.messageLabel) }}</dt>
        <dd>{{ usage.messageTotal === null ? $t('session.messageTokens.unavailable') : $n(usage.messageTotal) }}</dd>
        <dt>{{ $t(usage.sinceLabel) }}</dt>
        <dd>{{ usage.sinceTotal === null ? $t('session.messageTokens.unavailable') : $n(usage.sinceTotal) }}</dd>
    </dl>
</template>

<style scoped>
.message-token-usage {
    box-sizing: border-box;
    display: grid;
    flex: 0 0 100%;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: baseline;
    gap: var(--wa-space-3xs) var(--wa-space-2xs);
    margin: 0;
    padding: var(--wa-space-2xs) var(--wa-space-xs);
    border: 1px solid var(--wa-color-surface-border);
    border-radius: var(--wa-border-radius-s);
    background: var(--wa-color-surface-raised);
    color: var(--wa-color-text-normal);
    font-size: var(--wa-font-size-xs);
}

.message-token-usage--inline {
    width: fit-content;
    max-width: min(100%, 15rem);
    margin-block-start: var(--wa-space-2xs);
    margin-inline-start: auto;
}

.message-token-usage dt {
    overflow-wrap: anywhere;
}

.message-token-usage dd {
    margin: 0;
    text-align: end;
    font-variant-numeric: tabular-nums;
}
</style>
