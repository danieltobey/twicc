<script setup>
import { nextTick, ref, useId } from 'vue'

const emit = defineEmits(['save', 'closed'])
const formId = useId()
const dialog = ref(null)
const labelInput = ref(null)
const saveButton = ref(null)
const label = ref('')
const href = ref('')
const invalid = ref(false)

function open(fields) {
    label.value = fields.label
    href.value = fields.href
    invalid.value = false
    dialog.value.open = true
}
defineExpose({ open })

async function onShow() {
    await nextTick()
    saveButton.value?.setAttribute('form', formId)
    labelInput.value?.focus()
    const input = labelInput.value?.shadowRoot?.querySelector('input')
    input?.setSelectionRange(label.value.length, label.value.length)
}

function save() {
    const destination = href.value.trim()
    const scheme = /^[a-z][a-z0-9+.-]*:/i.exec(destination)?.[0]?.toLowerCase()
    if (!destination || /[\r\n]/.test(destination) || (scheme && !['http:', 'https:', 'mailto:'].includes(scheme))) {
        invalid.value = true
        return
    }
    emit('save', { label: label.value.trim(), href: destination })
    dialog.value.open = false
}
</script>

<template>
    <wa-dialog ref="dialog" :label="$t('composer.markdown.link')" class="composer-link-dialog"
        @wa-after-show.self="onShow" @wa-after-hide.self="emit('closed')">
        <form :id="formId" class="composer-link-form" @submit.prevent="save">
            <wa-input ref="labelInput" :label="$t('composer.markdown.linkLabel')" :value.prop="label"
                @input="label = $event.target.value"></wa-input>
            <wa-input :label="$t('composer.markdown.linkDestination')" :value.prop="href"
                @input="href = $event.target.value; invalid = false"></wa-input>
            <wa-callout v-if="invalid" variant="danger">{{ $t('composer.markdown.invalidLink') }}</wa-callout>
        </form>
        <wa-button slot="footer" @click="dialog.open = false">{{ $t('common.actions.cancel') }}</wa-button>
        <wa-button ref="saveButton" slot="footer" variant="brand" type="submit">{{ $t('common.actions.apply') }}</wa-button>
    </wa-dialog>
</template>

<style scoped>
.composer-link-dialog { --width: min(25rem, calc(100vw - 2rem)); }
.composer-link-form { display: grid; gap: var(--wa-space-m); }
</style>
