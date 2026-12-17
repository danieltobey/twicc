const MAX_UNDO_EDITS = 200
const TYPING_INTERVAL = 750

// Record changed text only. Both views replay the same source edit and selection.
export function createComposerHistory() {
    const undo = [], redo = []

    function record(before, after, fromSelection, toSelection, kind, time = Date.now()) {
        if (before === after) return
        let from = 0
        let oldEnd = before.length, newEnd = after.length
        while (from < oldEnd && from < newEnd && before[from] === after[from]) from++
        while (oldEnd > from && newEnd > from && before[oldEnd - 1] === after[newEnd - 1]) {
            oldEnd--
            newEnd--
        }
        const deleted = before.slice(from, oldEnd)
        const inserted = after.slice(from, newEnd)
        const previous = undo.at(-1)
        if (kind === 'insertText' && previous?.kind === kind && time - previous.time < TYPING_INTERVAL
            && !deleted && !previous.deleted && from === previous.from + previous.inserted.length && !inserted.includes('\n')) {
            previous.inserted += inserted
            previous.toSelection = toSelection
            previous.time = time
        } else {
            undo.push({ from, deleted, inserted, fromSelection, toSelection, kind, time })
            if (undo.length > MAX_UNDO_EDITS) undo.shift()
        }
        redo.length = 0
    }

    function move(text, reverse) {
        const from = reverse ? undo : redo
        const to = reverse ? redo : undo
        const edit = from.at(-1)
        if (!edit) return null
        const oldText = reverse ? edit.inserted : edit.deleted
        const newText = reverse ? edit.deleted : edit.inserted
        if (text.slice(edit.from, edit.from + oldText.length) !== oldText) return null
        from.pop()
        to.push(edit)
        return {
            text: text.slice(0, edit.from) + newText + text.slice(edit.from + oldText.length),
            selection: reverse ? edit.fromSelection : edit.toSelection,
        }
    }

    return { record, move, clear() { undo.length = redo.length = 0 } }
}

export function composerHistoryKey(event) {
    if (!(event.metaKey || event.ctrlKey) || event.altKey || event.isComposing || event.keyCode === 229) return null
    const key = event.key.toLowerCase()
    if (key === 'z') return event.shiftKey ? 'redo' : 'undo'
    if (key === 'y' && !event.metaKey && !event.shiftKey) return 'redo'
    return null
}

function replace(source, start, end, value, anchor = start + value.length, head = anchor) {
    return { text: source.slice(0, start) + value + source.slice(end), selection: { anchor, head } }
}

function surround(source, start, end, prefix, suffix = prefix) {
    const text = source.slice(start, end)
    if (text && text.startsWith(prefix) && text.endsWith(suffix) && text.length >= prefix.length + suffix.length) {
        const bare = text.slice(prefix.length, text.length - suffix.length)
        return replace(source, start, end, bare, start, start + bare.length)
    }
    if (source.slice(Math.max(0, start - prefix.length), start) === prefix
        && source.startsWith(suffix, end)) {
        return replace(source, start - prefix.length, end + suffix.length, text,
            start - prefix.length, end - prefix.length)
    }
    return replace(source, start, end, prefix + text + suffix, start + prefix.length, end + prefix.length)
}

function longestBacktickRun(source) {
    let length = 0
    for (const match of source.matchAll(/`+/g)) length = Math.max(length, match[0].length)
    return length
}

export function editComposerMarkdown(source, selection, action, value) {
    const start = Math.min(selection.anchor, selection.head), end = Math.max(selection.anchor, selection.head)
    const selected = source.slice(start, end)
    if (action === 'bold' || action === 'italic') return surround(source, start, end, action === 'bold' ? '**' : '*')
    if (action === 'inlineCode') {
        const prefix = /(`+)$/.exec(source.slice(0, start))?.[0]
        if (prefix && source.startsWith(prefix, end) && !selected.startsWith('`') && !selected.endsWith('`')) {
            return surround(source, start, end, prefix)
        }
        const marker = '`'.repeat(longestBacktickRun(selected) + 1)
        const padding = /^`|`$|^ .* $/s.test(selected) ? ' ' : ''
        return surround(source, start, end, marker + padding, padding + marker)
    }
    if (action === 'link') {
        const label = (value.label || selected || value.href).replace(/[\\[\]]/g, '\\$&')
        const href = value.href.replace(/[\\<>]/g, '\\$&')
        return replace(source, value.from ?? start, value.to ?? end, `[${label}](<${href}>)`)
    }

    const first = start ? source.lastIndexOf('\n', start - 1) + 1 : 0
    const lineEnd = source.indexOf('\n', end > start && source[end - 1] === '\n' ? end - 1 : end)
    const last = lineEnd === -1 ? source.length : lineEnd
    const block = source.slice(first, last)
    if (action === 'codeBlock') {
        const marker = '`'.repeat(Math.max(3, longestBacktickRun(block) + 1))
        const prefix = marker + '\n'
        return replace(source, first, last, prefix + block + '\n' + marker, first + prefix.length, first + prefix.length + block.length)
    }

    const lines = block.split('\n')
    const matcher = {
        heading: /^ {0,3}#{1,6}(?:[ \t]+|$)/,
        bulletList: /^(\s*)[-+*] /,
        orderedList: /^(\s*)\d+[.)] /,
        quote: /^ {0,3}> ?/,
    }[action]
    if (!matcher) return null
    const remove = lines.every(line => matcher.test(line))
        && (action !== 'heading' || lines.every(line => line.startsWith('#'.repeat(value) + ' ')))
    const output = lines.map((line, index) => {
        if (remove) return line.replace(matcher, action.endsWith('List') ? '$1' : '')
        if (action === 'heading') return '#'.repeat(value) + ' ' + line.replace(matcher, '')
        if (action === 'quote') return '> ' + line
        const indent = /^\s*/.exec(line)[0]
        return indent + (action === 'bulletList' ? '- ' : `${index + 1}. `)
            + line.slice(indent.length).replace(/^(?:[-+*]|\d+[.)]) /, '')
    }).join('\n')
    if (start === end) {
        const relative = Math.min(output.length, Math.max(0, start - first + output.length - block.length))
        return replace(source, first, last, output, first + relative)
    }
    return replace(source, first, last, output, first, first + output.length)
}
