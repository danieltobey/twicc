import assert from 'node:assert/strict'
import test from 'node:test'

import { formatPermissionExplanation } from './permissionExplanation.js'

test('permission explanation keeps at most two sentences', () => {
    assert.equal(
        formatPermissionExplanation(' Write the output to a log. The old log will be replaced. Extra sentence. '),
        'Write the output to a log. The old log will be replaced.',
    )
    assert.equal(
        formatPermissionExplanation('Copy v1.2 of the report. It stays on disk.'),
        'Copy v1.2 of the report. It stays on disk.',
    )
})

test('missing or blank permission explanations render as empty', () => {
    for (const text of [null, undefined, '  ', {}]) {
        assert.equal(formatPermissionExplanation(text), '')
    }
    assert.equal(formatPermissionExplanation('List the project files'), 'List the project files')
})
