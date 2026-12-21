import { computed, inject, provide, shallowReactive, toValue } from 'vue'

export const TRANSCRIPT_ENTRY_MARKDOWN = Symbol('transcriptEntryMarkdown')

export function useTranscriptEntryControls(localGroup = false, ownTimestamp = null) {
    const row = inject('transcriptMessageControls', null)
    const enabled = computed(() => row?.insideThinkingGroup?.value || (row?.enabled.value && toValue(localGroup)))
    const timestamp = computed(() => toValue(ownTimestamp) ?? row?.timestamp.value ?? null)
    const markdown = shallowReactive(new Set())

    function register(body) {
        markdown.add(body)
        return () => markdown.delete(body)
    }

    const showRaw = computed(() => markdown.size > 0 && [...markdown].every(body => body.isRaw()))
    function toggleRaw() {
        const next = !showRaw.value
        for (const body of markdown) body.setRaw(next)
    }

    const copyable = computed(() => [...markdown].filter(body => body.copy))
    function copySource() {
        const bodies = copyable.value
        bodies[0]?.copy(bodies.map(body => body.source()).join('\n\n'))
    }

    provide(TRANSCRIPT_ENTRY_MARKDOWN, { enabled, register })
    return {
        enabled, timestamp, showRaw,
        toggleRaw: computed(() => markdown.size ? toggleRaw : null),
        copySource: computed(() => copyable.value.length ? copySource : null),
    }
}
