import test from 'node:test'
import assert from 'node:assert/strict'
import * as Vue from 'vue'
import { compileComponent, descendants, makeRenderer } from '../../../../tests/helpers/scrollerComponentHarness.js'
import * as chatLiveActivity from '../../../utils/chatLiveActivity.js'

const ChatLiveActivity = compileComponent(new URL('./ChatLiveActivity.vue', import.meta.url), {
    vue: { ...Vue, Teleport: 'teleport-body' },
    '../../../stores/data': { useDataStore: () => ({ sessions: {} }) },
    '../../../providers': { getProviderHelpers: () => null },
    '../../../utils/chatLiveActivity.js': chatLiveActivity,
})

test('the indicator and open popover share the three localized, live counts', async t => {
    const { renderer, root } = makeRenderer()
    const activity = Vue.reactive({
        mainAgentCount: 1,
        subagentCount: 0,
        toolCount: 0,
        sources: [],
        detailsMissing: false,
    })
    const app = renderer.createApp({ render: () => Vue.h(ChatLiveActivity, { readActivity: () => activity }) })
    app.mount(root)
    t.after(() => app.unmount())

    const [trigger] = descendants(root, node => node.type === 'button')
    const [popover] = descendants(root, node => node.type === 'wa-popover')
    const summary = () => descendants(root, node => node.props.class === 'activity-counts')[0]
    assert.equal(trigger.text, '1 agent · 0 subagents · 0 tools')
    assert.equal(summary(), undefined)

    popover.props.onWaShow({ target: popover, currentTarget: popover })
    await Vue.nextTick()
    assert.equal(summary().text, trigger.text)

    Object.assign(activity, { mainAgentCount: 0, subagentCount: 3, toolCount: 1, detailsMissing: true })
    await Vue.nextTick()
    assert.equal(trigger.text, '0 agents · 3 subagents · 1 tool')
    assert.equal(summary().text, trigger.text)
})
