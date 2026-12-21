import { computed } from 'vue'
import { PROCESS_STATE } from '../constants.js'
import { backgroundShellCount } from './backgroundWork.js'

const indexes = new WeakMap()
const EMPTY = Object.freeze([])

// One index per store. Only ancestry and membership invalidate it. In
// particular, a tool output delta in one branch cannot wake another branch.
export function getChatActivityChildren(store, sessionId) {
    if (!indexes.has(store)) {
        indexes.set(store, computed(previous => {
            const next = new Map()
            for (const [id, process] of Object.entries(store.processStates)) {
                if (process.synthetic || store.sessions[id]?.hidden) continue
                const parent = process.spawn_ancestors?.[0]
                if (!parent) continue
                if (!next.has(parent)) next.set(parent, [])
                next.get(parent).push(id)
            }
            for (const [id, children] of next) {
                const old = previous?.get(id)
                if (old?.length === children.length && old.every((child, i) => child === children[i])) {
                    next.set(id, old)
                }
            }
            return next
        }))
    }
    return indexes.get(store).value.get(sessionId) ?? EMPTY
}

export function collectChatActivity(processStates, sessionId, children, hiddenActivity) {
    const sources = []
    // Each hidden direct child supplies only its own agent and tools.
    let subagentCount = hiddenActivity?.agent_count ?? 0
    let toolCount = hiddenActivity?.tool_count ?? 0
    let detailsMissing = subagentCount > 0 || toolCount > 0
    let mainAgentCount = 0

    for (const id of [sessionId, ...children]) {
        const process = processStates[id]
        if (!process || process.synthetic) continue
        const activity = process.activity
        const mainProcess = id === sessionId
        const inTurn = process.state === PROCESS_STATE.ASSISTANT_TURN
        const rootWorking = inTurn && !process.pending_requests?.length
        const rootAgent = rootWorking ? activity?.agent ?? (activity === undefined ? { id } : null) : null
        if (mainProcess) mainAgentCount = Number(!!rootAgent)
        const agents = mainProcess ? activity?.agents ?? EMPTY : EMPTY
        const toolActivity = mainProcess ? activity : activity?.own_tools ?? activity
        const tools = toolActivity?.tools ?? EMPTY
        const knownSubagents = mainProcess ? agents.length : Number(!!rootAgent)
        const subagentTotal = mainProcess
            ? Math.max(knownSubagents, (activity?.agent_count ?? 0) - Number(!!activity?.agent))
            : knownSubagents
        const legacyShellCount = activity === undefined && mainProcess ? backgroundShellCount(process) : 0
        const toolTotal = Math.max(tools.length, toolActivity?.tool_count ?? legacyShellCount)
        const completed = inTurn ? toolActivity?.completed_tool : null
        if (rootAgent || agents.length || tools.length || completed) {
            sources.push({ id, process, rootAgent, agents, tools, completed })
        }
        subagentCount += subagentTotal
        toolCount += toolTotal
        detailsMissing ||= subagentTotal > knownSubagents || toolTotal > tools.length
    }
    const main = processStates[sessionId]
    const thinkingSubagents = !mainAgentCount && main?.state !== PROCESS_STATE.STARTING && !main?.pending_requests?.length
        ? subagentCount : 0
    return { sources, mainAgentCount, subagentCount, toolCount, detailsMissing, thinkingSubagents }
}

// Preview rows are built only while the popover is open.
export function chatActivityRows(sources, sessions) {
    const agents = []
    const tools = []
    let completed = null
    let latest = -Infinity
    for (const source of sources) {
        const { id, process, rootAgent } = source
        if (rootAgent) {
            const session = sessions[id]
            agents.push({
                ...rootAgent,
                key: JSON.stringify([id, 'root']),
                name: rootAgent.name || session?.annotations?.job || session?.annotations?.role
                    || process.session_title || session?.title,
                provider: process.provider,
            })
        }
        for (const agent of source.agents) {
            agents.push({ ...agent, key: JSON.stringify([id, agent.id]), provider: process.provider })
        }
        for (const tool of source.tools) {
            tools.push({ ...tool, key: JSON.stringify([id, tool.id]) })
        }
        if (source.completed) {
            const time = Date.parse(source.completed.completed_at)
            if (!completed || time > latest) {
                latest = Number.isNaN(time) ? -Infinity : time
                completed = source.completed
            }
        }
    }
    return { agents, tools, completed }
}

export function activityPreview(value) {
    if (typeof value !== 'string') return ''
    const lengthLimit = 320
    const lines = value.slice(0, lengthLimit).split(/\r?\n/, 4)
    const startsWith = lines.slice(0, 3).join('\n').trimEnd()
    return lines.length > 3 || value.length > lengthLimit ? `${startsWith}…` : startsWith
}
