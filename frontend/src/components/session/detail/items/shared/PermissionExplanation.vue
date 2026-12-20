<script setup>
import { computed } from 'vue'
import { formatPermissionExplanation } from '../../../../../utils/permissionExplanation'

const props = defineProps({
    text: { type: String, default: '' },
    generated: { type: Boolean, default: false },
})

const explanation = computed(() => props.generated ? props.text : formatPermissionExplanation(props.text))
</script>

<template>
    <p v-if="explanation" class="permission-explanation">{{ explanation }}</p>
</template>

<style scoped>
.permission-explanation {
    margin: 0 0 var(--wa-space-xs);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
}
</style>
