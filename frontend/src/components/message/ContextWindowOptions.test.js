import assert from 'node:assert/strict'
import { test } from 'node:test'
import { computed, defineComponent, h, nextTick, ref } from 'vue'
import { compileComponent, descendants, makeRenderer } from '../../../tests/helpers/scrollerComponentHarness.js'
import { buildContextWindowChoices, contextWindowLabel } from '../../utils/contextWindowChoices.js'

const SegmentedControl = defineComponent({
    props: ['modelValue', 'options'],
    emits: ['update:modelValue'],
    setup(props, { emit }) {
        return () => h('segments', {
            options: props.options,
            selected: props.modelValue,
            choose: value => emit('update:modelValue', value),
        })
    },
})
const ContextWindowOptions = compileComponent(new URL('./ContextWindowOptions.vue', import.meta.url), {
    '../ui/SegmentedControl.vue': SegmentedControl,
    '../../utils/contextWindowChoices.js': { contextWindowLabel },
})

function mountChoices(model, modelWindows, defaultSize) {
    const registry = ref(Object.keys(modelWindows).map(selected_model => ({ selected_model })))
    const allWindows = [...new Set(Object.values(modelWindows).flat())]
    const helpers = {
        getModelRegistry: () => registry.value,
        getFieldChoices: () => allWindows.map(value => ({ value, label: String(value) })),
        isChoiceDisabled: (_, value, context) => !modelWindows[context.effectiveModel].includes(value),
        isFieldDisabled: (_, context) => context.isStarting || context.isContextMaxForced,
        getFieldHelpText: () => 'Forced by token usage',
        getChoiceLabel: (_, size) => size === 1_000_000 ? '1M' : `${size / 1000}K`,
    }
    const session = ref({ draft: false })
    const selectedModel = ref(model)
    const activeModel = ref(model)
    const selectedEffort = ref('medium')
    const selectedContextMax = ref(null)
    const activeContextMax = ref(null)
    const isStarting = ref(false)
    const isContextMaxForced = ref(false)
    const contextWindow = computed(() => buildContextWindowChoices(helpers, {
        effectiveModel: selectedModel.value,
        isStarting: isStarting.value,
        isContextMaxForced: isContextMaxForced.value,
        selectedValue: selectedContextMax.value,
        defaultValue: defaultSize,
    }, defaultSize))
    const { renderer, root } = makeRenderer()
    const app = renderer.createApp(ContextWindowOptions, {
        settings: {
            session, providerHelpers: ref(helpers), contextWindow, isStarting,
            selectedModel, activeModel, selectedContextMax, activeContextMax,
        },
    })
    app.mount(root)
    return {
        app, root, registry, session, selectedModel, selectedEffort, selectedContextMax, isStarting, isContextMaxForced,
        segment: () => descendants(root, node => node.type === 'segments')[0]?.props,
        fixed: () => descendants(root, node => node.props.class === 'context-window-fixed')[0]?.text,
        pending: () => descendants(root, node => node.props.class === 'context-window-pending')[0],
    }
}

test('window selection stages only context and follows the existing model selection', async t => {
    const fixture = mountChoices('sonnet', { sonnet: [200_000, 1_000_000], haiku: [200_000] }, 200_000)
    t.after(() => fixture.app.unmount())
    const { segment, fixed, selectedContextMax, selectedModel, selectedEffort } = fixture

    assert.equal(segment().selected, '200000')
    assert.deepEqual(segment().options.map(option => option.value), ['200000', '1000000'])
    segment().choose('1000000')
    await nextTick()
    assert.equal(segment().selected, '1000000')
    assert.equal(selectedContextMax.value, 1_000_000)
    assert.equal(selectedModel.value, 'sonnet')
    assert.equal(selectedEffort.value, 'medium')

    selectedModel.value = 'haiku'
    // An event from the stale, still-mounted control must respect the new model.
    segment().choose('200000')
    assert.equal(selectedContextMax.value, 1_000_000)
    await nextTick()
    assert.equal(segment(), undefined)
    assert.equal(fixed(), '200000')
})

test('the picker shows the configured and staged windows until the change is discarded', async t => {
    const fixture = mountChoices('sonnet', { sonnet: [200_000, 1_000_000] }, 200_000)
    t.after(() => fixture.app.unmount())
    assert.equal(fixture.pending(), undefined)

    fixture.segment().choose('1000000')
    await nextTick()
    assert.deepEqual(fixture.pending().children.filter(node => node.type === 'span').map(node => node.text),
        ['Configured window: 200K', 'Pending window: 1M'])

    fixture.selectedContextMax.value = null
    await nextTick()
    assert.equal(fixture.pending(), undefined)

    fixture.session.value.draft = true
    fixture.segment().choose('1000000')
    await nextTick()
    assert.equal(fixture.segment().selected, '1000000')
    assert.equal(fixture.pending(), undefined)
})

test('startup and the usage safeguard lock the compatible choices', async t => {
    const fixture = mountChoices('sonnet', { sonnet: [1_000_000, 200_000] }, 200_000)
    t.after(() => fixture.app.unmount())
    const { segment, isStarting, isContextMaxForced, selectedContextMax, root } = fixture

    isStarting.value = true
    await nextTick()
    assert.ok(segment().options.every(option => option.disabled))
    segment().choose('1000000')
    assert.equal(selectedContextMax.value, null)

    isStarting.value = false
    isContextMaxForced.value = true
    await nextTick()
    assert.equal(segment().selected, '1000000')
    assert.ok(segment().options.every(option => option.disabled))
    assert.equal(descendants(root, node => node.text === 'Forced by token usage').length, 1)
    segment().choose('200000')
    assert.equal(selectedContextMax.value, null)
})

test('fixed windows update with the model and wait for registry data', async t => {
    const fixture = mountChoices('sol', { sol: [500_000], astra: [272_000] }, 500_000)
    t.after(() => fixture.app.unmount())
    const { fixed, segment, selectedModel, registry, root } = fixture

    assert.equal(fixed(), '500000')
    selectedModel.value = 'astra'
    await nextTick()
    assert.equal(fixed(), '272000')
    assert.equal(segment(), undefined)

    registry.value = []
    await nextTick()
    assert.equal(fixed(), undefined)
    assert.equal(segment(), undefined)
    assert.equal(descendants(root, node => node.text === 'Loading...').length, 1)
    registry.value = [{ selected_model: 'sol' }]
    await nextTick()
    assert.equal(descendants(root, node => node.text === 'Unknown').length, 1)
})
