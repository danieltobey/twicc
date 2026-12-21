import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compileTemplate, parse } from '@vue/compiler-sfc'
import * as Vue from 'vue'
import { createNotificationHistory } from '../../composables/notificationHistory.js'

const source = readFileSync(new URL('./CustomNotification.vue', import.meta.url), 'utf8')
const script = source.slice(source.indexOf('const secondsRemaining = ref(null)'), source.indexOf('</script>'))

function setup(t, duration, history = createNotificationHistory()) {
    let cleared = 0
    let marked = 0
    const cleanups = []
    const props = { item: { id: 'one', createdAt: 1, props: {
        dismissAfter: duration,
        notificationId: history.record('info', {}),
        markAutoClear: () => { marked++ },
    }, clear: () => { cleared++ } } }
    const make = new Function('notificationHistory', 'props', 'ref', 'shallowRef', 'watch', 'onMounted', 'onBeforeUnmount', `${script}; return { secondsRemaining, initialSeconds, onPointerEnter }`)
    const ref = value => ({ value })
    const controls = make(history, props, ref, ref, (_source, callback) => callback(), () => {}, fn => cleanups.push(fn))
    t.after(() => cleanups.forEach(fn => fn()))
    return { ...controls, get cleared() { return cleared }, get marked() { return marked } }
}

function useClock(t) {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
    return t.mock.timers
}

test('addressing one toast reads only that entry while automatic expiry leaves the other unread', t => {
    const clock = useClock(t)
    const history = createNotificationHistory()
    const hovered = setup(t, 500, history)
    const other = setup(t, 500, history)
    hovered.onPointerEnter({ pointerType: 'mouse' })
    clock.tick(500)
    assert.equal(other.cleared, 1)
    assert.deepEqual(history.entries.value.map(entry => entry.read), [false, true])
})

test('countdown clears the notification when its time expires, even after a touch', t => {
    const clock = useClock(t)
    const fixture = setup(t, 350)
    fixture.onPointerEnter({ pointerType: 'touch' })
    assert.equal(fixture.secondsRemaining.value, 1)
    clock.tick(350)
    assert.equal(fixture.cleared, 1)
    assert.equal(fixture.marked, 1)
})

test('the rendered bar shares the exact timeout and steps with Dismiss under reduced motion', t => {
    const clock = useClock(t)
    const { descriptor } = parse(source)
    const { code } = compileTemplate({
        source: descriptor.template.content, filename: 'CustomNotification.vue', id: 'timer',
        compilerOptions: { mode: 'function', isCustomElement: tag => tag.startsWith('wa-') },
    })
    const render = new Function('Vue', code)({ ...Vue, renderSlot: () => null })
    function bar(fixture, duration, hasTitle = false) {
        const node = render({
            item: { props: { dismissAfter: duration } }, hasTitle, $slots: {},
            initialSeconds: fixture.initialSeconds.value, secondsRemaining: fixture.secondsRemaining.value,
        }, [])
        const content = node.children.find(child => child.props?.class === 'Notivue__content')
        return content.children.find(child => child.props?.class?.includes('notification-timer'))?.props
    }
    const timed = setup(t, 2150)
    assert.equal(bar(timed, 2150).style.animationDuration, '2150ms')
    assert.equal(bar(timed, 2150).style['--remaining'], 1)
    timed.onPointerEnter({ pointerType: 'touch' })
    clock.tick(150)
    assert.equal(bar(timed, 2150).style['--remaining'], 2 / 3)
    clock.tick(2000)
    assert.equal(bar(timed, 2150).style['--remaining'], 0)
    assert.equal(timed.cleared, 1)

    const hovered = setup(t, 5000)
    hovered.onPointerEnter({ pointerType: 'mouse' })
    assert.equal(bar(hovered, 5000).class, 'notification-timer')
    const untimed = setup(t, Infinity)
    assert.equal(bar(untimed, Infinity, true).class, 'notification-timer')
    assert.equal(bar(untimed, Infinity), undefined)
})

test('the initial countdown reserves the width across ticks and hover cancels only that notification', t => {
    const clock = useClock(t)
    const hovered = setup(t, 10000)
    const other = setup(t, 2000)
    clock.tick(1000)
    assert.equal(hovered.secondsRemaining.value, 9)
    assert.equal(hovered.initialSeconds.value, 10)

    hovered.onPointerEnter({ pointerType: 'mouse' })
    assert.equal(hovered.secondsRemaining.value, null)
    assert.equal(hovered.initialSeconds.value, 10)
    assert.equal(other.secondsRemaining.value, 1)

    clock.tick(10000)
    assert.equal(other.cleared, 1)
    assert.equal(other.marked, 1)
    assert.equal(hovered.cleared, 0)
    assert.equal(hovered.marked, 0)
})

test('untimed notifications never reserve a countdown width', t => {
    const clock = useClock(t)
    for (const duration of [undefined, 0, -1, Infinity]) {
        const fixture = setup(t, duration)
        assert.equal(fixture.initialSeconds.value, null)
        assert.equal(fixture.secondsRemaining.value, null)
        clock.tick(1000)
        assert.equal(fixture.cleared, 0)
    }
})
