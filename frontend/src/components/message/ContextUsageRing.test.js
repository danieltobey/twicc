import assert from 'node:assert/strict'
import { test } from 'node:test'
import { h, nextTick, reactive } from 'vue'
import { useI18n } from 'vue-i18n'
import { compileComponent, descendants, makeRenderer } from '../../../tests/helpers/scrollerComponentHarness.js'
import { loadLocaleMessages } from '../../i18n/index.js'

function mountRing(usage, maximum) {
    const state = reactive({ usage, maximum, isTouchDevice: false })
    const Ring = compileComponent(new URL('./ContextUsageRing.vue', import.meta.url), {
        '../../stores/data': {
            useDataStore: () => ({
                getSession: () => ({ context_usage: state.usage }),
                getEffectiveContextMax: () => state.maximum,
            }),
        },
        '../../stores/settings': { useSettingsStore: () => state },
        '../ui/AppTooltip.vue': {
            props: { for: String, trigger: String, force: Boolean },
            setup(props, { slots }) {
                return () => h('usage-tooltip', { ...props }, slots.default())
            },
        },
    })
    const { renderer, root } = makeRenderer()
    let locale
    const app = renderer.createApp({
        setup() {
            locale = useI18n().locale
            return () => h(Ring, { sessionId: 'fixture' })
        },
    })
    app.mount(root)
    return {
        app, state, locale,
        button: () => descendants(root, node => node.type === 'button')[0],
        ring: () => descendants(root, node => node.type === 'wa-progress-ring')[0],
        tooltip: () => descendants(root, node => node.type === 'usage-tooltip')[0],
    }
}

test('the ring presents a localized ratio for the configured window', async t => {
    await loadLocaleMessages('de')
    const fixture = mountRing(48_000, 200_000)
    t.after(() => fixture.app.unmount())
    const { button, ring, tooltip, state, locale } = fixture
    const tooltipText = () => tooltip().children.map(node => node.text).join('').trim()

    assert.equal(ring().props.value, 24)
    assert.equal(tooltipText(), '48,000 / 200,000')
    assert.equal(button().props['aria-haspopup'], undefined)
    assert.equal(tooltip().props.for, button().props.id)
    assert.equal(tooltip().props.trigger, 'hover focus')

    locale.value = 'de'
    state.isTouchDevice = true
    await nextTick()
    assert.equal(tooltipText(), '48.000 / 200.000')
    assert.equal(tooltip().props.trigger, 'click')
    assert.equal(tooltip().props.force, true)
})

test('unknown usage and capacity hide the ring, but zero usage is real', async t => {
    const fixture = mountRing(null, 200_000)
    t.after(() => fixture.app.unmount())
    assert.equal(fixture.ring(), undefined)
    assert.equal(fixture.tooltip(), undefined)

    fixture.state.usage = 0
    await nextTick()
    assert.equal(fixture.ring().props.value, 0)

    fixture.state.maximum = null
    await nextTick()
    assert.equal(fixture.ring(), undefined)
})
