import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('./CustomNotification.vue', import.meta.url), 'utf8')
const script = source.slice(source.indexOf('const secondsRemaining = ref(null)'), source.indexOf('</script>'))

function setup(t, duration) {
    let cleared = 0
    let marked = 0
    const cleanups = []
    const props = { item: { id: 'one', createdAt: 1, props: {
        dismissAfter: duration,
        markAutoClear: () => { marked++ },
    }, clear: () => { cleared++ } } }
    const make = new Function('props', 'ref', 'shallowRef', 'watch', 'onMounted', 'onBeforeUnmount', `${script}; return { secondsRemaining, initialSeconds, onPointerEnter }`)
    const ref = value => ({ value })
    const controls = make(props, ref, ref, (_source, callback) => callback(), () => {}, fn => cleanups.push(fn))
    t.after(() => cleanups.forEach(fn => fn()))
    return { ...controls, get cleared() { return cleared }, get marked() { return marked } }
}

function useClock(t) {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] })
    return t.mock.timers
}

test('countdown clears the notification when its time expires, even after a touch', t => {
    const clock = useClock(t)
    const fixture = setup(t, 350)
    fixture.onPointerEnter({ pointerType: 'touch' })
    assert.equal(fixture.secondsRemaining.value, 1)
    clock.tick(350)
    assert.equal(fixture.cleared, 1)
    assert.equal(fixture.marked, 1)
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
