import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { babelParse, parse } from '@vue/compiler-sfc'
import { h } from 'vue'
import { compileComponent, descendants, makeRenderer } from '../../../../../tests/helpers/scrollerComponentHarness.js'
import { messageTokenUsage } from '../../../../utils/messageTokenUsage.js'

const sfc = readFileSync(new URL('./MessageHoverControls.vue', import.meta.url), 'utf8')
const { content } = parse(sfc).descriptor.scriptSetup
const position = babelParse(content, { sourceType: 'module' }).program.body
    .find(node => node.type === 'FunctionDeclaration' && node.id.name === 'position')
const makePosition = new Function('props', 'overlay', 'scroller', 'row', 'hide', `${content.slice(position.start, position.end)}; return position`)

function measure({ entry, anchorTop = 220, anchorBottom = 440, labelTop, height = 42 }) {
    let hidden = false
    let summaryReads = 0
    const style = { setProperty() {} }
    const anchor = {
        getBoundingClientRect: () => ({ top: anchorTop, bottom: anchorBottom, right: 500 }),
        querySelector(selector) {
            assert.equal(selector, ':scope > [slot="summary"] .items-details-summary-name')
            summaryReads++
            return labelTop != null ? { getBoundingClientRect: () => ({ top: labelTop }) } : null
        },
    }
    const overlay = { value: { style, offsetHeight: height, offsetWidth: 100 } }
    const scroller = { getBoundingClientRect: () => ({ top: 100, bottom: 500, left: 0, right: 750, width: 750 }) }
    makePosition({ anchor, entry }, overlay, scroller, null, () => { hidden = true })()
    return { top: style.top, left: style.left, summaryReads, hidden }
}

test('Thinking popovers use the title line with a closed or expanded body', () => {
    const closed = measure({ entry: true, labelTop: 253, anchorBottom: 290, height: 36 })
    const open = measure({ entry: true, labelTop: 253, anchorBottom: 440 })
    assert.equal(closed.top, '253px')
    assert.deepEqual(open, closed)
    assert.equal(open.left, '478px')
})

test('ordinary messages still use their text box top', () => {
    const ordinary = measure({ entry: false, labelTop: 253 })
    assert.equal(ordinary.top, '220px')
    assert.equal(ordinary.summaryReads, 0)
})

test('entry overlays stay inside the viewport and hide when the card leaves it', () => {
    assert.equal(measure({ entry: true, anchorTop: 435, anchorBottom: 520, labelTop: 473 }).top, '458px')
    assert.equal(measure({ entry: true, anchorTop: 70, labelTop: 85 }).top, '100px')
    assert.equal(measure({ entry: true, anchorTop: 510, anchorBottom: 575, labelTop: 527 }).hidden, true)
    assert.equal(measure({ entry: true }).top, '220px', 'an entry without a summary label uses the card')
})

test('the usage readout presents localized counts and the scope of partial reports', t => {
    const Usage = compileComponent(new URL('./MessageTokenUsage.vue', import.meta.url))
    const usage = messageTokenUsage({
        message: null,
        since_user: { total: 23456, status: 'partial', reported_through_line: 21,
            breakdown: { new_input: 20000, cached_input: 0, output: 3456, reasoning: 312 } },
    })
    const { renderer, root } = makeRenderer()
    const app = renderer.createApp({ render: () => h(Usage, { usage }) })
    app.mount(root)
    t.after(() => app.unmount())
    const readout = scope => descendants(root, node => node.props['data-token-scope'] === scope)
        .flatMap(scopeNode => descendants(scopeNode, node => node.type === 'dt' || node.type === 'dd').map(node => node.text))
    assert.deepEqual(readout('message'), [
        'Message tokens', 'Unavailable', 'New input', 'Unavailable', 'Cached input', 'Unavailable',
        'Output', 'Unavailable', 'Reasoning (included in output)', 'Unavailable',
    ])
    assert.deepEqual(readout('since-user'), [
        'Since last user message (partial)', '23,456', 'New input', '20,000', 'Cached input', '0',
        'Output', '3,456', 'Reasoning (included in output)', '312',
    ])
})
