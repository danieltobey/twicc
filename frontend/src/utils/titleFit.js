export function canFitAutomaticTitle(session) {
    return !!session && !session.has_pending_title && (session.title == null || session.title_origin === 'auto')
}

export function titleCharacterBudget(width, cellWidth) {
    if (!Number.isFinite(width) || !Number.isFinite(cellWidth) || width <= 0 || cellWidth <= 0) return null
    const count = Math.min(200, Math.floor(width / cellWidth))
    return count >= 16 ? count : null
}

// Read only the sending chat's existing rendered row. Virtualized, filtered and
// closed lists do not supply a budget, including drafts with no sidebar row.
export function measureTitleBudget(sessionId, doc = globalThis.document) {
    const view = doc?.defaultView
    if (!view?.CSS?.escape || doc.visibilityState !== 'visible') return null
    const scope = doc.querySelector('[data-title-fit-visible]')
    const title = scope?.querySelector(`#${view.CSS.escape(`session-button-${sessionId}`)} [data-title-fit-slot]`)
    const list = title?.closest('.session-list')
    if (!list) return null

    const bounds = title.getBoundingClientRect()
    const clip = list.getBoundingClientRect()
    if (Math.min(bounds.bottom, clip.bottom, view.innerHeight) <= Math.max(bounds.top, clip.top, 0)) return null
    const width = Math.min(bounds.right, clip.right, view.innerWidth) - Math.max(bounds.left, clip.left, 0)
    if (width <= 0) return null

    const style = view.getComputedStyle(title)
    const fontFamily = style.getPropertyValue('--wa-font-family-code').trim()
    if (style.visibility !== 'visible' || !fontFamily) return null
    const canvas = doc.createElement('canvas').getContext('2d')
    if (!canvas) return null
    canvas.font = `${style.fontWeight} ${style.fontSize} ${fontFamily}`
    const spacing = Number.parseFloat(style.letterSpacing) || 0
    return titleCharacterBudget(width, canvas.measureText('0').width + spacing)
}
