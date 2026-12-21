import test from 'node:test'
import assert from 'node:assert/strict'
import { effectScope, nextTick, reactive } from 'vue'
import { createNotificationHistory } from './notificationHistory.js'

test('history retains the latest 50 in this tab and reads one or the current batch only', () => {
    const history = createNotificationHistory()
    for (let i = 0; i < 51; i++) history.record('success', {})
    assert.equal(history.unread.value, 50)
    assert.equal(history.entries.value.at(-1).id, 2)
    history.readOne(51)
    assert.equal(history.entries.value[0].read, true)
    assert.equal(history.unread.value, 49)
    history.readAll()
    history.record('warning', {})
    assert.equal(history.unread.value, 1)
    assert.equal(history.entries.value.length, 50)
    assert.equal(createNotificationHistory().entries.value.length, 0)
})

test('visiting a chat acknowledges only its entries and lost visibility removes its history', async t => {
    const history = createNotificationHistory()
    const route = reactive({ params: {} })
    const sessions = reactive({ a: {}, b: {}, c: { hidden: true } })
    const store = { getSession: id => sessions[id], processStates: {} }
    const scope = effectScope()
    scope.run(() => history.connect(route, store))
    t.after(() => scope.stop())
    for (const sessionId of ['a', 'b', 'a', 'c']) history.record('info', { contentProps: { sessionId } })
    await nextTick()
    assert.equal(history.unread.value, 3)
    route.params.sessionId = 'a'
    await nextTick()
    assert.equal(history.unread.value, 1)
    assert.deepEqual(sessions.a, {})
    sessions.a.hidden = true
    await nextTick()
    assert.deepEqual(history.entries.value.map(entry => entry.sessionId), ['b'])
    delete sessions.b
    await nextTick()
    assert.equal(history.unread.value, 0)
})
