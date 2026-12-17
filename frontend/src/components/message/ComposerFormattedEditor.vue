<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { mountComposerRichEditor } from '../../utils/composerRichEditor.js'
import '@milkdown/kit/prose/view/style/prosemirror.css'

const props = defineProps({
    source: { type: String, required: true },
    label: { type: String, required: true },
    placeholder: { type: String, required: true },
    enterKeyHint: { type: String, required: true },
    handlers: { type: Object, required: true },
})
const emit = defineEmits(['ready', 'failed'])
const root = ref(null)
let editor, disposed = false

function updateAttributes() {
    editor?.setInputAttributes({
        'aria-label': props.label,
        'aria-placeholder': props.placeholder,
        'data-placeholder': props.placeholder,
        enterkeyhint: props.enterKeyHint,
    })
}
watch(() => [props.label, props.placeholder, props.enterKeyHint], updateAttributes)

onMounted(async () => {
    try {
        const instance = await mountComposerRichEditor(root.value, props.source, props.handlers)
        if (disposed) {
            await instance.destroy()
            return
        }
        editor = instance
        editor.apply(props.source)
        updateAttributes()
        emit('ready', editor)
    } catch (error) {
        if (!disposed) emit('failed', error)
    }
})

onBeforeUnmount(() => {
    disposed = true
    void editor?.destroy()
})
</script>

<template>
    <div ref="root" class="composer-formatted-editor"></div>
</template>
