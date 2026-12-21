// Row archive button (setting "Archive button on session rows"): when it shows, what it does,
// and that its click never reaches the row link.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { parse, compileScript } from '@vue/compiler-sfc'

const source = readFileSync(new URL('./SessionListItem.vue', import.meta.url), 'utf8')
const { descriptor } = parse(source, { filename: 'SessionListItem.vue' })
const compiled = compileScript(descriptor, { id: 'archive-button-test' }).content
    .replace(/import[\s\S]*?from ['"][^'"]+['"]\s*;?/g, '')
    .replace('export default', 'const component =')

function fixture({ setting = true, processState = null, ...overrides } = {}) {
    const calls = []
    const events = []
    const props = {
        session: { id: 's1', project_id: 'p1' },
        showMenu: true, linkSource: true, selectionEnabled: true,
        ...overrides,
    }
    const context = {
        useI18n: () => ({ t: key => key, n: value => String(value), locale: { value: 'en' } }),
        computed: getter => ({ get value() { return getter() } }),
        watch() {}, inject: () => null, onBeforeUnmount() {},
        ref: value => ({ value }),
        useRoute: () => ({ params: {}, query: {} }),
        useRouter: () => ({ resolve: () => ({ href: '/session' }) }),
        useDataStore: () => ({
            getProcessState: () => processState,
            isSessionStopping: () => false,
            setSessionArchived: (...args) => calls.push(['setSessionArchived', ...args]),
        }),
        useSettingsStore: () => ({ isShowRowArchiveButton: setting }),
        useCodeCommentsStore: () => ({}),
        useSessionSelectionStore: () => ({ active: false, selectedIds: new Set() }),
        useDragHover: () => ({ cancel() {} }),
        useSessionLinkTarget: () => ({ targetSessionId: { value: null } }),
        stopSessionProcess: (...args) => calls.push(JSON.parse(JSON.stringify(['stopSessionProcess', ...args]))),
        archiveStopLabel: (base, provider, shells) => `${base} (stop ${provider}, ${shells})`,
        backgroundShellCount: () => 2,
        getProviderLabel: () => 'Claude',
        PROCESS_STATE: { DEAD: 'dead', ASSISTANT_TURN: 'assistant_turn' },
        window: { addEventListener() {}, removeEventListener() {} },
        setTimeout, clearTimeout,
    }
    for (const match of source.matchAll(/import ([\s\S]*?) from ['"][^'"]+['"]/g)) {
        for (const name of match[1].replace(/[{}]/g, '').split(',').map(value => value.trim()).filter(Boolean)) {
            if (!(name in context)) context[name] = () => {}
        }
    }
    const component = runInNewContext(`${compiled}; component`, context)
    const row = component.setup(props, { expose() {}, emit: (...args) => events.push(args) })
    return { row, calls, events }
}

function click() {
    return {
        button: 0, prevented: false, stopped: false,
        preventDefault() { this.prevented = true }, stopPropagation() { this.stopped = true },
    }
}

test('the button shows only with the setting on, on main sidebar rows with a menu, never on drafts', () => {
    assert.equal(fixture().row.showArchiveButton.value, true)
    assert.equal(fixture({ session: { id: 's1', archived: true } }).row.showArchiveButton.value, true)
    assert.equal(fixture({ setting: false }).row.showArchiveButton.value, false)
    assert.equal(fixture({ session: { id: 's1', draft: true } }).row.showArchiveButton.value, false)
    assert.equal(fixture({ session: { id: 's1', draft: true, archived: true } }).row.showArchiveButton.value, false)
    // Picker and rail preview rows (no menu), home page list rows (not a link source).
    assert.equal(fixture({ showMenu: false }).row.showArchiveButton.value, false)
    assert.equal(fixture({ linkSource: false }).row.showArchiveButton.value, false)
})

test('the row button uses Archive or Unarchive while the menu describes stopping active work', () => {
    assert.equal(fixture().row.archiveButtonLabel.value, 'common.actions.archive')
    const { row } = fixture({ processState: { state: 'user_turn' } })
    assert.equal(row.archiveButtonLabel.value, 'common.actions.archive')
    assert.equal(row.archiveLabel.value, 'common.actions.archive (stop Claude, 2)')
    assert.equal(fixture({ session: { id: 's1', archived: true } }).row.archiveButtonLabel.value, 'common.actions.unarchive')
})

test('a click archives through the menu action and never opens the session', () => {
    const { row, calls, events } = fixture()
    const event = click()
    row.handleArchiveButtonClick(event)
    assert.deepEqual(calls, [['stopSessionProcess', 's1', { archive: true }]])
    assert.equal(event.prevented, true)
    assert.equal(event.stopped, true)
    assert.deepEqual(events, [])
})

test('a click on an archived row unarchives it', () => {
    const { row, calls, events } = fixture({ session: { id: 's1', project_id: 'p1', archived: true } })
    row.handleArchiveButtonClick(click())
    assert.deepEqual(calls, [['setSessionArchived', 'p1', 's1', false]])
    assert.deepEqual(events, [])
})

test('the menu entries run the same archive and unarchive actions', () => {
    const { row, calls } = fixture({ session: { id: 's1', project_id: 'p1' } })
    row.handleMenuSelect({ detail: { item: { value: 'archive' } } })
    row.handleMenuSelect({ detail: { item: { value: 'unarchive' } } })
    assert.deepEqual(calls, [
        ['stopSessionProcess', 's1', { archive: true }],
        ['setSessionArchived', 'p1', 's1', false],
    ])
})

test('the archive button is a sibling of the row link and receives native Enter activation', () => {
    const template = descriptor.template.content
    const linkEnd = template.indexOf('</wa-button>')
    const button = template.indexOf('class="session-archive-button"')
    const menu = template.indexOf('<LazyRowMenu')
    assert.ok(linkEnd > 0 && linkEnd < button && button < menu)
    const tag = template.slice(template.lastIndexOf('<button', button), template.indexOf('>', button))
    assert.match(tag, /@click="handleArchiveButtonClick"/)
    assert.match(tag, /@keydown\.enter\.stop(?:\s|$)/)
    assert.match(tag, /@mousedown\.stop/)
    assert.match(tag, /:aria-label="archiveButtonLabel"/)
    assert.match(template, /<AppTooltip\b[^>]*:for="rowId\('archive-button'\)"[^>]*>{{ archiveButtonLabel }}<\/AppTooltip>/)
})
