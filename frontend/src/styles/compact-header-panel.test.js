import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const norm = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').trim()

// Project and subagent details still use the compact glass panel. The main chat
// header keeps its actions and identity in the normal document flow.
const HEADERS = [
    ['subagent header', 'components/session/detail/SessionHeader.vue', 'session-collapsible-rows', 'session-header', '../../../utils/compactHeight', 'var(--wa-space-xs)', 'compactDetails', ' .session-header\\[data-session-type="subagent"\\]'],
    ['project header', 'components/project/ProjectDetailHeader.vue', 'detail-collapsible-rows', 'detail-header', '../../utils/compactHeight', 'var(--wa-space-m)', 'compactHeight', ''],
]

for (const [name, file, rows, header, importPath, gap, glassCondition, compactScope] of HEADERS) {
    const sfc = readFileSync(join(here, '..', file), 'utf8')
    const style = norm(sfc.slice(sfc.indexOf('<style')))

    test(`${name}: the rows get the glass class only at compact height, from a ref (the styles read a class Vue cannot watch)`, () => {
        assert.ok(sfc.includes(`<div class="${rows}" :class="{ 'glass-surface': ${glassCondition} }">`))
        // compactHeight comes from the shared ref; the same import may carry other names (the root font size).
        assert.ok(new RegExp(`import \\{ compactHeight[^}]*\\} from '${importPath}'`).test(sfc))
    })

    test(`${name}: the panel hangs inset under the title row with a full radius, and does not use opacity`, () => {
        const m = style.match(new RegExp(`:where\\(html\\.compact-height\\)${compactScope} \\.${rows} \\{([^}]*)\\}`))[1]
        for (const decl of ['position: absolute;', 'top: 100%;', 'left: var(--wa-space-xs);', 'right: var(--wa-space-xs);', 'border-radius: var(--wa-border-radius-l);', `gap: ${gap};`]) {
            assert.ok(m.includes(decl), decl)
        }
        assert.doesNotMatch(m, /opacity: [01];|background|box-shadow/)
    })

    test(`${name}: it reveals through --twicc-reveal (glass fades without stopping the blur) and a small move`, () => {
        const closed = style.match(new RegExp(`:where\\(html\\.compact-height\\)${compactScope} \\.${rows} \\{([^}]*)\\}`))[1]
        assert.ok(closed.includes('--twicc-reveal: 0;'))
        assert.ok(closed.includes('--twicc-reveal-filter: opacity(var(--twicc-reveal));'))
        assert.ok(closed.includes('translate: 0 calc(-0.5rem * var(--motion-amount));'))
        assert.ok(closed.includes('transition: --twicc-reveal var(--motion-dur-2) ease-in-out, translate var(--motion-dur-2) var(--motion-ease-out), visibility var(--motion-dur-2);'))
        const open = style.match(new RegExp(`:where\\(html\\.compact-height\\) \\.${header}\\.compact-expanded \\.${rows} \\{([^}]*)\\}`))[1]
        assert.ok(open.includes('--twicc-reveal: 1;') && open.includes('translate: 0 0;') && open.includes('visibility: visible;'))
    })
}

test('the main chat header stays in flow at compact height and keeps its single-line layer', () => {
    const sfc = readFileSync(join(here, '../components/session/detail/SessionHeader.vue'), 'utf8')
    const style = norm(sfc.slice(sfc.indexOf('<style')))
    const layer = norm(readFileSync(join(here, 'style-layers/single-line-header.css'), 'utf8'))
    assert.match(sfc, /const compactDetails = computed\(\(\) => props\.mode === 'subagent' && compactHeight\.value\)/)
    assert.match(style, /\.session-collapsible-rows \{ display: contents; \}/)
    assert.doesNotMatch(style, /:where\(html\.compact-height\) \.session-collapsible-rows \{/)
    assert.doesNotMatch(sfc, /compact-tool-button|compact-live-button/)
    assert.match(layer, /\.style-layer-single-line-header \.session-header\[data-session-type="session"\] \{ flex-flow: row wrap;/)
    assert.doesNotMatch(layer, /not\(\.compact-height\)/)
})

test('the single-line header reserves real marker space plus a readable title width', () => {
    const sfc = readFileSync(join(here, '../components/session/detail/SessionHeader.vue'), 'utf8')
    const source = sfc.match(/^function measureTitleMinimum\(\) \{[\s\S]*?^\}/m)?.[0]
    assert.ok(source)
    const makeMeasure = new Function('titleTextRef', 'titleRef', 'titleMinimum', 'rootFontSizePx', `${source}\nreturn measureTitleMinimum`)
    for (const [labelWidth, expected] of [[450, '238px'], [80, '142px']]) {
        const titleMinimum = { value: null }
        const text = {
            getBoundingClientRect: () => ({ width: 65 }),
            ownerDocument: { createRange: () => ({ selectNodeContents() {}, getBoundingClientRect: () => ({ width: labelWidth }) }) },
        }
        makeMeasure({ value: text }, { value: { getBoundingClientRect: () => ({ width: 127 }) } }, titleMinimum, { value: 16 })()
        assert.equal(titleMinimum.value, expected)
    }
})
