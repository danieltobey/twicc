import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { babelParse } from '@vue/compiler-sfc'
import { continuationPreview, continuationTarget, isQuotaError } from '../utils/continuation.js'
import { serializeDraftSession } from '../utils/draftSessions.js'

const source = readFileSync(new URL('./data.js', import.meta.url), 'utf8')
const actionNames = new Set(['dispatchContinuationDraft', 'refreshContinuationDraft', 'failContinuationSend',
    'deferContinuationBinding', 'clearContinuationDraft', 'acknowledgeContinuationSend'])
const definition = babelParse(source, { sourceType: 'module' }).program.body
    .find(node => node.type === 'ExportNamedDeclaration' && node.declaration?.declarations?.some(decl => decl.id.name === 'useDataStore'))
const store = definition.declaration.declarations[0].init.arguments[1]
const actions = store.properties.find(prop => prop.key?.name === 'actions').value.properties
    .filter(prop => actionNames.has(prop.key?.name)).map(prop => source.slice(prop.start, prop.end)).join(',\n')

function fixture({ writeFails = false, sender = () => true } = {}) {
    const events = []
    const draft = { draft: true, provider: 'codex', continuation: {
        source_session_id: 'original', target_provider: 'codex', token: 'review', retry_due_at: 'time',
    } }
    const messages = { original: 'Original draft', draft: 'Reviewed edits  ' }
    const payload = { request_id: 'request', text: messages.draft, continuation: { token: 'review' } }
    const debouncedSaves = new Map()
    const saveDraftSession = async (id, draft) => {
        events.push(['persist', id, draft])
        if (writeFails) throw new Error('storage')
    }
    const deleteDraftSessionFromDb = async id => events.push(['delete', id])
    const methods = new Function('saveDraftSession', 'deleteDraftSessionFromDb', 'serializeDraftSession', 'debouncedSaves',
        `return {${actions}}`)(saveDraftSession, deleteDraftSessionFromDb, serializeDraftSession, debouncedSaves)
    const state = {
        ...methods,
        sessions: { draft, canonical: { id: 'canonical' } },
        localState: { continuationBindings: {}, continuationErrors: {}, pendingDraftBindings: {} },
        clearDraftMessage(id) { delete messages[id] },
        getDraftMessage: id => ({ message: messages[id] }),
        persistComposerDraft: async id => events.push(['save-text', id]),
        _saveDraftToIndexedDB: id => events.push(['update', id]),
        getSession(id) { return this.sessions[id] },
        bindDraftSession: (...ids) => events.push(['bind', ...ids]),
    }
    const dispatch = () => state.dispatchContinuationDraft('draft', payload, frame => {
        events.push(['send', frame])
        return sender()
    })
    return { state, events, draft, messages, dispatch }
}

test('the continuation route accepts only the matching source and target and never carries source settings into the draft', () => {
    const chat = { id: 'original', project_id: 'project', provider: 'claude_code', selected_model: 'source-model' }
    const response = { source_session_id: chat.id, project_id: chat.project_id, source_provider: chat.provider,
        source_line: 8, target_provider: 'codex', text: 'Reviewed excerpts', cwd: '/work/current', token: 'review',
        has_history: true, omitted: true, permission_mode: 'source-permission', attachments: ['source-attachment'] }
    assert.equal(continuationTarget(chat), 'codex')
    assert.equal(continuationTarget({ ...chat, provider: 'codex' }), 'claude_code')
    for (const field of ['draft', 'hidden', 'parent_session_id']) assert.equal(continuationTarget({ ...chat, [field]: true }), null)
    assert.equal(continuationPreview({ ...response, source_session_id: 'different-id' }, chat, 'codex'), null)
    const parsed = continuationPreview(response, chat, 'codex')
    assert.equal(parsed.text, response.text)
    assert.equal(parsed.details.source_line, 8)
    assert.equal('permission_mode' in parsed.details, false)
    assert.equal('attachments' in parsed.details, false)
})

test('quota-stop affordances work without an auto-resume series for both providers', () => {
    assert.equal(isQuotaError(429, undefined), true)
    assert.equal(isQuotaError(null, 'billing_error'), true)
    assert.equal(isQuotaError(null, 'usageLimitExceeded'), true)
    assert.equal(isQuotaError(null, { responseTooManyFailedAttempts: { httpStatusCode: 429 } }), true)
    assert.equal(isQuotaError(null, 'contextWindowExceeded'), false)
    assert.equal(isQuotaError(null, { responseStreamDisconnected: { httpStatusCode: 500 } }), false)
})

test('persist the reviewed text and request before dispatch, and clear only on a matching receipt', async () => {
    const { state, events, draft, messages, dispatch } = fixture()
    assert.equal(await dispatch(), true)
    assert.equal(await dispatch(), false, 'a second click cannot dispatch while a receipt is pending')
    assert.deepEqual(events.map(event => event[0]), ['save-text', 'persist', 'send'])
    assert.equal(events[1][2].continuation.pending_request_id, 'request')
    assert.equal(messages.draft, 'Reviewed edits  ')
    assert.equal(state.deferContinuationBinding('draft', 'canonical'), true)
    assert.equal(state.acknowledgeContinuationSend('draft', 'other-request'), false)
    assert.equal(state.acknowledgeContinuationSend('draft', 'request'), true)
    assert.deepEqual(events.slice(-2), [['delete', 'draft'], ['bind', 'draft', 'canonical']])
    assert.equal(draft.continuation, undefined)
    assert.deepEqual(messages, { original: 'Original draft' })
})

test('failed sends keep reviewed edits and require new admission when stale or uncertain', async () => {
    const { state, events, draft, messages, dispatch } = fixture()
    await dispatch()
    assert.equal(state.failContinuationSend('draft', 'request', 'send_uncertain'), true)
    assert.equal(state.refreshContinuationDraft('draft', { token: 'fresh' }), false)
    assert.equal(draft.continuation.pending_request_id, 'request')
    assert.equal(state.failContinuationSend('draft', 'request', 'continuation_stale'), true)
    assert.equal(state.deferContinuationBinding('draft', 'canonical'), true, 'ignore a binding that arrives after rejection')
    assert.equal(state.localState.continuationBindings.draft, undefined)
    assert.equal(state.refreshContinuationDraft('draft', { token: 'fresh' }), true)
    assert.equal(draft.continuation.token, 'fresh')
    assert.equal(draft.continuation.pending_request_id, undefined)
    assert.equal(messages.draft, 'Reviewed edits  ')
    assert.equal(events.some(([action]) => action === 'delete'), false)
})

test('storage and socket failures never clear reviewed text or leave a pending receipt', async () => {
    for (const options of [{ writeFails: true }, { sender: () => false }]) {
        const { state, events, draft, messages, dispatch } = fixture(options)
        assert.equal(await dispatch(), false)
        assert.equal(events.some(([action]) => action === 'send'), !options.writeFails)
        assert.equal(draft.continuation.pending_request_id, undefined)
        assert.equal(state.localState.continuationErrors.draft, options.writeFails ? 'storage' : 'connection')
        assert.equal(messages.draft, 'Reviewed edits  ')
    }
})
