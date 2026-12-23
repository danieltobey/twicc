<script setup>
defineProps({
    usage: { type: Array, required: true },
    inline: Boolean,
})

const categories = [
    { name: 'new_input', label: 'session.messageTokens.newInput' },
    { name: 'cached_input', label: 'session.messageTokens.cachedInput' },
    { name: 'output', label: 'session.messageTokens.output' },
    { name: 'reasoning', label: 'session.messageTokens.reasoningSubset' },
]
</script>

<template>
    <div class="message-token-usage" :class="{ 'message-token-usage--inline': inline }">
        <dl v-for="scope in usage" :key="scope.scope" class="message-token-usage__scope" :data-token-scope="scope.scope">
            <div class="message-token-usage__total" data-token-category="total">
                <dt>{{ $t(scope.label) }}</dt>
                <dd>{{ scope.total === null ? $t('session.messageTokens.unavailable') : $n(scope.total) }}</dd>
            </div>
            <div v-for="{ name, label } in categories" :key="name" :data-token-category="name">
                <dt>{{ $t(label) }}</dt>
                <dd>{{ scope.breakdown[name] === null ? $t('session.messageTokens.unavailable') : $n(scope.breakdown[name]) }}</dd>
            </div>
        </dl>
    </div>
</template>

<style scoped>
.message-token-usage {
    box-sizing: border-box;
    flex: 0 0 100%;
    margin: 0;
    padding: var(--wa-space-2xs) var(--wa-space-xs);
    border: 1px solid var(--wa-color-surface-border);
    border-radius: var(--wa-border-radius-s);
    background: var(--wa-color-surface-raised);
    color: var(--wa-color-text-normal);
    font-size: var(--wa-font-size-xs);
}

.message-token-usage:not(.message-token-usage--inline) {
    max-block-size: max(4rem, calc(var(--message-hover-available-height, 100vh) - 3.5rem));
    overflow-y: auto;
    overscroll-behavior: contain;
}

.message-token-usage--inline {
    width: fit-content;
    max-width: min(100%, 15rem);
    margin-block-start: var(--wa-space-2xs);
    margin-inline-start: auto;
}

.message-token-usage__scope {
    margin: 0;
}

.message-token-usage__scope + .message-token-usage__scope {
    margin-block-start: var(--wa-space-2xs);
    padding-block-start: var(--wa-space-2xs);
    border-block-start: 1px solid var(--wa-color-surface-border);
}

.message-token-usage__scope > div {
    display: grid;
    grid-template-columns: minmax(0, 1fr) fit-content(50%);
    align-items: baseline;
    gap: var(--wa-space-2xs);
}

.message-token-usage__total {
    font-weight: var(--wa-font-weight-semibold);
}

.message-token-usage [data-token-category="reasoning"] dt {
    padding-inline-start: var(--wa-space-xs);
}

.message-token-usage :is(dt, dd) {
    overflow-wrap: anywhere;
}

.message-token-usage dd {
    margin: 0;
    text-align: end;
    font-variant-numeric: tabular-nums;
}
</style>
