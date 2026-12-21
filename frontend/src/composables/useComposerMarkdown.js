import { computed, defineAsyncComponent, nextTick, ref, shallowRef, watch } from 'vue'
import { composerHistoryKey, continueComposerList, createComposerHistory, editComposerMarkdown } from '../utils/composerMarkdown.js'
import { isComposingKeyEvent } from '../utils/sendWithEnter.js'

export const ComposerFormattedEditor = defineAsyncComponent(() => import('../components/message/ComposerFormattedEditor.vue'))

export function useComposerMarkdown({ messageText, textareaRef, settings, sessionId, onInput, measure, restoreScroll }) {
    const editor = shallowRef(null)
    const linkDialog = ref(null)
    const recovery = ref(null)
    const richFailed = ref(false)
    const wantsFormatted = computed(() => settings.composerMarkdownView === 'formatted' && !richFailed.value)
    const ready = computed(() => wantsFormatted.value && !!editor.value)
    const busy = computed(() => wantsFormatted.value && !editor.value)
    const history = createComposerHistory()
    let beforeInput = null, composition = false, pendingMode = null, externalEdit = null
    let pendingSelection = null, focusAfterSwitch = false, linkSelection = null
    let toolbarHadFocus = false, focusAfterLink = false

    const raw = () => textareaRef.value?.shadowRoot?.querySelector('textarea')
    function selection() {
        if (ready.value) return editor.value.selection()
        const field = raw()
        if (!field) return { anchor: messageText.value.length, head: messageText.value.length }
        return field.selectionDirection === 'backward'
            ? { anchor: field.selectionEnd, head: field.selectionStart }
            : { anchor: field.selectionStart, head: field.selectionEnd }
    }
    function setSelection(anchor, head = anchor) {
        if (ready.value) editor.value.setSelection(anchor, head)
        else raw()?.setSelectionRange(Math.min(anchor, head), Math.max(anchor, head), anchor > head ? 'backward' : 'forward')
    }
    function focus() {
        if (ready.value) editor.value.focus()
        else textareaRef.value?.focus()
    }
    function hasFocus() {
        return ready.value ? editor.value.hasFocus() : document.activeElement === textareaRef.value
    }
    function field() {
        if (!ready.value) return raw()
        const { anchor, head } = selection()
        return { value: messageText.value, selectionStart: Math.min(anchor, head), selectionEnd: Math.max(anchor, head),
            setSelectionRange: setSelection }
    }
    function write(text, nextSelection = selection(), { record = true } = {}) {
        if (record) history.record(messageText.value, text, selection(), nextSelection)
        messageText.value = text
        if (textareaRef.value) textareaRef.value.value = text
        const input = raw()
        if (input && input.value !== text) input.value = text
        if (ready.value) editor.value.apply(text)
        setSelection(nextSelection.anchor, nextSelection.head)
        measure()
    }
    function undo(event, reverse) {
        if (composition || isComposingKeyEvent(event)) return false
        event.preventDefault()
        const edit = history.move(messageText.value, reverse)
        if (edit) write(edit.text, edit.selection, { record: false })
        return true
    }
    function continueList({ handleFormatted = false } = {}) {
        if (composition) return false
        if (ready.value) return handleFormatted && !editor.value.isComposing() && editor.value.continueList()
        const edit = continueComposerList(messageText.value, selection())
        if (!edit) return false
        write(edit.text, edit.selection)
        return true
    }
    function onHistoryKey(event) {
        const action = composerHistoryKey(event)
        return action ? undo(event, action === 'undo') : false
    }
    function onBeforeInput(event) {
        if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
            return undo(event, event.inputType === 'historyUndo')
        }
        beforeInput = { selection: selection(), kind: event.inputType }
        return false
    }
    function input(source, next, previous, kind) {
        history.record(messageText.value, source, previous ?? beforeInput?.selection ?? next, next,
            composition ? null : (kind ?? beforeInput?.kind))
        beforeInput = null
        onInput(source, Math.min(next.anchor, next.head))
    }
    function switchMode(formatted, focusIntent = hasFocus() || toolbarHadFocus) {
        toolbarHadFocus = false
        if (formatted === (settings.composerMarkdownView === 'formatted') && !richFailed.value) return
        if (composition || editor.value?.isComposing()) {
            pendingMode = { formatted, focusIntent }
            return
        }
        const position = selection()
        pendingSelection = position
        focusAfterSwitch = focusIntent
        const restore = restoreScroll()
        if (formatted) {
            recovery.value = null
            richFailed.value = false
            settings.composerMarkdownView = 'formatted'
        } else {
            settings.composerMarkdownView = 'raw'
            editor.value = null
            nextTick(() => {
                setSelection(position.anchor, position.head)
                if (focusIntent) focus()
                measure()
                restore()
            })
        }
    }
    function editorReady(instance) {
        const restore = restoreScroll()
        editor.value = instance
        const position = pendingSelection
        const shouldFocus = focusAfterSwitch
        pendingSelection = null
        focusAfterSwitch = false
        if (position) setSelection(position.anchor, position.head)
        if (shouldFocus) nextTick(focus)
        nextTick(restore)
    }
    function fail(candidate = '') {
        recovery.value = { candidate }
        const restore = restoreScroll()
        const shouldFocus = hasFocus()
        richFailed.value = true
        editor.value = null
        nextTick(() => {
            if (shouldFocus) focus()
            measure()
            restore()
        })
    }
    function applyExternal(text) {
        if (ready.value && editor.value.isComposing()) {
            externalEdit = { base: messageText.value, text }
        } else {
            const caret = text.length
            write(text, { anchor: caret, head: caret }, { record: false })
            history.clear()
        }
    }
    function compositionEnd() {
        composition = false
        window.setTimeout(() => {
            if (externalEdit) {
                const { base, text } = externalEdit
                externalEdit = null
                applyExternal(text.startsWith(base) ? messageText.value + text.slice(base.length) : text)
            }
            if (pendingMode != null) {
                const { formatted, focusIntent } = pendingMode
                pendingMode = null
                switchMode(formatted, focusIntent)
            }
        }, 0)
    }
    function format(action, value) {
        if (busy.value || composition || editor.value?.isComposing()) return
        const keepFocus = hasFocus() || toolbarHadFocus
        toolbarHadFocus = false
        if (action === 'link') {
            linkSelection = selection()
            const { anchor, head } = linkSelection
            const selected = messageText.value.slice(Math.min(anchor, head), Math.max(anchor, head))
            const existing = ready.value ? editor.value.getLink() : rawLink(messageText.value, anchor, head)
            if (existing) linkSelection = { ...linkSelection, from: existing.from, to: existing.to }
            focusAfterLink = keepFocus
            linkDialog.value?.open(existing ?? { label: selected, href: '' })
            return
        }
        if (ready.value) editor.value.format(action, value)
        else {
            const edit = editComposerMarkdown(messageText.value, selection(), action, value)
            if (edit) write(edit.text, edit.selection)
        }
        if (keepFocus && !hasFocus()) nextTick(focus)
    }
    function saveLink(value) {
        if (!linkSelection) return
        const { anchor, head, from, to } = linkSelection
        setSelection(anchor, head)
        if (ready.value) editor.value.format('link', { href: value.href, text: value.label || value.href })
        else {
            const edit = editComposerMarkdown(messageText.value, linkSelection, 'link', { ...value, from, to })
            if (edit) write(edit.text, edit.selection)
        }
        linkSelection = null
    }
    function closeLink() {
        const position = linkSelection
        const shouldFocus = focusAfterLink
        linkSelection = null
        focusAfterLink = false
        requestAnimationFrame(() => {
            if (shouldFocus) focus()
            if (position) setSelection(position.anchor, position.head)
        })
    }
    watch(sessionId, () => {
        history.clear()
        editor.value = null
        externalEdit = pendingMode = pendingSelection = beforeInput = null
        recovery.value = null
        richFailed.value = false
        toolbarHadFocus = false
    }, { flush: 'sync' })

    return {
        editor, linkDialog, recovery, wantsFormatted, ready, busy, history, selection, setSelection,
        focus, hasFocus, field, write, onBeforeInput, onHistoryKey, continueList, input, applyExternal,
        switchMode, editorReady, fail, format, saveLink, closeLink, compositionEnd, isComposing: () => composition,
        captureToolbarFocus: () => { toolbarHadFocus = hasFocus() },
        clearToolbarFocus: () => { toolbarHadFocus = false },
        compositionStart: () => { composition = true },
    }
}

function rawLink(source, anchor, head) {
    const first = Math.min(anchor, head), last = Math.max(anchor, head)
    const offset = first ? source.lastIndexOf('\n', first - 1) + 1 : 0
    const end = source.indexOf('\n', last)
    for (const link of source.slice(offset, end < 0 ? source.length : end).matchAll(/(?<!!)\[([^\]\n]*)\]\((?:<([^>\n]+)>|([^ )\n]+))\)/g)) {
        const from = offset + link.index, to = from + link[0].length
        if (first >= from && last <= to) return { from, to, label: link[1], href: link[2] ?? link[3] }
    }
    return null
}
