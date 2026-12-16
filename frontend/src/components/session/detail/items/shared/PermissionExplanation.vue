<script setup>
import { computed } from 'vue'
import { formatPermissionExplanation } from '../../../../../utils/permissionExplanation'

const props = defineProps({
    text: { type: String, default: '' },
})

const explanation = computed(() => formatPermissionExplanation(props.text))
</script>

<template>
    <p v-if="explanation" class="permission-explanation">{{ explanation }}</p>
</template>

<style scoped>
.permission-explanation {
    margin: 0 0 var(--wa-space-xs);
    white-space: normal;
    overflow-wrap: anywhere;
}
</style>
