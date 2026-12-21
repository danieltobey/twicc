import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { h, nextTick, reactive, ref } from 'vue'
import { compileComponent, descendants, makeRenderer } from '../../../../../tests/helpers/scrollerComponentHarness.js'

test('SessionItem uses the lazy disclosure for every marked message, including Thinking entries', () => {
    const source = readFileSync(new URL('../SessionItem.vue', import.meta.url), 'utf8')
    assert.match(source, /<AgentMessageDetails v-else-if="agentMessage"\s+[^>]*:detail-key="`agent-message:\$\{lineNum\}`"/)
})

test('Thinking entries mount only opened bodies and restore each choice after remount', async t => {
    const openEntries = reactive(new Set())
    const store = {
        isDetailOpen: (session, key) => openEntries.has(`${session}:${key}`),
        setDetailOpen(session, key, isOpen) {
            if (isOpen) openEntries.add(`${session}:${key}`)
            else openEntries.delete(`${session}:${key}`)
        },
    }
    const Details = compileComponent(new URL('./AgentMessageDetails.vue', import.meta.url), {
        '../../../../stores/data': { useDataStore: () => store },
    })
    const sectionOpen = ref(false)
    const lines = ref([2, 3])
    const { renderer, root } = makeRenderer()
    const app = renderer.createApp({ render: () => h('div', sectionOpen.value ? lines.value.map(line =>
        h(Details, { key: line, sessionId: 'fixture', detailKey: `agent-message:${line}`, sender: `Worker ${line}` },
            { default: () => h('div', { 'data-body': line }) })) : []) })
    app.mount(root)
    t.after(() => app.unmount())

    const details = () => descendants(root, node => node.type === 'wa-details')
    const bodies = () => descendants(root, node => node.props['data-body']).map(node => node.props['data-body'])
    const send = (node, event) => node.props[event]({ target: node, currentTarget: node })
    sectionOpen.value = true
    await nextTick()
    assert.deepEqual(details().map(node => node.props.open), [false, false])
    assert.deepEqual(bodies(), [])
    assert.deepEqual(descendants(root, node => node.type === 'code').map(node => node.text), ['Worker 2', 'Worker 3'])

    send(details()[0], 'onWaShow')
    await nextTick()
    assert.deepEqual(bodies(), [2])
    sectionOpen.value = false
    await nextTick()
    assert.deepEqual(bodies(), [])
    sectionOpen.value = true
    lines.value.push(4)
    await nextTick()
    assert.deepEqual(details().map(node => node.props.open), [true, false, false])
    assert.deepEqual(bodies(), [2])
    send(details()[0], 'onWaHide')
    await nextTick()
    assert.deepEqual(bodies(), [])
})
