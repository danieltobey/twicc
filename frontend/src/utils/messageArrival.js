export const MESSAGE_ARRIVAL_DURATION_MS = 120_000

function timestampAt(rows, index) {
    const timestamp = rows[index]?.timestamp
    return timestamp ? Date.parse(timestamp) : NaN
}

const mix = (a, b, weight) => a * (1 - weight) + b * weight

// Build on the full row order so the gradient stays put as the scroller mounts
// and unmounts neighbors. Only visit rows near a requested index. Cache the two
// anchors of any untimed run so later scrolls and clock updates don't cross it again.
export function createMessageArrivalSampler(rows) {
    const untimedRuns = new Map()

    function untimedRun(index) {
        if (untimedRuns.has(index)) return untimedRuns.get(index)
        let left = index - 1
        let right = index + 1
        let before = timestampAt(rows, left)
        let after = timestampAt(rows, right)
        while (left >= 0 && !Number.isFinite(before)) before = timestampAt(rows, --left)
        while (right < rows.length && !Number.isFinite(after)) after = timestampAt(rows, ++right)
        const run = { left, right, before, after }
        for (let i = left + 1; i < right; i++) untimedRuns.set(i, run)
        return run
    }

    return function sample(index, now) {
        let expiresAt = Infinity
        function strength(timestamp) {
            const age = now - timestamp
            if (!(age >= 0 && age < MESSAGE_ARRIVAL_DURATION_MS)) return 0
            expiresAt = Math.min(expiresAt, timestamp + MESSAGE_ARRIVAL_DURATION_MS)
            return 1 - age / MESSAGE_ARRIVAL_DURATION_MS
        }

        function at(i) {
            const timestamp = timestampAt(rows, i)
            if (Number.isFinite(timestamp)) return strength(timestamp)
            const { left, right, before, after } = untimedRun(i)
            if (!Number.isFinite(before)) return strength(after)
            if (!Number.isFinite(after)) return strength(before)
            return mix(strength(before), strength(after), (i - left) / (right - left))
        }

        const middle = at(index)
        const top = index > 0 ? (at(index - 1) + middle) / 2 : middle
        const bottom = index + 1 < rows.length ? (middle + at(index + 1)) / 2 : middle
        return expiresAt < Infinity ? { top, middle, bottom, expiresAt } : null
    }
}

export function arrivalGradient({ top, middle, bottom }) {
    const stop = strength => `color-mix(in srgb, var(--wa-color-brand-60) calc(${strength.toFixed(4)} * 14%), transparent)`
    const edge = 'min(10%, 16px)'
    return `linear-gradient(to bottom, ${stop(top)}, ${stop(middle)} ${edge} calc(100% - ${edge}), ${stop(bottom)})`
}
