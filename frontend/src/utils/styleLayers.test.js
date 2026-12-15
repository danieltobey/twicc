import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'

import {
    STYLE_LAYERS,
    applyStyleLayers,
    initStyleLayers,
    isStyleLayerList,
    normalizeStyleLayers,
    styleLayerClass,
    withStyleLayer,
} from './styleLayers.js'
import { SYNCED_SETTINGS_KEYS } from '../constants.js'

const stylesDir = new URL('../styles/style-layers/', import.meta.url)
const en = JSON.parse(readFileSync(new URL('../i18n/locales/en.json', import.meta.url), 'utf8'))

function fakeRoot(initial = []) {
    const classes = new Set(initial)
    return {
        classes,
        classList: {
            toggle: (name, force) => { if (force) classes.add(name); else classes.delete(name) },
        },
    }
}

test('the registry ships the four layers, each with its English label and hint', () => {
    assert.deepEqual(STYLE_LAYERS.map(layer => layer.id), ['flat', 'single-line-header', 'single-line-composer', 'tight-bubbles'])
    for (const layer of STYLE_LAYERS) {
        assert.equal(typeof en[layer.labelKey], 'string', layer.labelKey)
        assert.equal(typeof en[layer.hintKey], 'string', layer.hintKey)
    }
})

test('normalize keeps known ids once, in registry order, and drops the rest', () => {
    assert.deepEqual(normalizeStyleLayers(['tight-bubbles', 'nope', 'flat', 'flat']), ['flat', 'tight-bubbles'])
    assert.deepEqual(normalizeStyleLayers(null), [])
    assert.deepEqual(normalizeStyleLayers('flat'), [])
    assert.equal(isStyleLayerList(['flat', 'later-layer']), true)
    assert.equal(isStyleLayerList(['flat', 3]), false)
    assert.equal(isStyleLayerList(null), false)
})

test('turning a layer on or off returns the normalized list', () => {
    assert.deepEqual(withStyleLayer([], 'tight-bubbles', true), ['tight-bubbles'])
    assert.deepEqual(withStyleLayer(['tight-bubbles'], 'flat', true), ['flat', 'tight-bubbles'])
    assert.deepEqual(withStyleLayer(['flat', 'tight-bubbles', 'gone'], 'flat', false), ['tight-bubbles'])
    assert.deepEqual(withStyleLayer(['flat'], 'nope', true), ['flat'])
})

test('apply sets exactly the enabled layers\' root classes and leaves other classes alone', () => {
    const root = fakeRoot(['wa-dark', styleLayerClass('single-line-header')])
    applyStyleLayers(['flat', 'nope'], root)
    assert.deepEqual([...root.classes].sort(), ['style-layer-flat', 'wa-dark'])
    applyStyleLayers([], root)
    assert.deepEqual([...root.classes], ['wa-dark'])
})

test('startup applies the layers cached in localStorage, and tolerates a broken cache', () => {
    const saved = { localStorage: globalThis.localStorage, document: globalThis.document }
    const root = fakeRoot()
    globalThis.document = { documentElement: root }
    try {
        globalThis.localStorage = { getItem: () => JSON.stringify({ styleLayers: ['tight-bubbles'] }) }
        initStyleLayers()
        assert.deepEqual([...root.classes], ['style-layer-tight-bubbles'])
        globalThis.localStorage = { getItem: () => '{not json' }
        initStyleLayers()
        assert.deepEqual([...root.classes], [])
    } finally {
        globalThis.localStorage = saved.localStorage
        globalThis.document = saved.document
    }
})

test('each registry layer has one stylesheet, and each stylesheet a registry entry', () => {
    const files = readdirSync(stylesDir).filter(name => name.endsWith('.css')).map(name => name.slice(0, -4)).sort()
    assert.deepEqual(files, STYLE_LAYERS.map(layer => layer.id).sort())
})

test('every rule of a layer stylesheet is scoped under its root class', () => {
    for (const { id } of STYLE_LAYERS) {
        const css = readFileSync(new URL(`${id}.css`, stylesDir), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
        const scope = `:root.${styleLayerClass(id)}`
        // The selector before each `{`: the text since the previous `{`, `}` or `;`.
        const preludes = [...css.matchAll(/(?:^|[{};])([^{};]*)\{/g)].map(match => match[1].trim())
        assert.ok(preludes.length > 0, id)
        for (const prelude of preludes) {
            if (prelude.startsWith('@')) continue
            for (const selector of prelude.split(/,(?![^(]*\))/)) {
                const trimmed = selector.trim()
                assert.ok(
                    trimmed.startsWith(scope) && !/^[\w-]/.test(trimmed.slice(scope.length)),
                    `${id}.css: "${trimmed}" is not scoped under ${scope}`,
                )
            }
        }
    }
})

test('the setting is synced, defaults to no layer and is wired in the store', () => {
    assert.equal(SYNCED_SETTINGS_KEYS.has('styleLayers'), true)
    const source = readFileSync(new URL('../stores/settings.js', import.meta.url), 'utf8')
    assert.match(source, /styleLayers: \[\],/)
    assert.match(source, /styleLayers: isStyleLayerList,/)
    assert.match(source, /styleLayers: store\.styleLayers,/)
    assert.match(source, /applyStyleLayers\(store\.styleLayers\)/)
    const main = readFileSync(new URL('../main.js', import.meta.url), 'utf8')
    assert.match(main, /initStyleLayers\(\)/)
    assert.match(main, /import '\.\/styles\/style-layers\/index\.js'/)
})
