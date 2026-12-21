/**
 * A user message gets half the visible message list height. CSS applies the
 * first-line minimum.
 * @param {number} viewportHeight - The DOM clientHeight of the scroller.
 * @returns {number}
 */
export function anchoredClampPx(viewportHeight) {
    return Math.floor(viewportHeight / 2)
}
