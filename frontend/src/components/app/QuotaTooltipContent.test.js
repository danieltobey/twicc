import assert from 'node:assert/strict'
import { test } from 'node:test'
import { h, nextTick, ref } from 'vue'
import { compileComponent, descendants, makeRenderer } from '../../../tests/helpers/scrollerComponentHarness.js'
import * as selection from '../../composables/useSelectedPace.js'
import * as usage from '../../utils/usage.js'

const minute = 60_000
const hour = 60 * minute
const now = Date.UTC(2026, 11, 20)
const empty = () => null
const QuotaTooltipContent = compileComponent(new URL('./QuotaTooltipContent.vue', import.meta.url), {
    '../../utils/usage': usage,
    '../../composables/useSelectedPace': selection,
    '../ui/AppTooltip.vue': (_, { slots }) => h('wa-tooltip', slots.default?.()),
    '../ui/CostDisplay.vue': empty,
    '../ui/ProviderIcon.vue': empty,
})

function fixture(t, recentPaces) {
    const quota = ref({
        utilization: 0,
        resetsAt: new Date(now + 4 * 24 * hour).toISOString(),
        windowMs: 7 * 24 * hour,
        burnRate: 0,
        recentPaces,
    })
    const view = makeRenderer()
    const app = view.renderer.createApp({
        render: () => h(QuotaTooltipContent, {
            provider: 'codex', providerLabel: 'Codex', periodLabel: '7 days',
            quota: quota.value, roundToHour: true, periodShort: '7d', color: 'green', now,
        }),
    })
    app.mount(view.root)
    t.after(() => {
        app.unmount()
        selection.setSelectedPace('codex', 'seven-day', 'window')
    })
    return {
        quota,
        boxes: () => descendants(view.root, node => node.props.class?.startsWith('quota-tip-pace-box')),
        find: className => descendants(view.root, node => node.props.class === className)[0],
    }
}

test('pace columns share a log1p scale with geometric zero and a 1× reference', async t => {
    const f = fixture(t, [
        { key: '24h', rate: 1, lookbackMs: 24 * hour, deltaMs: 19 * hour + 50 * minute },
        { key: '6h', rate: 1, lookbackMs: 6 * hour, deltaMs: 3 * hour + 10 * minute },
        { key: '30m', rate: 15, lookbackMs: 30 * minute, deltaMs: 27 * minute },
    ])
    const heights = () => f.boxes().map(node => node.props.style['--pace-bar-height'])
    const reference = () => f.find('quota-tip-pace').props.style['--pace-reference']
    assert.deepEqual(f.boxes().map(node => node.props.style.gridColumn), [1, 2, 3, 4])
    assert.deepEqual(heights(), [0, 0.25, 0.25, 1])
    assert.equal(reference(), 0.25)
    assert.equal(f.find('quota-tip-pace-reference').text, '1×')
    assert.deepEqual(f.boxes().map(node => node.children.find(child => child.type === 'strong').text), ['0.0×', '1.0×', '1.0×', '15×'])

    f.quota.value.recentPaces[2].rate = 255
    await nextTick()
    assert.deepEqual(heights(), [0, 0.125, 0.125, 1])
    assert.equal(reference(), 0.125)
})

test('sparse data keeps fixed labels, measured hints, and whole-window fallback', async t => {
    const f = fixture(t, [
        { key: '6h', rate: 0, lookbackMs: 6 * hour, deltaMs: 3 * hour + 10 * minute },
    ])
    assert.equal(f.find('quota-tip-pace').props.style['--pace-count'], 2)
    const [, recent] = f.boxes()
    assert.equal(recent.children.find(child => child.type === 'small').text, 'Last 6 h')
    assert.ok(f.find('quota-tip-pace-measured').children.some(child => child.text.trim() === 'Measured over 3 h 10 min'))
    recent.props.onClick()
    await nextTick()
    assert.deepEqual(f.boxes().map(node => node.props['aria-pressed']), [false, true])
    const readings = f.quota.value.recentPaces
    f.quota.value.recentPaces = []
    await nextTick()
    assert.equal(f.find('quota-tip-pace').props.style['--pace-count'], 1)
    assert.deepEqual(f.boxes().map(node => node.props['aria-pressed']), [true])
    assert.ok(f.find('quota-tip-pace').props.style['--pace-reference'] < 1)
    assert.equal(selection.getSelectedPace('codex', 'seven-day'), '6h')
    f.quota.value.recentPaces = readings
    await nextTick()
    assert.deepEqual(f.boxes().map(node => node.props['aria-pressed']), [false, true])
})
