<script setup>
import { computed } from 'vue'
import { renderPermissionMarkdown } from '../../../../../utils/permissionMarkdown.js'

const props = defineProps({
    source: { type: String, required: true },
    concise: Boolean,
})
const html = computed(() => renderPermissionMarkdown(props.source, props.concise))
</script>

<template>
    <div v-scroll-shadow class="permission-markdown" v-html="html"></div>
</template>

<style scoped>
.permission-markdown {
    min-inline-size: 0;
    max-inline-size: 100%;
    max-block-size: min(12rem, 22dvh);
    overflow-y: auto;
    flex-shrink: 0;
    overflow-wrap: anywhere;
    white-space: normal;
}
.permission-markdown :deep(:is(p, ul, ol, pre, blockquote, h1, h2, h3, h4, h5, h6)) {
    margin: var(--wa-space-xs) 0;
    font-size: inherit;
}
.permission-markdown :deep(:is(ul, ol)) {
    padding-inline-start: 1.5em;
}
.permission-markdown :deep(ul) { list-style: disc; }
.permission-markdown :deep(ol) { list-style: decimal; }
.permission-markdown :deep(blockquote) {
    border-inline-start: 2px solid var(--wa-color-text-quiet);
    padding-inline-start: var(--wa-space-s);
}
.permission-markdown :deep(code) {
    background: var(--wa-color-surface-lowered);
    font-size: .95em;
    padding: 0 .2em;
}
.permission-markdown :deep(pre) {
    background: var(--wa-color-surface-lowered);
    padding: var(--wa-space-xs);
    white-space: pre-wrap;
}
.permission-markdown :deep(pre code) { padding: 0; }
</style>
