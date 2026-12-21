<script setup>
import { inject, provide } from 'vue'
import MarkdownContent from '../ui/MarkdownContent.vue'
import { FOOTER_MARKDOWN_VIEW_CONTEXT, MARKDOWN_RENDER_VIEW_CONTEXT } from '../../composables/streamPublicationKeys.js'

defineProps({
    source: { type: String, default: '' },
})

// Footer prompts stay readable while the transcript is empty or loading.
const footerView = inject(FOOTER_MARKDOWN_VIEW_CONTEXT, null)
if (footerView !== null) provide(MARKDOWN_RENDER_VIEW_CONTEXT, footerView)
</script>

<template>
    <MarkdownContent class="question-markdown" :source="source || ''" :show-toolbar="false" />
</template>

<style scoped>
.question-markdown {
    min-inline-size: 0;
    max-inline-size: 100%;
    overflow-wrap: anywhere;
}

.question-markdown :deep(.markdown-body) {
    font-size: inherit;
}
</style>
