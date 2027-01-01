import test from 'node:test'
import assert from 'node:assert/strict'
import { h, reactive, ref } from 'vue'
import { compileComponent, descendants, flush, makeRenderer } from '../../../tests/helpers/scrollerComponentHarness.js'
import * as quota from '../../utils/settingsQuotaEstimate.js'
import * as impact from '../../utils/settingsUsageImpact.js'

const defaults = {
    selected_model: 'original', effort: 'medium', thinking_enabled: true,
    claude_in_chrome: false, fast_mode: false, context_max: 200_000,
}

function mount(t, provider, { contextTokens, visible = true, age = 60_000, price = 4, cachedPrice = 0.2 } = {}) {
    const now = Date.now()
    const serialize = ms => new Date(ms).toISOString()
    const { renderer, root } = makeRenderer()
    const state = reactive({ visible })
    const session = reactive({ provider, context_usage: contextTokens })
    const settings = {
        ACTIVE_REFS: Object.fromEntries(Object.keys(defaults).map(field => [field, ref(null)])),
        SELECTED_REFS: Object.fromEntries(Object.keys(defaults).map(field => [field, ref(null)])),
        resolveSettingsDefaults: bundle => Object.fromEntries(Object.entries(defaults)
            .map(([name, value]) => [name, bundle[name] ?? value])),
        providerHelpers: ref({
            getModelRegistry: () => [
                { selected_model: 'original', input_price_usd_per_million: { standard: 1 } },
                { selected_model: 'target', input_price_usd_per_million: { standard: price, fast: 12, cached: cachedPrice } },
            ],
            getFieldLabel: field => ({ selected_model: 'Model', effort: 'Effort', fast_mode: 'Fast mode' })[field],
        }),
        providerStore: ref({ usage: { raw: {
            provider, fetched_at: serialize(now - age),
            five_hour_resets_at: serialize(now + 2 * 3_600_000), seven_day_resets_at: serialize(now + 3 * 86_400_000),
            five_hour_utilization: 20, seven_day_utilization: 30,
            period_costs: { five_hour: { spent: 10 }, seven_day: { spent: 60 } },
        } } }),
    }
    const Widget = compileComponent(new URL('./ComposerSettingsImpact.vue', import.meta.url), {
        '../../stores/settings': { useSettingsStore: () => ({ isTouchDevice: false }) },
        '../../utils/settingsUsageImpact.js': impact,
        '../../utils/settingsQuotaEstimate.js': quota,
        '../ui/AppTooltip.vue': { setup: (_, { slots }) => () => h('tooltip', slots.default?.()) },
    })
    const app = renderer.createApp({ render: () => h(Widget, { session, settings, visible: state.visible }) })
    app.mount(root)
    t.after(() => app.unmount())
    const marker = () => descendants(root, node => 'data-settings-impact-marker' in node.props)[0]
    const details = () => {
        const body = descendants(root, node => node.props.role === 'status')[0]
        return body ? descendants(body, node => node.text).map(node => node.text).join(' ').replace(/\s+/g, ' ') : ''
    }
    return { state, session, settings, marker, details,
        dismiss: () => descendants(root, node => 'data-settings-impact-dismiss' in node.props)[0].props.onClick({ detail: 1 }) }
}

test('one warning follows the changed bundle, latest measured context, and target price', async t => {
    const { state, session, settings, marker, details, dismiss } = mount(t, 'claude_code', { visible: false })
    const staged = settings.SELECTED_REFS
    staged.selected_model.value = 'target'
    staged.effort.value = 'high'
    await flush()
    assert.equal(marker(), undefined)

    state.visible = true
    await flush()
    assert.match(details(), /Changed settings: Model and Effort/)
    assert.match(details(), /token count and cache reuse are unknown/)
    assert.match(details(), /Allowance shares are unavailable/)

    session.context_usage = 100_000
    await flush()
    assert.match(details(), /Full cache reuse 0 fresh \/ 100,000 cached 5h 0\.04% · Week 0\.01%/)
    assert.match(details(), /Full reread 100,000 fresh \/ 0 cached 5h 0\.8% · Week 0\.2%/)
    assert.match(details(), /Cache reuse is unknown\. Switching models may prevent reuse/)
    assert.match(details(), /Changing effort can alter reasoning/)
    dismiss()
    session.context_usage = 110_000
    await flush()
    assert.ok(marker())
    assert.equal(details(), '')

    staged.fast_mode.value = true
    await flush()
    assert.match(details(), /110,000 fresh \/ 0 cached/)
    assert.match(details(), /5h 2\.64% · Week 0\.66%/)
    assert.match(details(), /Fast and standard speed/)

    for (const field of ['selected_model', 'effort', 'fast_mode']) {
        settings.ACTIVE_REFS[field].value = staged[field].value
    }
    await flush()
    assert.equal(marker(), undefined)
})

test('Codex rate/effort and Claude-style-only fields do not imply a reread', async t => {
    const { settings, details, marker } = mount(t, 'codex', { contextTokens: 100_000 })
    const staged = settings.SELECTED_REFS
    staged.selected_model.value = defaults.selected_model
    staged.context_max.value = 1_000_000
    staged.claude_in_chrome.value = true
    await flush()
    assert.equal(marker(), undefined)

    staged.effort.value = 'high'
    staged.fast_mode.value = true
    await flush()
    assert.match(details(), /Changing effort/)
    assert.match(details(), /Fast and standard speed/)
    assert.doesNotMatch(details(), /reread|allowance for an uncached/)
})

test('tiny nonzero shares display a bound and the cached snapshot expires on its own', async t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: new Date('2026-12-31T16:00Z') })
    const { settings, details } = mount(t, 'codex', { contextTokens: 100_000, age: quota.SETTINGS_QUOTA_MAX_AGE_MS - 100, price: 0.01, cachedPrice: null })
    settings.SELECTED_REFS.selected_model.value = 'target'
    await flush()
    assert.match(details(), /Full cache reuse .*?5h unavailable · Week unavailable/)
    assert.match(details(), /Full reread .*?5h Less than 0\.01% · Week Less than 0\.01%/)
    t.mock.timers.tick(100)
    await flush()
    assert.match(details(), /Full reread .*?5h unavailable · Week unavailable/)
})
