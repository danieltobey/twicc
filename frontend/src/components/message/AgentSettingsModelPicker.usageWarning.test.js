import assert from 'node:assert/strict'
import { test } from 'node:test'
import { h, nextTick, reactive } from 'vue'
import { compileComponent, descendants, makeRenderer } from '../../../tests/helpers/scrollerComponentHarness.js'
import { PROVIDER } from '../../constants.js'
import * as agentSimplePicker from '../../utils/agentSimplePicker.js'

test('context reread markers follow provider, layout and available changes', async t => {
    const task = reactive({ pickerMode: 'simple', showOlder: true })
    const state = reactive({ provider: PROVIDER.CLAUDE_CODE, warn: true, alternative: true })
    const columns = ['low', 'high'].map(effort => ({ effort, label: effort }))
    const Picker = compileComponent(new URL('./AgentSettingsModelPicker.vue', import.meta.url), {
        '../../stores/benchmarkTask': { useBenchmarkTaskStore: () => task },
        '@vueuse/core': { useResizeObserver() {} },
        '../../providers/baseHelpers': { formatModelAge() {}, formatModelDate() {}, todayIsoDay() {} },
        '../../constants': { PROVIDER },
        '../../utils/agentSimplePicker': agentSimplePicker,
        '../ui/SegmentedControl.vue': {},
        '../ui/ProviderIcon.vue': {},
        './AgentSettingsBenchmarkTask.vue': { render: () => null },
        './AgentSettingsMatrix.vue': {
            props: ['usageWarning'],
            setup(props) { return () => h('matrix-fixture', { text: props.usageWarning }) },
        },
        './AgentSettingNotice.vue': {
            props: ['text'],
            setup(props) { return () => h('notice-fixture', { text: props.text }) },
        },
    })
    const { renderer, root } = makeRenderer()
    const app = renderer.createApp({
        render: () => h(Picker, {
            warnAboutReread: state.warn,
            effortColumns: columns,
            blocks: [{
                provider: state.provider,
                rows: [
                    { model: 'current', name: 'Current', isLatest: false, cells: [
                        { effort: 'low', enabled: true, selected: true },
                        { effort: 'high', enabled: true },
                    ] },
                    { model: 'alternative', name: 'Alternative', isLatest: true,
                        cells: [{ effort: 'low', enabled: state.alternative }] },
                ],
            }],
        }),
    })
    app.mount(root)
    t.after(() => app.unmount())

    const notices = () => descendants(root, node => node.type === 'notice-fixture')
        .map(node => node.props['data-usage-warning'])
    const matrixWarning = () => descendants(root, node => node.type === 'matrix-fixture')[0]?.props.text

    assert.deepEqual(notices(), ['model', 'effort'])
    task.pickerMode = 'matrix'
    await nextTick()
    assert.match(matrixWarning(), /model or effort/)

    state.provider = PROVIDER.CODEX
    await nextTick()
    assert.match(matrixWarning(), /Changing “Model”/)
    assert.doesNotMatch(matrixWarning(), /effort/)

    task.pickerMode = 'simple'
    await nextTick()
    assert.deepEqual(notices(), ['model'])
    state.warn = false
    await nextTick()
    assert.deepEqual(notices(), [])

    state.warn = true
    state.alternative = false
    await nextTick()
    assert.deepEqual(notices(), [])
})
