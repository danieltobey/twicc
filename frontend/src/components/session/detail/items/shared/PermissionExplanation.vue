<script setup>
import { useI18n } from 'vue-i18n'
import PermissionMarkdown from './PermissionMarkdown.vue'

defineProps({
    text: { type: String, default: '' },
    generated: { type: Boolean, default: false },
    concise: { type: Boolean, default: true },
})
const { t } = useI18n()
</script>

<template>
    <div v-if="text?.trim()" class="permission-explanation">
        <strong>{{ t(generated ? 'session.approval.generatedSummary' : 'session.approval.providerExplanation') }}</strong>
        <span v-if="generated">{{ " " + text }}</span>
        <PermissionMarkdown v-else :source="text" :concise="concise" />
    </div>
</template>

<style scoped>
.permission-explanation {
    margin: 0 0 var(--wa-space-xs);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
}
</style>
