import { defineStore } from 'pinia'
import { apiFetch } from '../utils/api'

const endpoint = '/api/provider-updates/'
const busyRowStatuses = ['checking', 'staging', 'ready']
const busyRuntimeStates = ['waiting', 'manual_restart', 'restarting', 'activating']

export const useProviderUpdatesStore = defineStore('providerUpdates', {
    state: () => ({
        providers: null,
        runtimeState: null,
        runtimeError: null,
        snapshotRevision: 0,
        refreshRevision: 0,
        loading: false,
        loadFailed: false,
        requests: {},
        requestErrors: {},
    }),

    getters: {
        serverBusy: (state) => busyRuntimeStates.includes(state.runtimeState)
            || Object.values(state.providers ?? {}).some(row => busyRowStatuses.includes(row.status)),
        busy() {
            return Object.keys(this.requests).length > 0 || this.serverBusy
        },
    },

    actions: {
        reconcileBusyErrors() {
            for (const [provider, error] of Object.entries(this.requestErrors)) {
                const status = this.providers?.[provider]?.status
                // This provider's observed progress or failure can speak for itself.
                if (error === 'busy' && (!this.serverBusy || busyRowStatuses.includes(status) || status === 'failed')) {
                    delete this.requestErrors[provider]
                }
            }
        },

        applySnapshot(snapshot) {
            if (!snapshot?.providers || typeof snapshot.providers !== 'object' || Array.isArray(snapshot.providers)) return false
            this.providers = snapshot.providers
            this.runtimeState = snapshot.runtime?.state ?? null
            this.runtimeError = snapshot.runtime?.error ?? null
            this.reconcileBusyErrors()
            this.snapshotRevision += 1
            this.loadFailed = false
            return true
        },

        async refresh({ afterReconnect = false } = {}) {
            if (this.loading && !afterReconnect) return
            const refreshRevision = ++this.refreshRevision
            const revision = this.snapshotRevision
            this.loading = true
            this.loadFailed = false
            try {
                const response = await apiFetch(endpoint, { cache: 'no-store' })
                if (!response.ok) throw new Error('Provider update status unavailable')
                const snapshot = await response.json()
                if (refreshRevision === this.refreshRevision && revision === this.snapshotRevision && !this.applySnapshot(snapshot)) {
                    this.loadFailed = true
                }
            } catch {
                if (refreshRevision === this.refreshRevision && revision === this.snapshotRevision) this.loadFailed = true
            } finally {
                if (refreshRevision === this.refreshRevision) this.loading = false
            }
        },

        async request(provider, action) {
            const row = this.providers?.[provider]
            if (!row || this.busy || this.loading || this.loadFailed) return
            if (action !== 'check' && (action !== 'update' || row.status !== 'available')) return
            const revision = this.snapshotRevision
            this.requests[provider] = action
            delete this.requestErrors[provider]
            try {
                const response = await apiFetch(`${endpoint}${encodeURIComponent(provider)}/${action}/`, { method: 'POST' })
                const body = await response.json().catch(() => null)
                if (!response.ok) {
                    this.requestErrors[provider] = body?.code || body?.error || (response.status === 409 ? 'busy' : 'request_failed')
                }
                if (revision === this.snapshotRevision) {
                    if (!response.ok || !this.applySnapshot(body)) await this.refresh()
                } else if (response.status === 409) {
                    this.reconcileBusyErrors()
                    await this.refresh()
                }
            } catch {
                if (revision === this.snapshotRevision) await this.refresh()
                // The response can be lost when an accepted update restarts TwiCC.
                const current = this.providers?.[provider]
                if (current && current.status === row.status && current.current_version === row.current_version
                    && current.latest_version === row.latest_version) {
                    this.requestErrors[provider] = 'request_failed'
                }
            } finally {
                delete this.requests[provider]
            }
        },
    },
})
