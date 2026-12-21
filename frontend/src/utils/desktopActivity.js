// Only opaque invocation IDs are stored. Live delivery never reads a backlog.
const RECEIPTS = 'twicc-desktop-activity-receipts'
const actions = new Set(['click', 'type', 'scroll', 'drag', 'move', 'key', 'touch', 'focus', 'window', 'clipboard', 'interact'])

function openReceipts(browser) {
    return new Promise((resolve, reject) => {
        const request = browser.indexedDB.open(RECEIPTS, 1)
        request.onupgradeneeded = () => request.result.createObjectStore('receipts')
        request.onerror = () => reject(request.error)
        request.onsuccess = () => resolve(request.result)
    })
}

// IndexedDB serializes overlapping read/write transactions across renderers.
// A localStorage write can still be invisible to another tab after a Web Lock
// is released. Wait for commit before letting the winning tab show the alert.
function claim(db, event) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction('receipts', 'readwrite')
        const store = tx.objectStore('receipts')
        const read = store.get('recent')
        let claimed = false
        read.onsuccess = () => {
            const recent = Array.isArray(read.result) ? read.result : []
            if (recent.includes(event)) return
            store.put([...recent.slice(-63), event], 'recent')
            claimed = true
        }
        tx.oncomplete = () => resolve(claimed)
        tx.onabort = () => reject(tx.error)
    })
}

export function createDesktopActivityAlerts({ enabled, getSession, translate, browser }) {
    let connection
    let recent = []

    return async function notify({ session_id: id, event_id: event, action }) {
        if (!enabled() || browser.Notification?.permission !== 'granted'
            || typeof id !== 'string' || !id || typeof event !== 'string' || !event
            || !actions.has(action) || recent.includes(event) || getSession(id)?.hidden) return

        recent = [...recent.slice(-63), event]
        try {
            connection ??= openReceipts(browser).then(db => {
                db.onclose = db.onversionchange = () => {
                    db.close()
                    connection = undefined
                }
                return db
            })
            if (!await claim(await connection, event)) return
        } catch { /* Storage unavailable. Keep tab-local receipts and a shared tag. */ }

        const session = getSession(id)
        if (session?.hidden || !enabled() || browser.Notification?.permission !== 'granted') return
        try {
            const notification = new browser.Notification(session?.title || id, {
                body: translate(`settings.notifications.desktopActivity.${action}`),
                tag: `twicc-desktop-activity-${id}`,
                renotify: false,
            })
            notification.onclick = () => {
                browser.focus()
                notification.close()
            }
        } catch { /* Some mobile browsers only support service-worker notifications. */ }
    }
}
