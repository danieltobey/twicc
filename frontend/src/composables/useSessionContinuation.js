import { computed, shallowReactive, toValue } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { localUiError, localUiMessage } from '../i18n/uiMessages.js'
import { remoteUiError } from '../i18n/remoteMessages.js'
import { getProviderStore } from '../providers'
import { useDataStore } from '../stores/data'
import { apiFetch } from '../utils/api.js'
import { continuationErrorKey, continuationPreview, continuationTarget } from '../utils/continuation.js'
import { sessionRouteLocation } from '../utils/sessionRoute.js'
import { toast } from './useToast'

const preparing = shallowReactive(new Set())

export function isContinuationProviderAvailable(store, provider) {
    return !!store.isProviderAvailable?.(provider) && getProviderStore(provider)?.authenticated !== false
}

export async function prepareSessionContinuation(source, target) {
    const url = `/api/projects/${encodeURIComponent(source.project_id)}/sessions/${encodeURIComponent(source.id)}/continuation/`
    const response = await apiFetch(url, { cache: 'no-store' })
    const body = await response.json().catch(() => null)
    if (!response.ok) {
        if (typeof body?.code === 'string' && body.code.startsWith('continuation_')) throw localUiError(continuationErrorKey(body.code))
        throw remoteUiError(body, localUiMessage('session.continuation.prepareError'))
    }
    const preview = continuationPreview(body, source, target)
    if (!preview) throw localUiError('session.continuation.prepareError')
    return preview
}

export function useSessionContinuation(getSource) {
    const store = useDataStore()
    const route = useRoute()
    const router = useRouter()
    const source = computed(() => toValue(getSource))
    const target = computed(() => {
        const other = continuationTarget(source.value)
        return other && isContinuationProviderAvailable(store, other) ? other : null
    })
    const loading = computed(() => preparing.has(source.value?.id))

    async function open() {
        const selected = target.value
        if (!selected || loading.value) return
        const snapshot = {
            id: source.value.id, project_id: source.value.project_id, provider: source.value.provider,
        }
        const from = route.fullPath
        preparing.add(snapshot.id)
        try {
            const { details, text } = await prepareSessionContinuation(snapshot, selected)
            if (target.value !== selected || source.value?.id !== snapshot.id || route.fullPath !== from) return
            const id = await store.createContinuationDraft(details, text)
            if (route.fullPath === from) {
                await router.push(sessionRouteLocation({ id, project_id: details.project_id }, route))
            }
        } catch (error) {
            if (route.fullPath === from) toast.error(error?.uiMessage || localUiMessage('session.continuation.prepareError'))
        } finally {
            preparing.delete(snapshot.id)
        }
    }

    return { target, loading, open }
}
