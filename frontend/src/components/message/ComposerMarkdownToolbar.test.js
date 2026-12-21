import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse } from '@vue/compiler-sfc'
import { h, nextTick, ref } from 'vue'
import { compileComponent, descendants, makeRenderer } from '../../../tests/helpers/scrollerComponentHarness.js'

test('the editor precedes the shared formatting, attachment and send controls', () => {
    const source = readFileSync(new URL('./MessageInput.vue', import.meta.url), 'utf8')
    const { descriptor } = parse(source)
    const children = descriptor.template.ast.children.find(node => node.tag === 'div').children
    const hasClass = (node, name) => node.props?.some(prop => prop.name === 'class' && prop.value?.content === name)
    const footer = children.find(node => hasClass(node, 'message-input-toolbar'))
    const formatting = footer.children.find(node => node.tag === 'ComposerMarkdownToolbar')
    for (const tag of ['wa-textarea', 'ComposerFormattedEditor']) {
        const index = children.findIndex(node => node.tag === tag)
        assert.ok(index >= 0 && children.indexOf(footer) > index)
    }
    assert.ok(formatting)
    assert.ok(footer.children.some(node => hasClass(node, 'message-input-attachments')))
    assert.ok(footer.children.some(node => hasClass(node, 'message-input-actions')))
})

test('compact formatting puts the list actions in the same operable menu as other actions', async () => {
    const Toolbar = compileComponent(new URL('./ComposerMarkdownToolbar.vue', import.meta.url))
    const { renderer, root } = makeRenderer()
    const compact = ref(false)
    const actions = []
    const app = renderer.createApp({
        setup: () => () => h(Toolbar, {
            compact: compact.value,
            onCaptureFocus: () => actions.push('capture-focus'),
            onFormat: (action, value) => actions.push([action, value]),
        }),
    })
    app.mount(root)
    const buttons = label => descendants(root, node => node.type === 'button' && node.props['aria-label'] === label)
    const entries = name => descendants(root, node => node.type === 'wa-dropdown-item' && node.props.value === name)
    const dropdown = descendants(root, node => node.type === 'wa-dropdown')[0]
    assert.equal(buttons('Numbered list').length, 1)
    assert.equal(entries('orderedList').length, 0)

    compact.value = true
    await nextTick()
    assert.equal(buttons('Numbered list').length, 0)
    assert.equal(buttons('Bulleted list').length, 0)
    assert.equal(buttons('Bold').length, 1)
    assert.equal(buttons('Italic').length, 1)
    const [numbered] = entries('orderedList')
    const [bulleted] = entries('bulletList')
    assert.ok(numbered && bulleted)
    buttons('More formatting')[0].props.onPointerdown()
    dropdown.props.onWaSelect({ detail: { item: { value: numbered.props.value } } })
    assert.deepEqual(actions, ['capture-focus', ['orderedList', undefined]])

    compact.value = false
    await nextTick()
    assert.equal(entries('orderedList').length, 0)
    assert.equal(entries('bulletList').length, 0)
    assert.equal(buttons('Bulleted list').length, 1)
    app.unmount()
})
