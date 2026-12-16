const sentences = new Intl.Segmenter(undefined, { granularity: 'sentence' })

export function formatPermissionExplanation(text) {
    if (typeof text !== 'string') return ''

    const entries = sentences.segment(text.trim())[Symbol.iterator]()
    const first = entries.next().value?.segment ?? ''
    const second = entries.next().value?.segment ?? ''
    return (first + second).trim()
}
