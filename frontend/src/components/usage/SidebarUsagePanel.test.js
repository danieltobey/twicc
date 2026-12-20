import assert from 'node:assert/strict'
import { test } from 'node:test'
import { computed, defineComponent, h, ref, toValue } from 'vue'
import { compileComponent, descendants, makeRenderer } from '../../../tests/helpers/scrollerComponentHarness.js'
import * as usage from '../../utils/usage.js'

const now = Date.UTC(2026, 11, 20)
const hour = 3_600_000
const quotaData = usage.computeUsageData({
    fetched_at: new Date(now).toISOString(),
    five_hour_utilization: 25,
    five_hour_resets_at: new Date(now + 2 * hour).toISOString(),
    seven_day_utilization: 30,
    seven_day_resets_at: new Date(now + 4 * 24 * hour).toISOString(),
})

const empty = () => null
const Tooltip = defineComponent({
    inheritAttrs: false,
    setup(_, { attrs, expose, slots }) {
        const open = ref(false)
        const override = ref(null)
        expose({
            show: () => { open.value = true },
            hide: () => { open.value = false },
            isOpen: () => open.value,
            setTrigger: trigger => { override.value = trigger },
        })
        return () => h('wa-tooltip', { ...attrs, open: open.value, trigger: override.value ?? attrs.trigger }, slots.default?.())
    },
})

function fixture(t, trigger = 'hover focus', providers = ['codex']) {
    const useProviderQuota = provider => ({
        label: computed(() => toValue(provider) === 'codex' ? 'Codex' : 'Claude'),
        fiveHour: ref(quotaData.fiveHour), sevenDay: ref(quotaData.sevenDay),
        fiveHourColor: ref('green'), sevenDayColor: ref('green'),
        extraUsage: ref({ remainingCredits: 10 }), extraColor: ref('green'),
        now: ref(now), fetchedDate: ref(null), isStale: ref(true),
        canCyclePeriod: ref(true),
        periodData: period => ({ roundToHour: period === 'seven-day' }),
    })
    const QuotaPopover = compileComponent(new URL('./QuotaPopover.vue', import.meta.url), {
        '../../composables/useProviderQuota': { useProviderQuota },
        '../../stores/settings': { useSettingsStore: () => ({}) },
        '../ui/AppTooltip.vue': Tooltip,
        '../app/QuotaTooltipContent.vue': (_, { attrs }) => h('div', { ...attrs, class: 'quota-test-details' }),
    })
    const Provider = compileComponent(new URL('./SidebarUsageProvider.vue', import.meta.url), {
        '../../composables/useSelectedPace': { getSelectedPace: () => 'window' },
        '../../composables/useProviderQuota': {
            extraUsageResetDate: () => now + hour,
            useProviderQuota,
            useQuotaTooltipTrigger: () => ref(trigger),
            useUsageTimeFormat: () => ({}),
        },
        '../../utils/usage': usage,
        '../ui/AppTooltip.vue': Tooltip,
        '../ui/ProviderIcon.vue': empty,
        './QuotaExtraUsageContent.vue': empty,
        './QuotaPopover.vue': QuotaPopover,
        './QuotaStaleContent.vue': empty,
    })
    const Panel = compileComponent(new URL('./SidebarUsagePanel.vue', import.meta.url), {
        './SidebarUsageProvider.vue': Provider,
    })
    const view = makeRenderer()
    const app = view.renderer.createApp(Panel, { providers })
    app.mount(view.root)
    t.after(() => app.unmount())
    const find = predicate => descendants(view.root, predicate)[0]
    const row = period => find(el => el.props.id?.endsWith(`-${period}`))
    const tip = anchor => find(el => el.type === 'wa-tooltip' && el.props.for === anchor.props.id)
    return { find, row, tip }
}

test('a click from any quota cell activates the row and dismissing restores hover', async t => {
    const { row, tip } = fixture(t)
    const weekly = row('seven-day')
    const details = tip(weekly)
    for (const target of [weekly, ...weekly.children.filter(child => child.type === 'span' || child.type === 'div')]) {
        weekly.props.onClick({ target, currentTarget: weekly })
        await Promise.resolve()
        assert.equal(details.props.open, true)
        assert.equal(details.props.trigger, 'manual')
    }
    const dismissed = { open: false }
    details.props.onWaAfterHide({ target: dismissed, currentTarget: dismissed })
    await Promise.resolve()
    assert.equal(details.props.trigger, 'hover focus')
})

test('explicitly opening the row restores its provider and period even if the tooltip is still open', async t => {
    const { row, tip } = fixture(t, 'hover focus', ['codex', 'claude_code'])
    const weekly = row('seven-day')
    const details = tip(weekly).children.find(el => el.props.class === 'quota-test-details')
    weekly.props.onClick()
    await Promise.resolve()
    assert.equal(details.props.provider, 'codex')
    assert.equal(details.props.roundToHour, true)
    details.props.onCycleProvider()
    details.props.onCyclePeriod()
    await Promise.resolve()
    assert.equal(details.props.provider, 'claude_code')
    assert.equal(details.props.roundToHour, false)
    weekly.props.onClick()
    await Promise.resolve()
    assert.equal(details.props.provider, 'codex')
    assert.equal(details.props.roundToHour, true)
})

test('Enter and Space activate a row from its focusable pace cell on either input mode', async t => {
    for (const trigger of ['hover focus', 'click']) {
        const { row, tip } = fixture(t, trigger)
        const weekly = row('seven-day')
        const gauge = row('seven-day-pace')
        const details = tip(weekly)
        const press = (handler, key) => {
            let defaultPrevented = false
            for (const listener of [].concat(handler)) listener({
                key,
                target: gauge,
                currentTarget: weekly,
                preventDefault: () => { defaultPrevented = true },
            })
            assert.equal(defaultPrevented, true)
        }
        press(weekly.props.onKeydown, ' ')
        await Promise.resolve()
        assert.equal(details.props.open, false)
        press(weekly.props.onKeyup, ' ')
        await Promise.resolve()
        assert.equal(details.props.open, true)
        press(weekly.props.onKeydown, 'Enter')
        await Promise.resolve()
        assert.equal(details.props.trigger, 'manual')
    }
})

test('an activated quota keeps hover hints closed until dismissed or another row is activated', t => {
    const { find } = fixture(t)
    const panel = find(el => el.props.class === 'usage-panel')
    const overlay = trigger => ({
        trigger, open: true,
        matches: selector => selector === 'wa-tooltip.usage-overlay',
        hide() { this.open = false },
    })
    const show = target => {
        let canceled = false
        panel.props.onWaShowCapture({
            target,
            preventDefault: () => { canceled = true },
            stopPropagation() {},
        })
        return !canceled
    }
    const first = overlay('manual')
    const next = overlay('manual')
    assert.equal(show(first), true)
    assert.equal(show(overlay('hover focus')), false)
    assert.equal(first.open, true)
    assert.equal(show(next), true)
    assert.equal(first.open, false)
    next.open = false
    assert.equal(show(overlay('hover focus')), true)
})
