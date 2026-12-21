import assert from 'node:assert/strict'
import test from 'node:test'
import { canFitAutomaticTitle, measureTitleBudget, titleCharacterBudget } from './titleFit.js'

test('title budget floors to a whole cell, falls back below 16 and caps at 200', () => {
    assert.equal(titleCharacterBudget(159.9, 10), null)
    assert.equal(titleCharacterBudget(160, 10), 16)
    assert.equal(titleCharacterBudget(369.9, 10), 36)
    assert.equal(titleCharacterBudget(2055, 10), 200)
    assert.equal(titleCharacterBudget(NaN, 10), null)
    assert.equal(titleCharacterBudget(160, 0), null)
})

test('only automatic or untitled sessions supply a fitting lane', () => {
    assert.equal(canFitAutomaticTitle({ title: null }), true)
    assert.equal(canFitAutomaticTitle({ title: 'Generated', title_origin: 'auto' }), true)
    assert.equal(canFitAutomaticTitle({ title: 'Generated', title_origin: 'auto', has_pending_title: true }), false)
    assert.equal(canFitAutomaticTitle({ title: 'Manual', title_origin: 'user' }), false)
    assert.equal(canFitAutomaticTitle({ title: 'Imported', title_origin: '' }), false)
})

function fixture({ titleBounds = { left: 48, right: 371, top: 52, bottom: 70 }, open = true,
    visible = true, row = true, cssVisible = true } = {}) {
    const canvasContext = { font: '', measureText: () => ({ width: 8 }) }
    const list = { getBoundingClientRect: () => ({ left: 0, right: 360, top: 50, bottom: 500 }) }
    const title = {
        getBoundingClientRect: () => titleBounds,
        closest(selector) { return selector === '.session-list' ? list : null },
    }
    const scope = { querySelector: selector => row && selector === '#session-button-nested [data-title-fit-slot]' ? title : null }
    const doc = {
        visibilityState: visible ? 'visible' : 'hidden',
        defaultView: {
            innerWidth: 760, innerHeight: 720,
            CSS: { escape: value => value },
            getComputedStyle: () => ({
                visibility: cssVisible ? 'visible' : 'hidden', fontWeight: '700', fontSize: '14px', letterSpacing: '0.2px',
                getPropertyValue: name => name === '--wa-font-family-code' ? '"Test Mono", monospace' : '',
            }),
        },
        querySelector: selector => open && selector === '[data-title-fit-visible]' ? scope : null,
        createElement: name => ({ getContext: type => name === 'canvas' && type === '2d' ? canvasContext : null }),
    }
    return { doc, canvasContext }
}

test('measurement uses the nested title lane, its scroller clipping and the code font', () => {
    const { doc, canvasContext } = fixture()
    assert.equal(measureTitleBudget('nested', doc), 38) // Floor of (360 - 48) / 8.2.
    assert.equal(canvasContext.font, '700 14px "Test Mono", monospace')
})

test('measurement skips the font read for missing or unusable rows', () => {
    for (const options of [
        { open: false }, { visible: false }, { row: false }, { cssVisible: false },
        { titleBounds: { left: 48, right: 371, top: 15, bottom: 40 } },
    ]) {
        const { doc, canvasContext } = fixture(options)
        assert.equal(measureTitleBudget('nested', doc), null)
        assert.equal(canvasContext.font, '')
    }
    const { doc } = fixture({ titleBounds: { left: 48, right: 172, top: 52, bottom: 70 } })
    assert.equal(measureTitleBudget('nested', doc), null)
})
