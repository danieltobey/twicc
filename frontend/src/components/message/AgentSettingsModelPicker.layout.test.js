import assert from 'node:assert/strict'
import { test } from 'node:test'
import { h, reactive, ref } from 'vue'
import { compileComponent, descendants, flush, makeRenderer } from '../../../tests/helpers/scrollerComponentHarness.js'
import { PROVIDER } from '../../constants.js'
import * as agentSimplePicker from '../../utils/agentSimplePicker.js'

test('colliding latest labels use a select with exact model IDs and restore the slider when widened', async t => {
    const original = {
        ResizeObserver: globalThis.ResizeObserver,
        getComputedStyle: globalThis.getComputedStyle,
        document: globalThis.document,
        window: globalThis.window,
    }
    t.after(() => {
        for (const [key, value] of Object.entries(original)) {
            if (value === undefined) delete globalThis[key]
            else globalThis[key] = value
        }
    })
    let measure
    globalThis.ResizeObserver = class {
        constructor(callback) { measure = callback }
        observe() {}
        unobserve() {}
        disconnect() {}
    }
    globalThis.getComputedStyle = () => ({ fontSize: '16px' })
    globalThis.document = { documentElement: {} }
    globalThis.window = { innerWidth: 360 }

    const task = reactive({ pickerMode: 'simple', showOlder: false })
    const selectedModel = ref('strong')
    const selections = []
    const Picker = compileComponent(new URL('./AgentSettingsModelPicker.vue', import.meta.url), {
        '../../stores/benchmarkTask': { useBenchmarkTaskStore: () => task },
        '@vueuse/core': { useResizeObserver() {} },
        '../../providers/baseHelpers': { formatModelAge() {}, formatModelDate() {}, todayIsoDay() {} },
        '../../constants': { PROVIDER },
        '../../utils/agentSimplePicker': agentSimplePicker,
        '../ui/SegmentedControl.vue': {},
        '../ui/ProviderIcon.vue': {},
        './AgentSettingsBenchmarkTask.vue': {},
        './AgentSettingsMatrix.vue': {},
        './AgentSettingNotice.vue': {},
    })

    const hasClass = (node, name) => node.props.class?.split(' ').includes(name)
    let width = 260
    const { renderer, root } = makeRenderer(140, element => {
        Object.defineProperties(element, {
            clientWidth: { get: () => width },
            offsetWidth: { get: () => element.text.length * 7 },
        })
        element.querySelectorAll = selector => descendants(element, node => hasClass(node, selector.slice(1)))
        element.querySelector = selector => element.querySelectorAll(selector)[0] ?? null
    })
    const makeRow = (model, name, isLatest = true, enabled = true) => ({
        model, name, isLatest, cells: [{ effort: 'medium', enabled, selected: model === selectedModel.value }],
    })
    const app = renderer.createApp({
        render: () => h(Picker, {
            blocks: [{ provider: PROVIDER.CODEX, rows: [
                makeRow('strong', 'Strong'),
                makeRow('exact-discovered-model-id', 'A discovered model with a very long name'),
                makeRow('weak', 'Weak'),
                makeRow('old', 'Old', false),
                makeRow('unavailable', 'Unavailable', true, false),
            ] }],
            effortColumns: [{ effort: 'medium', label: 'Medium' }],
            onSelect(selection) {
                selections.push(selection)
                selectedModel.value = selection.model
            },
        }),
    })
    app.mount(root)
    await flush()

    const modelSelect = () => descendants(root, node => node.type === 'wa-select' && hasClass(node, 'model-select'))[0]
    const options = () => descendants(modelSelect(), node => node.type === 'wa-option').map(node => node.props.value)
    assert.deepEqual(options(), ['weak', 'exact-discovered-model-id', 'strong'])
    assert.equal(descendants(root, node => hasClass(node, 'measure-only'))[0].props.inert, true)

    modelSelect().props.onChange({ target: { value: 'exact-discovered-model-id' } })
    assert.deepEqual(selections, [{ provider: PROVIDER.CODEX, model: 'exact-discovered-model-id', effort: 'medium' }])

    width = 580
    measure()
    await flush()
    assert.equal(modelSelect(), undefined)
    assert.equal(descendants(root, node => node.type === 'wa-slider' && /model/i.test(node.props['aria-label']))[0].props['.value'], 1)

    task.showOlder = true
    await flush()
    assert.deepEqual(options(), ['strong', 'exact-discovered-model-id', 'weak', 'old', 'unavailable'])
    assert.equal(descendants(modelSelect(), node => node.props.value === 'unavailable')[0].props.disabled, true)
    app.unmount()
})
