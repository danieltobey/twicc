import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { h, inject, nextTick, onScopeDispose, provide, reactive, ref } from 'vue'
import { compileComponent, descendants, makeRenderer } from '../../../../../tests/helpers/scrollerComponentHarness.js'
import * as transcriptEntryControls from '../../../../composables/useTranscriptEntryControls.js'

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
        '../../../../composables/useTranscriptEntryControls.js': transcriptEntryControls,
        './MessageHoverControls.vue': {
            props: ['timestamp', 'toggleRaw', 'showRaw'],
            setup: props => () => h('entry-controls', {
                timestamp: props.timestamp, toggleRaw: props.toggleRaw, showRaw: props.showRaw,
            }),
        },
    })
    const Body = {
        props: ['line'],
        setup(props) {
            const entry = inject(transcriptEntryControls.TRANSCRIPT_ENTRY_MARKDOWN)
            const raw = ref(false)
            onScopeDispose(entry.register({ isRaw: () => raw.value, setRaw: value => { raw.value = value } }))
            return () => h('div', { 'data-body': props.line, 'data-raw': raw.value })
        },
    }
    const Entry = {
        props: ['line'],
        setup(props) {
            provide('transcriptMessageControls', {
                enabled: ref(true), insideThinkingGroup: ref(true), timestamp: ref(`2026-12-20T12:0${props.line}:00Z`),
            })
            return () => h(Details, { sessionId: 'fixture', detailKey: `agent-message:${props.line}`, sender: `Worker ${props.line}` },
                { default: () => h(Body, { line: props.line }) })
        },
    }
    const sectionOpen = ref(false)
    const lines = ref([2, 3])
    const { renderer, root } = makeRenderer()
    const app = renderer.createApp({ render: () => h('div', sectionOpen.value ? lines.value.map(line =>
        h(Entry, { key: line, line })) : []) })
    app.mount(root)
    t.after(() => app.unmount())

    const details = () => descendants(root, node => node.type === 'wa-details')
    const overlays = () => descendants(root, node => node.type === 'entry-controls')
    const bodies = () => descendants(root, node => node.props['data-body']).map(node => node.props['data-body'])
    const send = (node, event) => node.props[event]({ target: node, currentTarget: node })
    sectionOpen.value = true
    await nextTick()
    assert.deepEqual(details().map(node => node.props.open), [false, false])
    assert.deepEqual(bodies(), [])
    assert.deepEqual(descendants(root, node => node.type === 'code').map(node => node.text), ['Worker 2', 'Worker 3'])
    assert.deepEqual(overlays().map(node => node.props.timestamp), ['2026-12-20T12:02:00Z', '2026-12-20T12:03:00Z'])
    assert.deepEqual(overlays().map(node => node.props.toggleRaw), [null, null])

    send(details()[0], 'onWaShow')
    await nextTick()
    assert.deepEqual(bodies(), [2])
    overlays()[0].props.toggleRaw()
    await nextTick()
    assert.deepEqual(overlays().map(node => node.props.showRaw), [true, false])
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
