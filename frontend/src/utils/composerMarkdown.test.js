import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { compileStyle, parse } from '@vue/compiler-sfc'
import { composerHistoryKey, continueComposerList, createComposerHistory, editComposerMarkdown } from './composerMarkdown.js'
import { escapeMultilinePaste, keepsUntouchedMarkdown } from './composerRichEditor.js'

const at = (anchor, head = anchor) => ({ anchor, head })

test('Raw Markdown uses the code font on the textarea shadow part only', () => {
    const filename = 'MessageInput.vue'
    const { descriptor } = parse(readFileSync(new URL('../components/message/MessageInput.vue', import.meta.url), 'utf8'), { filename })
    assert.match(descriptor.template.content, /<wa-textarea\s+v-show="!formattedReady"[^>]*class="composer-raw-editor"/)
    assert.doesNotMatch(descriptor.template.content, /<ComposerFormattedEditor\b[^>]*composer-raw-editor/)
    const style = descriptor.styles.find(block => block.scoped)
    const { code, errors } = compileStyle({ filename, source: style.content, id: 'composer-test', scoped: true })
    assert.deepEqual(errors, [])
    assert.match(code, /wa-textarea\.composer-raw-editor\[data-v-composer-test\]::part\(textarea\)\s*\{\s*font-family: var\(--wa-font-family-code\);\s*\}/)
})

test('Raw Enter continues the current list marker and keeps the text after the caret', () => {
    assert.deepEqual(continueComposerList('* first', at(7)), { text: '* first\n* ', selection: at(10) })
    assert.deepEqual(continueComposerList('7) first second', at(8, 9)),
        { text: '7) first\n8) second', selection: at(12) })
    assert.deepEqual(continueComposerList('- outer\n  + nested', at(18)),
        { text: '- outer\n  + nested\n  + ', selection: at(23) })
    assert.deepEqual(continueComposerList('> 09. quoted', at(12)),
        { text: '> 09. quoted\n> 10. ', selection: at(19) })
})

test('Raw Enter on an empty item exits or outdents without absorbing the new paragraph', () => {
    assert.deepEqual(continueComposerList('- first\n- ', at(10)), { text: '- first\n\n', selection: at(9) })
    const nested = '7) outer\n   - existing\n   - '
    const outdented = '7) outer\n   - existing\n8) '
    assert.deepEqual(continueComposerList(nested, at(nested.length)),
        { text: outdented, selection: at(outdented.length) })
    assert.deepEqual(continueComposerList('> - first\n> - \n> - last', at(14)),
        { text: '> - first\n>\n> \n>\n> - last', selection: at(14) })
    assert.deepEqual(continueComposerList('7) ', at(3)), { text: '', selection: at(0) })
})

test('Raw Enter does not treat Markdown code, setext headings or a multiline selection as list items', () => {
    for (const source of ['```sh\n- command', '    - code', 'heading\n-', 'sentence\n7) plain']) {
        assert.equal(continueComposerList(source, at(source.length)), null)
    }
    assert.equal(continueComposerList('- a\n- b', at(2, 7)), null)
})

test('Raw toolbar wraps or removes marks without changing surrounding syntax', () => {
    const source = 'one _two_ and three  \n::: note\nkeep\n:::'
    const bold = editComposerMarkdown(source, at(14, 19), 'bold')
    assert.deepEqual(bold, { text: 'one _two_ and **three**  \n::: note\nkeep\n:::', selection: at(16, 21) })
    assert.equal(editComposerMarkdown(bold.text, bold.selection, 'bold').text, source)
    assert.deepEqual(editComposerMarkdown('text', at(4), 'italic'), { text: 'text**', selection: at(5) })
})

test('Raw toolbar numbers, changes and removes list markers from the selected lines', () => {
    const source = 'one\ntwo\nthree'
    const numbered = editComposerMarkdown(source, at(0, 8), 'orderedList')
    assert.equal(numbered.text, '1. one\n2. two\nthree')
    const bullets = editComposerMarkdown(numbered.text, numbered.selection, 'bulletList')
    assert.equal(bullets.text, '- one\n- two\nthree')
    assert.equal(editComposerMarkdown(bullets.text, bullets.selection, 'bulletList').text, source)
})

test('Raw fences and inline code delimiters can contain backticks', () => {
    const source = 'one `two`'
    assert.equal(editComposerMarkdown(source, at(0, source.length), 'inlineCode').text, '`` one `two` ``')
    const fenced = editComposerMarkdown('``` inside', at(0, 10), 'codeBlock')
    assert.equal(fenced.text, '````\n``` inside\n````')
})

test('source undo restores an action with its original selection across editor views', () => {
    const history = createComposerHistory()
    history.record('', 'a', at(0), at(1), 'insertText', 1)
    history.record('a', 'ab', at(1), at(2), 'insertText', 2)
    history.record('ab', '**ab**', at(0, 2), at(2, 4))
    assert.deepEqual(history.move('**ab**', true), { text: 'ab', selection: at(0, 2) })
    assert.deepEqual(history.move('ab', true), { text: '', selection: at(0) })
    assert.deepEqual(history.move('', false), { text: 'ab', selection: at(2) })
    assert.deepEqual(history.move('ab', false), { text: '**ab**', selection: at(2, 4) })
    history.clear()
    assert.equal(history.move('**ab**', true), null, 'a sent draft cannot be resurrected by Undo')
    assert.equal(composerHistoryKey({ key: 'z', ctrlKey: true }), 'undo')
    assert.equal(composerHistoryKey({ key: 'Z', metaKey: true, shiftKey: true }), 'redo')
    assert.equal(composerHistoryKey({ key: 'z', ctrlKey: true, isComposing: true }), null)
})

test('Formatted plaintext paste preserves one or more line breaks and escapes Markdown punctuation', () => {
    for (const text of ['one\ntwo', 'one\n\ntwo', 'one\n\n\ntwo']) {
        assert.equal(escapeMultilinePaste(text), text)
    }
    assert.equal(escapeMultilinePaste('**bold**\n\n2. number\n::: note'),
        '\\*\\*bold\\*\\*\n\n2\\. number\n\\::: note')
})

test('Formatted source validation protects surrounding blocks and detached reference definitions', () => {
    const doc = nodes => ({ childCount: nodes.length, child: i => nodes[i] })
    const left = {}, changed = {}, right = {}
    const before = doc([left, {}, right]), after = doc([left, changed, right])
    function layout(left, middle, right, definition) {
        const source = [left, middle, right, definition].join('\n\n')
        const middleFrom = left.length + 2
        const rightFrom = middleFrom + middle.length + 2
        const definitionFrom = rightFrom + right.length + 2
        return { source, blocks: [
            { from: 0, to: left.length }, { from: middleFrom, to: middleFrom + middle.length },
            { from: rightFrom, to: rightFrom + right.length },
        ], detached: [{ id: 'ref', from: definitionFrom, to: source.length }] }
    }
    const original = layout('_first_', 'one', '::: note\nliteral **text**\n:::', '[ref]: /one')
    assert.equal(keepsUntouchedMarkdown(original,
        layout('_first_', 'two', '::: note\nliteral **text**\n:::', '[ref]: /one'), before, after), true)
    assert.equal(keepsUntouchedMarkdown(original,
        layout('*first*', 'two', '::: note\nliteral **text**\n:::', '[ref]: /one'), before, after), false)
    assert.equal(keepsUntouchedMarkdown(original,
        layout('_first_', 'two', '::: note\nliteral **text**\n:::', '[ref]: /two'), before, after), false)
})
