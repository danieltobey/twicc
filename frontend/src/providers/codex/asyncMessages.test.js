import assert from 'node:assert/strict'
import test from 'node:test'

import { EMPTY_ASYNC_MESSAGES, mergeCodexAsyncMessages } from './asyncMessages.js'

test('live and indexed async records share their call ID, with stable order and canonical text', () => {
    const call = { id: 'call_a', text: 'call text', line_num: 4, source: 'call' }
    const delivery = { id: 'call_a', text: 'delivered text', line_num: 6, source: 'delivery' }
    const repeat = { id: 'call_b', text: 'delivered text', line_num: 8, source: 'delivery' }
    const live = mergeCodexAsyncMessages(EMPTY_ASYNC_MESSAGES, [delivery, repeat])
    const hydrated = mergeCodexAsyncMessages(live, [call])
    const expected = [{ ...delivery, line_num: 4 }, repeat]
    assert.deepEqual(hydrated, expected)
    assert.deepEqual(mergeCodexAsyncMessages([call], [delivery, repeat]), expected)
    assert.strictEqual(mergeCodexAsyncMessages(hydrated, [call, repeat]), hydrated)
    assert.strictEqual(mergeCodexAsyncMessages(hydrated, []), hydrated)
})
