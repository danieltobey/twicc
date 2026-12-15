// frontend/src/utils/styleLayers.js
// Style layers: optional looks and layout tweaks the user turns on one by one
// (Settings › Display › Style layers). Each layer is one CSS file,
// styles/style-layers/<id>.css, whose every rule is scoped under the root class
// `style-layer-<id>`; an enabled layer adds that class on <html>. No layer is on by
// default: the stock look is unchanged.
//
// Adding a layer: drop `styles/style-layers/<id>.css` (loaded by styles/style-layers/index.js)
// and add one entry below, with its i18n label and hint. No component edit.
//
// The enabled ids are a synced setting (`styleLayers`, same on every device). They are also
// cached in localStorage with the other settings, so initStyleLayers() applies them before the
// first paint, like the color scheme (utils/theme.js).

const STORAGE_KEY = 'twicc-settings'

/** The registry, in display order. */
export const STYLE_LAYERS = Object.freeze([
    Object.freeze({ id: 'flat', labelKey: 'settings.styleLayers.flat.label', hintKey: 'settings.styleLayers.flat.hint' }),
    Object.freeze({ id: 'single-line-header', labelKey: 'settings.styleLayers.singleLineHeader.label', hintKey: 'settings.styleLayers.singleLineHeader.hint' }),
    Object.freeze({ id: 'single-line-composer', labelKey: 'settings.styleLayers.singleLineComposer.label', hintKey: 'settings.styleLayers.singleLineComposer.hint' }),
    Object.freeze({ id: 'tight-bubbles', labelKey: 'settings.styleLayers.tightBubbles.label', hintKey: 'settings.styleLayers.tightBubbles.hint' }),
])

const KNOWN_IDS = new Set(STYLE_LAYERS.map(layer => layer.id))

/** The root class of a layer. */
export function styleLayerClass(id) {
    return `style-layer-${id}`
}

/** Shape check of the stored value: an array of strings (ids unknown here are tolerated, then ignored). */
export function isStyleLayerList(value) {
    return Array.isArray(value) && value.every(item => typeof item === 'string')
}

/**
 * The enabled ids that this build knows, without duplicates, in registry order.
 * Anything else (unknown ids, a non-array) is dropped.
 */
export function normalizeStyleLayers(value) {
    if (!Array.isArray(value)) return []
    const wanted = new Set(value.filter(id => KNOWN_IDS.has(id)))
    return STYLE_LAYERS.filter(layer => wanted.has(layer.id)).map(layer => layer.id)
}

/** The list after turning one layer on or off (normalized; an unknown id changes nothing). */
export function withStyleLayer(value, id, enabled) {
    const current = normalizeStyleLayers(value)
    if (!KNOWN_IDS.has(id)) return current
    const others = current.filter(other => other !== id)
    return normalizeStyleLayers(enabled ? [...others, id] : others)
}

/** Put exactly the enabled layers' classes on the root element (default: <html>). */
export function applyStyleLayers(value, root = globalThis.document?.documentElement) {
    if (!root?.classList) return
    const enabled = new Set(normalizeStyleLayers(value))
    for (const layer of STYLE_LAYERS) {
        root.classList.toggle(styleLayerClass(layer.id), enabled.has(layer.id))
    }
}

/** Startup, before the first paint: apply the layers cached in localStorage. */
export function initStyleLayers() {
    let stored = []
    try {
        const raw = localStorage.getItem(STORAGE_KEY)
        stored = raw ? JSON.parse(raw)?.styleLayers : []
    } catch {
        stored = []
    }
    applyStyleLayers(stored)
}
