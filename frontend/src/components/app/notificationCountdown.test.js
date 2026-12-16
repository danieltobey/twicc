import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('./CustomNotification.vue', import.meta.url), 'utf8')
const script = source.slice(source.indexOf('const secondsRemaining = ref(null)'), source.indexOf('</script>'))

function setup(duration) {
    let cleared = 0
    let marked = 0
    const cleanups = []
    const props = { item: { id: 'one', createdAt: 1, props: {
        dismissAfter: duration,
        markAutoClear: () => { marked++ },
    }, clear: () => { cleared++ } } }
    const make = new Function('props', 'ref', 'shallowRef', 'watch', 'onMounted', 'onBeforeUnmount', `${script}; return { secondsRemaining, onPointerEnter }`)
    const ref = value => ({ value })
    const controls = make(props, ref, ref, (_source, callback) => callback(), () => {}, fn => cleanups.push(fn))
    return { ...controls, get cleared() { return cleared }, get marked() { return marked }, cleanup: () => cleanups.forEach(fn => fn()) }
}

test('countdown clears the notification when its time expires', async () => {
    const fixture = setup(35)
    assert.equal(fixture.secondsRemaining.value, 1)
    await new Promise(resolve => setTimeout(resolve, 70))
    assert.equal(fixture.cleared, 1)
    assert.equal(fixture.marked, 1)
    fixture.cleanup()
})

test('hover cancels the countdown and automatic dismissal', async () => {
    const fixture = setup(35)
    fixture.onPointerEnter({ pointerType: 'mouse' })
    assert.equal(fixture.secondsRemaining.value, null)
    await new Promise(resolve => setTimeout(resolve, 70))
    assert.equal(fixture.cleared, 0)
    fixture.cleanup()
})
