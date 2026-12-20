import MarkdownIt from 'markdown-it'
import { diffChars } from 'diff'
import {
    Editor, defaultValueCtx, documentSerializerCtx, editorViewCtx, editorViewOptionsCtx,
    markdownSourceKey, preserveSourceCtx, remarkCtx, rootCtx, serializerCtx, sourceParserCtx,
} from '@milkdown/kit/core'
import {
    commonmark, remarkPreserveEmptyLinePlugin, syncHeadingIdPlugin, findLink, setLinkCommand, toggleBlockquoteCommand, toggleBulletListCommand,
    toggleEmphasisCommand, toggleInlineCodeCommand, toggleOrderedListCommand, toggleStrongCommand, splitListItemCommand,
    wrapInHeadingCommand,
} from '@milkdown/kit/preset/commonmark'
import { gfm } from '@milkdown/kit/preset/gfm'
import { setBlockType } from '@milkdown/kit/prose/commands'
import { liftListItem } from '@milkdown/kit/prose/schema-list'
import { Selection, TextSelection } from '@milkdown/kit/prose/state'
import { $node, $remark, callCommand, setMarkdown } from '@milkdown/kit/utils'
import { installColonBlocks } from './markdownColonBlocks.js'
import { installDetailsBlocks } from './markdownDetails.js'

const specialBlocks = new MarkdownIt({ html: false })
installColonBlocks(specialBlocks)
installDetailsBlocks(specialBlocks)

const verbatim = $node('composerVerbatim', () => ({
    group: 'block',
    content: 'text*',
    marks: '',
    code: true,
    isolating: true,
    toDOM: () => ['pre', { class: 'composer-verbatim' }, ['code', 0]],
    parseMarkdown: {
        match: node => node.type === 'composerVerbatim',
        runner: (state, node, type) => {
            state.openNode(type)
            if (node.value) state.addText(node.value)
            state.closeNode()
        },
    },
    toMarkdown: {
        match: node => node.type.name === 'composerVerbatim',
        runner: (state, node) => state.addNode('html', undefined, node.textContent),
    },
}))

// Consume complete root nodes when a TwiCC block interrupts an ordinary
// Markdown paragraph. That paragraph stays verbatim too, so its source can
// never be escaped, dropped, or interpreted as a different TwiCC block.
const protectTwiCC = $remark('composerVerbatim', () => () => (tree, file) => {
    const source = String(file.value ?? '')
    if (!/(?:^|\n)[ \t]*(?:::{1,}|<details\b)/i.test(source)) return
    const lines = [0]
    for (let index = 0; index < source.length; index++) if (source[index] === '\n') lines.push(index + 1)
    const ranges = specialBlocks.parse(source, {}).filter(token => token.level === 0
        && /^(?:colon_line|container_open|details_open)$/.test(token.type) && token.map)
        .map(({ map: [from, to] }) => [lines[from], (lines[to] ?? (source.length + 1)) - 1])
    if (!ranges.length) return

    let at = 0
    const children = []
    for (let index = 0; index < tree.children.length; index++) {
        const child = tree.children[index]
        const from = child.position?.start.offset
        const to = child.position?.end.offset
        while (ranges[at]?.[1] <= from) at++
        const range = ranges[at]
        if (from == null || to == null || !range || range[0] >= to) {
            children.push(child)
            continue
        }
        let last = child
        let lastOffset = Math.max(to, range[1])
        while (tree.children[index + 1]?.position?.start.offset < lastOffset) {
            last = tree.children[++index]
            lastOffset = Math.max(lastOffset, last.position.end.offset)
        }
        const start = Math.min(from, range[0])
        children.push({
            type: 'composerVerbatim',
            value: source.slice(start, lastOffset),
            position: {
                start: { ...child.position.start, offset: start },
                end: { ...last.position.end, offset: lastOffset },
            },
        })
    }
    tree.children = children
})

const inlineCommands = {
    bold: toggleStrongCommand,
    italic: toggleEmphasisCommand,
    inlineCode: toggleInlineCodeCommand,
    bulletList: toggleBulletListCommand,
    orderedList: toggleOrderedListCommand,
    quote: toggleBlockquoteCommand,
    heading: wrapInHeadingCommand,
    link: setLinkCommand,
}

function invariantText(layout, from, to) {
    return layout.source.slice(from, to)
}

function outerUnchanged(previous, next) {
    let left = 0, right = 0
    const common = Math.min(previous.childCount, next.childCount)
    while (left < common && previous.child(left) === next.child(left)) left++
    while (right < common - left
        && previous.child(previous.childCount - 1 - right) === next.child(next.childCount - 1 - right)) right++
    return { left, right }
}

function alignSourceBlocks(layout, doc) {
    const parsedBlocks = layout.parsedBlocks ?? layout.blocks
    if (!parsedBlocks) return layout
    if (doc.childCount === layout.doc.childCount) return { ...layout, parsedBlocks, blocks: parsedBlocks }
    const blocks = []
    let cursor = 0
    doc.forEach(node => {
        const parsed = layout.doc.maybeChild(cursor)
        if (node.isTextblock && !node.childCount && (!parsed || parsed.childCount || node.type !== parsed.type)) {
            // A blank paragraph can exist in the editor between two source
            // blocks without creating a Markdown node of its own.
            blocks.push(null)
            return
        }
        blocks.push(parsed?.type === node.type ? (parsedBlocks[cursor++] ?? null) : null)
    })
    return { ...layout, parsedBlocks, blocks }
}

// The transaction tells us which top-level nodes did not change. Compare
// their source spans, the exact gaps between consecutive untouched blocks,
// and detached link definitions before allowing the serialization to escape.
export function keepsUntouchedMarkdown(before, after, previous, next, unchanged = outerUnchanged(previous, next)) {
    if (before.source === after.source) return true
    if (!before.source.trim()) return true
    const { left, right } = unchanged

    if (!before.blocks || !after.blocks) return left === 0 && right === 0 && before.detached.length === 0

    const prefixEnd = layout => layout.blocks.slice(0, left).findLast(Boolean)?.to ?? 0
    if (invariantText(before, 0, prefixEnd(before)) !== invariantText(after, 0, prefixEnd(after))) return false
    const suffix = (layout, doc) => {
        if (!right) return ''
        const start = layout.blocks.slice(doc.childCount - right).find(Boolean)?.from
        return start == null ? '' : layout.source.slice(start)
    }
    if (suffix(before, previous) !== suffix(after, next)) return false

    const definitions = new Map(after.detached.map(span => [span.id, invariantText(after, span.from, span.to)]))
    return before.detached.every(span => definitions.get(span.id) === invariantText(before, span.from, span.to))
}

const containers = { bullet_list: 'list', ordered_list: 'list', list_item: 'listItem', blockquote: 'blockquote' }

// A changed list is one top-level block to Milkdown. Keep the original source
// of unchanged items within it as well, after validating the resulting tree.
function listItemSpans(layout, doc, left, right, parser) {
    const items = new Map()
    function visit(node, markdown, offset) {
        if (node.type.name === 'list_item') items.set(node, {
            from: offset + markdown.position.start.offset,
            to: offset + markdown.position.end.offset,
            column: markdown.position.start.column,
        })
        let index = 0
        node.forEach(child => {
            const wanted = containers[child.type.name]
            if (!wanted) return
            const children = markdown.children ?? []
            while (index < children.length && children[index].type !== wanted) index++
            if (index < children.length) visit(child, children[index++], offset)
        })
    }
    for (let index = left; index < doc.childCount - right; index++) {
        const node = doc.child(index)
        const type = containers[node.type.name]
        const span = layout.blocks?.[index]
        if (!type || !span) continue
        const parsed = parser.parse(invariantText(layout, span.from, span.to)).children
        if (parsed.length === 1 && parsed[0].type === type) visit(node, parsed[0], span.from)
    }
    return items
}

function restoreUnchangedListItems(before, candidate, previous, next, parser, { left, right }) {
    const oldItems = listItemSpans(before, previous, left, right, parser)
    if (!oldItems.size) return candidate.source
    let end = -1
    const chunks = []
    for (const [node, span] of listItemSpans(candidate, next, left, right, parser)) {
        // Parent items precede their children. A preserved parent already
        // covers its nested items, so only replace each source span once.
        if (span.from < end) continue
        const old = oldItems.get(node)
        if (!old || old.column !== span.column) continue
        chunks.push(candidate.source.slice(Math.max(0, end), span.from), invariantText(before, old.from, old.to))
        end = span.to
    }
    if (end < 0) return candidate.source
    chunks.push(candidate.source.slice(end))
    return chunks.join('')
}

function selectionMap(doc, layout, docPosition, sourcePosition, bias) {
    if (docPosition != null && docPosition >= doc.content.size) return layout.source.length
    if (sourcePosition != null && sourcePosition >= layout.source.length) return Selection.atEnd(doc).head
    let block, blockOffset, span, last
    doc.forEach((node, offset, index) => {
        if (block) return
        const candidate = layout.blocks?.[index]
        if (docPosition != null ? docPosition <= offset + node.nodeSize : candidate && sourcePosition <= candidate.to) {
            block = node
            blockOffset = offset
            span = candidate
        }
        if (candidate) last = candidate.to
    })
    if (!block || !span) return docPosition != null ? (last ?? layout.source.length) : Selection.atEnd(doc).head
    const raw = layout.source.slice(span.from, span.to)
    let visible = ''
    const positions = []
    block.descendants((node, pos) => {
        if (node.isText) {
            visible += node.text
            for (let index = 0; index < node.text.length; index++) positions.push(blockOffset + pos + 1 + index)
        } else if (node.type.name === 'hardbreak' || node.type.name === 'hard_break') {
            visible += '\n'
            positions.push(blockOffset + pos + 1)
        }
    })
    if (!positions.length) return docPosition != null ? span.from : Selection.near(doc.resolve(blockOffset), 1).head

    const rawPosition = sourcePosition == null ? null : Math.max(0, sourcePosition - span.from)
    const visiblePosition = docPosition == null ? null : positions.findIndex(pos => pos >= docPosition)
    const diffs = raw === visible ? [{ count: raw.length }] : diffChars(raw, visible, { maxEditLength: 1200 })
    let sourceIndex = 0, textIndex = 0, left = 0, right = raw.length
    for (const piece of diffs ?? []) {
        if (piece.removed) {
            if (rawPosition != null && rawPosition <= sourceIndex + piece.count) break
            sourceIndex += piece.count
        } else if (piece.added) {
            if (visiblePosition != null && visiblePosition >= 0 && visiblePosition < textIndex + piece.count) {
                left = right = sourceIndex
                break
            }
            textIndex += piece.count
        } else {
            if (rawPosition != null && rawPosition < sourceIndex + piece.count) {
                textIndex += Math.max(0, rawPosition - sourceIndex)
                break
            }
            if (visiblePosition != null && visiblePosition >= 0 && visiblePosition < textIndex + piece.count) {
                right = sourceIndex + visiblePosition - textIndex
                if (visiblePosition > textIndex) left = right
                break
            }
            sourceIndex += piece.count
            textIndex += piece.count
            left = sourceIndex
        }
    }
    if (docPosition != null) return span.from + (bias < 0 ? left : right)
    return positions[textIndex] ?? positions.at(-1) + 1
}

export function escapeMultilinePaste(text) {
    // Paste visible text. Keep the line endings without turning punctuation
    // into Markdown or introducing serializer-only empty paragraph tags.
    return text.replace(/[\\`*_\[\]<>~&|]/g, '\\$&')
        .replace(/^( {0,3})([#:+.=-])(?=[ \t#:+.=-]|$)/gm, '$1\\$2')
        .replace(/^( {0,3}\d{1,9})([.)])(?=[ \t]|$)/gm, '$1\\$2')
}

export async function mountComposerRichEditor(root, initialSource, handlers) {
    let layout, view, applying = false
    let inputAttributes = {}
    const attributes = state => ({
        role: 'textbox', 'aria-multiline': 'true', 'data-composer-focus': '',
        'data-empty': String(state.doc.childCount === 1 && state.doc.firstChild.type.name === 'paragraph'
            && state.doc.firstChild.childCount === 0),
        ...inputAttributes,
    })
    const editor = Editor.make().config(ctx => {
        ctx.set(rootCtx, root)
        ctx.set(defaultValueCtx, initialSource)
        ctx.set(preserveSourceCtx, true)
        ctx.set(editorViewOptionsCtx, {
            attributes,
            // Keep image Markdown intact, with an inert element instead of a network request.
            nodeViews: {
                image(node) {
                    const dom = document.createElement('span')
                    dom.className = 'composer-inert-image'
                    dom.textContent = node.attrs.alt || node.attrs.src
                    return { dom }
                },
            },
            handleDOMEvents: {
                keydown: (_view, event) => handlers.keydown(event),
                beforeinput: (_view, event) => handlers.beforeinput(event),
                compositionstart: () => { handlers.compositionStart(); return false },
                compositionend: () => { handlers.compositionEnd(); return false },
                paste(editorView, event) {
                    handlers.paste(event)
                    if (!event.defaultPrevented) {
                        event.preventDefault()
                        const plain = event.clipboardData?.getData('text/plain')?.replace(/\r\n?/g, '\n')
                        if (plain?.includes('\n') && !editorView.state.selection.$from.parent.type.spec.code) {
                            const before = readSelection(editorView.state)
                            const from = Math.min(before.anchor, before.head), to = Math.max(before.anchor, before.head)
                            const inserted = escapeMultilinePaste(plain)
                            const source = layout.source.slice(0, from) + inserted + layout.source.slice(to)
                            applyMarkdown(source)
                            const caret = from + inserted.length
                            setSelection(caret)
                            handlers.input(source, { anchor: caret, head: caret }, before, 'paste')
                        } else if (plain) editorView.dispatch(editorView.state.tr.insertText(plain).scrollIntoView())
                    }
                    return true
                },
                copy(editorView, event) { return copy(editorView, event, false) },
                cut(editorView, event) { return copy(editorView, event, true) },
                click(_view, event) {
                    if (!event.target.closest?.('a')) return false
                    event.preventDefault()
                    return true
                },
            },
            dispatchTransaction(transaction) {
                const previous = this.state
                const state = previous.apply(transaction)
                this.updateState(state)
                if (!transaction.docChanged || applying || !layout) return
                let source = ctx.get(documentSerializerCtx)(state.doc, markdownSourceKey.getState(state))
                if (!layout.source.endsWith('\n') && source.endsWith('\n')) source = source.slice(0, -1)
                if (source === layout.source) {
                    layout = alignSourceBlocks(layout, state.doc)
                    return
                }
                let candidate = readSource(source, state.doc)
                const unchanged = outerUnchanged(previous.doc, state.doc)
                if (!keepsUntouchedMarkdown(layout, candidate, previous.doc, state.doc, unchanged)) {
                    handlers.preservationError(source)
                    return
                }
                const restored = restoreUnchangedListItems(layout, candidate, previous.doc, state.doc, ctx.get(remarkCtx), unchanged)
                if (restored !== source) {
                    const preserved = readSource(restored, state.doc)
                    if (!preserved.doc.eq(state.doc) && !preserved.doc.eq(candidate.doc)) {
                        handlers.preservationError(source)
                        return
                    }
                    candidate = preserved
                    source = restored
                }
                const before = readSelection(previous)
                layout = candidate
                handlers.input(source, readSelection(state), before, transaction.getMeta('uiEvent'))
            },
        })
    }).use(commonmark.filter(plugin => plugin !== syncHeadingIdPlugin && !remarkPreserveEmptyLinePlugin.includes(plugin)))
        .use(gfm).use(verbatim).use(protectTwiCC)

    function readSource(source, doc = view.state.doc) {
        const result = editor.ctx.get(sourceParserCtx)(source)
        const parsed = result.source ?? { source, blocks: null, detached: [], doc: result.doc }
        return alignSourceBlocks(parsed, doc)
    }

    function readSelection(state = view.state) {
        const { anchor, head } = state.selection
        const backwards = anchor > head
        const start = selectionMap(state.doc, layout, Math.min(anchor, head), null, 1)
        const end = anchor === head ? start : selectionMap(state.doc, layout, Math.max(anchor, head), null, -1)
        return backwards ? { anchor: end, head: start } : { anchor: start, head: end }
    }

    function applyMarkdown(source) {
        if (layout.source === source) return
        applying = true
        try {
            editor.action(setMarkdown(source, { origin: 'composer', deferWhileComposing: false }))
            layout = readSource(source)
        } finally {
            applying = false
        }
    }

    function setSelection(anchor, head = anchor) {
        const { doc, tr } = view.state
        const a = selectionMap(doc, layout, null, anchor)
        const b = anchor === head ? a : selectionMap(doc, layout, null, head)
        view.dispatch(tr.setSelection(TextSelection.between(doc.resolve(a), doc.resolve(b))))
    }

    function copy(editorView, event, cut) {
        const { state } = editorView
        if (state.selection.empty || !event.clipboardData) return false
        const selected = state.selection.content()
        const doc = state.schema.topNodeType.createAndFill(null, selected.content)
        if (!doc) return false
        event.preventDefault()
        event.clipboardData.setData('text/plain', editor.ctx.get(serializerCtx)(doc).replace(/\n$/, ''))
        if (cut) editorView.dispatch(state.tr.deleteSelection())
        return true
    }

    try {
        await editor.create()
        view = editor.ctx.get(editorViewCtx)
        layout = readSource(initialSource)
        return {
            selection: readSelection,
            getLink() {
                const link = findLink(view.state, view.state.schema.marks.link)
                return link ? { label: view.state.doc.textBetween(link.from, link.to), href: link.href } : null
            },
            setSelection,
            apply: applyMarkdown,
            continueList() {
                const { state } = view
                const { $from, $to } = state.selection
                const itemType = state.schema.nodes.list_item
                const item = $from.node(-1)
                if (!$from.sameParent($to) || item?.type !== itemType) return false
                if (!$from.parent.content.size && item.childCount === 1) {
                    return liftListItem(itemType)(state, view.dispatch)
                }
                return editor.action(callCommand(splitListItemCommand.key))
            },
            format(action, value) {
                if (action === 'codeBlock') {
                    const { schema, selection } = view.state
                    setBlockType(selection.$from.parent.type === schema.nodes.code_block
                        ? schema.nodes.paragraph : schema.nodes.code_block)(view.state, view.dispatch)
                } else if (inlineCommands[action]) {
                    editor.action(callCommand(inlineCommands[action].key, value))
                }
            },
            focus: () => view.dom.focus({ preventScroll: true }),
            hasFocus: () => view.hasFocus(),
            isComposing: () => view.composing,
            setInputAttributes(attrs) {
                inputAttributes = attrs
                view.setProps({ attributes })
            },
            destroy: () => editor.destroy(),
        }
    } catch (error) {
        await editor.destroy().catch(() => {})
        throw error
    }
}
