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

test('compact formatting moves the mode and every action into the existing menu', async () => {
    const Toolbar = compileComponent(new URL('./ComposerMarkdownToolbar.vue', import.meta.url), {
        '@vueuse/core': { useResizeObserver() {} },
    })
    const { renderer, root } = makeRenderer()
    const compact = ref(false)
    const formatted = ref(false)
    const actions = []
    const app = renderer.createApp({
        setup: () => () => h(Toolbar, {
            compact: compact.value,
            formatted: formatted.value,
            onCaptureFocus: () => actions.push('capture-focus'),
            onFormat: (action, value) => actions.push([action, value]),
            onMode(value) {
                actions.push(['mode', value])
                formatted.value = value
            },
        }),
    })
    app.mount(root)
    const buttons = label => descendants(root, node => node.type === 'button' && node.props['aria-label'] === label)
    const entries = name => descendants(root, node => node.type === 'wa-dropdown-item' && node.props.value === name)
    const dropdown = descendants(root, node => node.type === 'wa-dropdown')[0]
    const trigger = buttons('More formatting')[0]
    const wide = descendants(root, node => node.props.inert !== undefined)[0]
    assert.equal(buttons('Numbered list').length, 1)
    assert.equal(wide.props.inert, false)
    assert.equal(entries('orderedList').length, 0)

    compact.value = true
    await nextTick()
    assert.equal(wide.props.inert, true)
    assert.equal(buttons('More formatting')[0], trigger)
    assert.equal(descendants(dropdown, node => node.type === 'wa-dropdown-item').length, 12)
    const [raw] = entries('raw-mode')
    assert.equal(raw.text.trim(), 'Raw')
    assert.equal(raw.props.type, 'checkbox')
    assert.equal(raw.props.checked, true)
    trigger.props.onPointerdown()
    const choose = value => dropdown.props.onWaSelect({ detail: { item: { value } } })
    choose('raw-mode')
    await nextTick()
    assert.equal(raw.props.checked, false)
    choose('raw-mode')
    await nextTick()
    assert.equal(raw.props.checked, true)
    choose('bold')
    choose('orderedList')
    choose('heading3')
    assert.deepEqual(actions, ['capture-focus', ['mode', true], ['mode', false], ['bold', undefined], ['orderedList', undefined], ['heading', 3]])

    compact.value = false
    await nextTick()
    assert.equal(wide.props.inert, false)
    assert.equal(entries('raw-mode').length, 0)
    assert.equal(entries('orderedList').length, 0)
    assert.equal(entries('bulletList').length, 0)
    assert.equal(buttons('Bulleted list').length, 1)
    assert.equal(buttons('More formatting')[0], trigger)
    app.unmount()
})
