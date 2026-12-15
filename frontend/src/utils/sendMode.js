/**
 * Queue Send / Interrupt Send while the agent is working.
 *
 * Pure module: no imports. While a turn is running, a message can be queued
 * (handed to the agent, which takes it between its steps) or sent after
 * interrupting the running turn. The choice is a per-device setting; the
 * other mode is one key away (Ctrl/Cmd+Enter).
 */

/** How long to wait for the interrupted turn to end before giving up (ms). */
export const INTERRUPT_WAIT_MS = 10000

/** @param {unknown} mode @returns {'queue' | 'interrupt'} */
export function normalizeSendMode(mode) {
    return mode === 'interrupt' ? 'interrupt' : 'queue'
}

/** @param {'queue' | 'interrupt'} mode @returns {'queue' | 'interrupt'} */
export function otherSendMode(mode) {
    return normalizeSendMode(mode) === 'queue' ? 'interrupt' : 'queue'
}

/**
 * The mode a send really uses. Outside a running turn there is nothing to
 * queue or interrupt, and a settings-only update never interrupts.
 * @param {{ mode: unknown, working: boolean, settingsOnly?: boolean }} options
 * @returns {'queue' | 'interrupt'}
 */
export function effectiveSendMode({ mode, working, settingsOnly = false }) {
    if (!working || settingsOnly) return 'queue'
    return normalizeSendMode(mode)
}

/**
 * Mode of a composer send key.
 *
 * - Ctrl/Cmd+Enter sends in the other mode, but only when a bare Enter also
 *   sends ("Send with Enter" on): otherwise Ctrl/Cmd+Enter is the only send
 *   key and keeps the chosen mode (so Queue stays one key away by default).
 * - Every other send key (a bare Enter) uses the chosen mode.
 * @param {{ ctrlOrMeta: boolean, sendWithEnter: boolean, mode: unknown }} options
 * @returns {'queue' | 'interrupt'}
 */
export function sendKeyMode({ ctrlOrMeta, sendWithEnter, mode }) {
    const chosen = normalizeSendMode(mode)
    return ctrlOrMeta && sendWithEnter ? otherSendMode(chosen) : chosen
}

/**
 * Interrupt the running turn and wait until it has ended.
 *
 * The interrupt request has no acknowledgement of its own: the backend
 * reports the turn's end through the normal process state change. So this
 * sends the request, then waits for the state to leave "working". The message
 * must only be sent afterwards: a message sent while the turn is still
 * running is queued into it and the late interrupt would then abort it.
 *
 * @param {object} deps
 * @param {() => boolean} deps.interrupt - sends the request; false when it could not leave
 * @param {() => boolean} deps.isWorking - current state: a turn is running
 * @param {(listener: () => void) => (() => void)} deps.watch - calls `listener` on every state change; returns an unsubscribe
 * @param {number} [deps.timeoutMs]
 * @param {(fn: () => void, ms: number) => any} [deps.setTimeoutFn]
 * @param {(handle: any) => void} [deps.clearTimeoutFn]
 * @returns {Promise<'interrupted' | 'already-idle' | 'not-sent' | 'timeout'>}
 */
export function interruptAndWait({
    interrupt, isWorking, watch, timeoutMs = INTERRUPT_WAIT_MS,
    setTimeoutFn = setTimeout, clearTimeoutFn = clearTimeout,
}) {
    if (!isWorking()) return Promise.resolve('already-idle')
    return new Promise(resolve => {
        let timer = null
        let unwatch = () => {}
        const finish = result => {
            clearTimeoutFn(timer)
            unwatch()
            resolve(result)
        }
        // Watch before sending, so a state change racing the request is not missed.
        unwatch = watch(() => {
            if (!isWorking()) finish('interrupted')
        })
        timer = setTimeoutFn(() => finish('timeout'), timeoutMs)
        if (!interrupt()) finish('not-sent')
    })
}
