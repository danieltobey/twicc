import test from 'node:test'
import assert from 'node:assert/strict'
import { createDesktopActivityAlerts } from './desktopActivity.js'

const event = { session_id: 'chat', event_id: 'first', action: 'type', text: 'private' }

function fixture() {
    const alerts = []
    const records = new Map()

    const browser = {
        Notification: class {
            static permission = 'granted'
            constructor(title, options) { alerts.push({ title, ...options }) }
        },
        indexedDB: {
            open() {
                const request = { result: { transaction } }
                queueMicrotask(() => request.onsuccess())
                return request
            },
        },
    }
    // Each tab has a separate connection to the same serialized store.
    function transaction(name, mode) {
        assert.equal(name, 'receipts')
        assert.equal(mode, 'readwrite')
        const tx = {
            objectStore: () => ({
                get(key) {
                    const read = {}
                    queueMicrotask(() => {
                        read.result = records.get(key)
                        read.onsuccess()
                        tx.oncomplete()
                    })
                    return read
                },
                put: (value, key) => records.set(key, value),
            }),
        }
        return tx
    }
    const tab = () => createDesktopActivityAlerts({
        browser, enabled: () => browser.enabled,
        getSession: id => id === 'chat' ? { title: 'Chat', hidden: browser.hidden } : null,
        translate: key => key.split('.').at(-1),
    })
    return { alerts, browser, tab, records }
}

test('desktop activity requires opt-in, permission, visible chat and known action', async () => {
    const { browser, alerts, tab } = fixture()
    const notify = tab()
    await notify(event)
    browser.enabled = true
    browser.hidden = true
    await notify(event)
    browser.hidden = false
    await notify({ ...event, action: 'private' })
    for (const permission of ['default', 'denied']) {
        browser.Notification.permission = permission
        await notify(event)
    }
    delete browser.Notification
    await notify(event)
    assert.deepEqual(alerts, [])
})

test('tabs and reconnects share receipts, only the chat and action reach the alert', async () => {
    const { alerts, browser, tab, records } = fixture()
    browser.enabled = true
    const focused = tab()
    const background = tab()
    await Promise.all([focused(event), background(event)])
    await tab()(event)
    assert.deepEqual(records.get('recent'), ['first'])
    assert.deepEqual(alerts, [{ title: 'Chat', body: 'type', tag: 'twicc-desktop-activity-chat', renotify: false }])
    await background({ ...event, event_id: 'second', action: 'click' })
    await focused({ ...event, event_id: 'third', session_id: 'unloaded' })
    assert.equal(alerts[1].tag, alerts[0].tag)
    assert.equal(alerts[1].body, 'click')
    assert.equal(alerts[2].title, 'unloaded')
    assert.notEqual(alerts[2].tag, alerts[0].tag)
})

test('unavailable browser facilities degrade to tab-local deduplication', async () => {
    const { browser, alerts, tab } = fixture()
    browser.enabled = true
    delete browser.indexedDB
    const notify = tab()
    await notify(event)
    await notify(event)
    browser.Notification = { permission: 'granted' }
    await notify({ ...event, event_id: 'second' })
    assert.equal(alerts.length, 1)
})

test('receipt history retains only the latest 64 opaque IDs across chats', async () => {
    const { browser, tab, records } = fixture()
    browser.enabled = true
    const ids = Array.from({ length: 64 }, (_, i) => String(i))
    records.set('recent', ids)
    await tab()(event)
    assert.deepEqual(records.get('recent'), [...ids.slice(1), event.event_id])
})
