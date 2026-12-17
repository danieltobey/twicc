import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('./SessionListItem.vue', import.meta.url), 'utf8')

test('metrics wrap inside a shrinkable track and preserve the activity time', () => {
    assert.match(source, /grid-template-columns:\s*minmax\(0,\s*1fr\)\s+max-content/)
    assert.match(source, /\.session-cost\s*\{[^}]*min-width:\s*0;[^}]*flex-wrap:\s*wrap/s)
    assert.match(source, /\.session-cost\s*>\s*span\s*\{[^}]*white-space:\s*nowrap/s)
    assert.match(source, /\.session-mtime\s*\{[^}]*white-space:\s*nowrap/s)
})
