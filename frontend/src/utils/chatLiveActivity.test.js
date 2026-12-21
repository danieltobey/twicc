import test from 'node:test'
import assert from 'node:assert/strict'
import { computed, reactive } from 'vue'
import { activityPreview, chatActivityRows, collectChatActivity, getChatActivityChildren } from './chatLiveActivity.js'

const active = (id, fields = {}) => ({
    state: 'assistant_turn',
    activity: { agent: { id }, agents: [], tools: [], agent_count: 1, tool_count: 0 },
    ...fields,
})

test('combines only the root and unloaded direct children across projects', () => {
    const store = reactive({
        processStates: {
            root: active('root', { provider: 'codex' }),
            child: active('child', { spawn_ancestors: ['root'], session_title: 'Worker' }),
            grandchild: active('grandchild', { spawn_ancestors: ['child', 'root'], provider: 'claude_code' }),
            hidden: active('hidden', { spawn_ancestors: ['root'] }),
            synthetic: active('synthetic', { synthetic: true, spawn_ancestors: ['root'] }),
            unrelated: active('unrelated'),
        },
        sessions: { hidden: { hidden: true } },
    })
    const scopedIds = computed(() => getChatActivityChildren(store, 'root'))
    const activity = computed(() => collectChatActivity(store.processStates, 'root', scopedIds.value))
    assert.deepEqual(scopedIds.value, ['child'])
    const before = activity.value
    assert.equal(before.mainAgentCount, 1)
    assert.equal(before.subagentCount, 1)
    assert.equal(chatActivityRows(before.sources, store.sessions).agents[1].name, 'Worker')

    store.processStates.unrelated.activity = { agent_count: 2 }
    store.processStates.branch = active('branch', { spawn_ancestors: ['unrelated'] })
    store.processStates.grandchild.activity = { agent_count: 2 }
    assert.strictEqual(activity.value, before)
    assert.deepEqual(getChatActivityChildren(store, 'child'), ['grandchild'])
    delete store.processStates.child
    assert.deepEqual(scopedIds.value, [])
    assert.equal(activity.value.mainAgentCount, 1)
    assert.equal(activity.value.subagentCount, 0)
})

test('preserves count-only work, excludes blocked and idle agents, and keeps the latest current-turn result', () => {
    const tool = { id: 'shell', name: 'shell', input: 'do work', response: 'partial' }
    const processStates = {
        root: active('root', {
            pending_requests: [{}],
            activity: {
                agent: { id: 'root' }, agent_count: 3, agents: [{ id: 'native' }],
                tools: [], tool_count: 0, completed_tool: { id: 'old', completed_at: '2026-12-16T22:00:01Z' },
            },
        }),
        child: active('child', {
            activity: {
                agent: { id: 'child' }, agent_count: 1, tools: [tool], tool_count: 3,
                completed_tool: { id: 'new', completed_at: '2026-12-16T22:00:01.100Z', response: 'finished' },
            },
        }),
        idle: {
            state: 'user_turn',
            activity: {
                agent: { id: 'idle' }, agent_count: 1, tools: [tool], tool_count: 1,
                completed_tool: { id: 'old-turn', completed_at: '2026-12-16T22:02:00Z' },
            },
        },
    }
    const { sources, mainAgentCount, subagentCount, toolCount, detailsMissing } = collectChatActivity(processStates, 'root', ['child', 'idle'])
    assert.equal(mainAgentCount, 0)
    assert.equal(subagentCount, 3)
    assert.equal(toolCount, 4)
    assert.equal(detailsMissing, true)
    const rows = chatActivityRows(sources, {})
    assert.deepEqual(rows.agents.map(agent => agent.id), ['native', 'child'])
    assert.equal(rows.tools.length, 2)
    assert.notEqual(rows.tools[0].key, rows.tools[1].key, 'tool IDs are scoped to the emitting session')
    assert.equal(rows.tools[0].response, 'partial')
    assert.equal(rows.completed.id, 'new')
    assert.equal(rows.completed.response, 'finished')
})

test('preserves literal opening lines and truncates provider text before rendering', () => {
    assert.equal(activityPreview('<b>start</b>\r\nsecond\nthird\nfourth'), '<b>start</b>\nsecond\nthird…')
    assert.equal(activityPreview('a'.repeat(500)), 'a'.repeat(320) + '…')
    assert.equal(activityPreview(null), '')
})

test('uses only the selected parent’s hidden totals, including with no live root', () => {
    const processStates = { child: active('child', { spawn_ancestors: ['root'] }) }
    const hidden = { root: { agent_count: 2, tool_count: 4 }, child: { agent_count: 1, tool_count: 3 } }
    const root = collectChatActivity(processStates, 'root', ['child'], hidden.root)
    assert.equal(root.mainAgentCount, 0)
    assert.equal(root.subagentCount, 3)
    assert.equal(root.toolCount, 4)
    assert.equal(root.detailsMissing, true)
    assert.deepEqual(chatActivityRows(root.sources, {}).agents.map(agent => agent.id), ['child'])
    const child = collectChatActivity(processStates, 'child', [], hidden.child)
    assert.equal(child.mainAgentCount, 1)
    assert.equal(child.subagentCount, 1)
    assert.equal(child.toolCount, 3)
})

test('a spawned chat contributes its main agent and own tools, without promoting its native children', () => {
    const child = active('child', {
        activity: {
            agent: null, agents: [{ id: 'grandchild' }], agent_count: 2,
            tools: [{ id: 'own' }, { id: 'nested' }], tool_count: 3,
            completed_tool: { id: 'nested-completed', completed_at: '2026-12-16T22:00:02Z' },
            own_tools: {
                tools: [{ id: 'own' }], tool_count: 1,
                completed_tool: { id: 'own-completed', completed_at: '2026-12-16T22:00:01Z' },
            },
        },
    })
    const processes = { child }
    const parentScope = collectChatActivity(processes, 'root', ['child'])
    assert.equal(parentScope.mainAgentCount, 0)
    assert.equal(parentScope.subagentCount, 0)
    assert.equal(parentScope.toolCount, 1)
    assert.equal(parentScope.detailsMissing, false)
    assert.equal(parentScope.thinkingSubagents, 0)
    const parentRows = chatActivityRows(parentScope.sources, {})
    assert.deepEqual(parentRows.tools.map(tool => tool.id), ['own'])
    assert.equal(parentRows.completed.id, 'own-completed')

    const childScope = collectChatActivity(processes, 'child', [])
    assert.equal(childScope.thinkingSubagents, 2)
    assert.equal(childScope.toolCount, 3)
    assert.equal(chatActivityRows(childScope.sources, {}).completed.id, 'nested-completed')
})

test('an explicit activity clear is authoritative even before process state updates', () => {
    const processStates = { root: active('root', { activity: null, background_work_in_progress: { shells: 1 } }) }
    const result = collectChatActivity(processStates, 'root', [])
    assert.equal(result.mainAgentCount, 0)
    assert.equal(result.subagentCount, 0)
    assert.equal(result.toolCount, 0)
})

test('subagent wording follows live child activity only while the main agent is available', () => {
    const processes = { child: active('child', { spawn_ancestors: ['root'] }) }
    const current = () => collectChatActivity(processes, 'root', ['child'])
    assert.equal(current().thinkingSubagents, 1, 'a TwiCC descendant can work without a live main process')

    processes.root = active('root', {
        activity: { agent: null, agents: [{ id: 'native' }], agent_count: 1 },
    })
    assert.equal(current().thinkingSubagents, 2, 'a provider can be idle within a logical assistant turn')
    processes.root.state = 'user_turn'
    assert.equal(current().thinkingSubagents, 2)
    processes.root.pending_requests = [{ request_type: 'tool_approval' }]
    assert.equal(current().thinkingSubagents, 0)

    processes.root = active('root', { state: 'starting', activity: null })
    assert.equal(current().thinkingSubagents, 0)
    processes.root = active('root')
    assert.equal(current().thinkingSubagents, 0, 'the active main agent resumes the original status')

    delete processes.child
    processes.root = { state: 'user_turn', activity: { tool_count: 1 } }
    const { thinkingSubagents, toolCount } = current()
    assert.equal(thinkingSubagents, 0)
    assert.equal(toolCount, 1)
})

test('counts an active main agent separately from native, spawned and hidden subagents', () => {
    const processes = {
        root: active('root', {
            activity: { agent: { id: 'root' }, agents: [{ id: 'native' }], agent_count: 2, tool_count: 3 },
        }),
        child: active('child'),
    }
    const hidden = { agent_count: 1, tool_count: 1 }
    const current = () => {
        const { mainAgentCount, subagentCount, toolCount } = collectChatActivity(processes, 'root', ['child'], hidden)
        return [mainAgentCount, subagentCount, toolCount]
    }
    assert.deepEqual(current(), [1, 3, 4])
    processes.root.activity = { ...processes.root.activity, agent: null, agent_count: 1 }
    assert.deepEqual(current(), [0, 3, 4])
})
