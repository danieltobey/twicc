import { PROVIDER } from '../constants.js'

export function continuationTarget(source) {
    if (!source?.id || !source.project_id || source.draft || source.hidden
        || source.type === 'subagent' || source.parent_session_id) return null
    if (source.provider === PROVIDER.CLAUDE_CODE) return PROVIDER.CODEX
    if (source.provider === PROVIDER.CODEX) return PROVIDER.CLAUDE_CODE
    return null
}

export function isQuotaResume(series) {
    return series?.reason === 'quota' || series?.category === 'limit'
}

// Claude API errors and the persisted Codex native error variants.
const QUOTA_TYPES = new Set([
    'rate_limit', 'rate_limit_error', 'billing_error', 'usage_limit_exceeded',
    'usageLimitExceeded', 'rateLimitExceeded', 'sessionBudgetExceeded', 'apiKeySpendLimitExceeded',
    'projectSpendLimitExceeded', 'organizationSpendLimitExceeded',
])

export function isQuotaError(status, type) {
    if (Number(status) === 429 || QUOTA_TYPES.has(type)) return true
    if (!type || typeof type !== 'object') return false
    const variants = Object.values(type)
    return variants.length === 1 && variants[0]?.httpStatusCode === 429
}

export function continuationPreview(response, source, target) {
    if (response?.source_session_id !== source.id || response.project_id !== source.project_id
        || response.source_provider !== source.provider || response.target_provider !== target
        || typeof response.cwd !== 'string' || !response.cwd || typeof response.text !== 'string'
        || typeof response.token !== 'string' || !response.token || !Number.isSafeInteger(response.source_line)
        || response.source_line < 0) return null
    const { text, ...preview } = response
    return { text, details: {
        source_session_id: preview.source_session_id,
        project_id: preview.project_id,
        source_provider: preview.source_provider,
        target_provider: preview.target_provider,
        cwd: preview.cwd,
        source_line: preview.source_line,
        omitted: preview.omitted === true,
        has_history: preview.has_history === true,
        retry_due_at: preview.retry_due_at || null,
        projectless_folder: preview.projectless_folder || null,
        token: preview.token,
    } }
}

const ERROR_KEYS = {
    continuation_unavailable: 'backend.continuation.unavailable',
    continuation_stale: 'backend.continuation.stale',
    continuation_busy: 'backend.continuation.busy',
    continuation_retry_confirmation: 'backend.continuation.retry_confirmation',
    continuation_directory: 'backend.continuation.directory',
    continuation_invalid: 'backend.continuation.invalid',
    provider_disabled: 'backend.continuation.unavailable',
    send_uncertain: 'session.continuation.uncertain',
}

export function continuationErrorKey(code) {
    return ERROR_KEYS[code] || 'session.continuation.sendError'
}

export function continuationSendFields(details, { text, attachments, confirmed }) {
    if (!details || !text.trim() || attachments || details.pending_request_id
        || (details.retry_due_at && !confirmed)) return null
    return {
        source_session_id: details.source_session_id,
        token: details.token,
        pause_retry: !!details.retry_due_at && confirmed === true,
    }
}
