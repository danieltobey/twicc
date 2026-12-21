// frontend/src/utils/visualItems.js

import { DISPLAY_LEVEL, DISPLAY_MODE, SYNTHETIC_ITEM } from '../constants.js'
import { getParsedContent, setParsedContent } from './parsedContent.js'
import { dayKeyOfTimestamp, formatDayKey, formatDaySeparatorLabel, refreshDayKeysTimeZone } from './date.js'
import { isTextNavigationToolRow } from './chatBlocks.js'
import { isUserMessageBoundary, modelOutputRows, modelOutputToolCount } from './modelOutput.js'
import { asyncMessagePayload, readCodexAsyncMessage } from '../providers/codex/asyncMessages.js'

// Conversation mode retains model output and hides tool rows until details open.
function isVisibleInConversation(item, keptAssistantLineNums, output) {
    if (output?.commentary || output?.thinking || output?.liveFinal) return true
    if (item.line_num >= 0) return item.kind === 'assistant_message' && keptAssistantLineNums.has(item.line_num)
    return item.syntheticKind !== SYNTHETIC_ITEM.STREAMING_BLOCK.kind
}

// Join agent exchanges and tool calls in the compact views. Visible assistant
// text ends a run. Tool-only runs keep their usual provider group behavior.
function groupAgentExchanges(items, outputRows, asyncRows, expanded, detailedBlocks, eventBoundaries, includeOtherDetails) {
    const byLine = new Map()
    const cuts = new Set(eventBoundaries.map(boundary => boundary.beforeLine))
    let start = 0
    let head = null
    let tail = null
    let agentMessageCount = 0
    let toolCount = 0
    let detailed = false

    function endRun(end) {
        if (agentMessageCount) {
            const group = { head, tail, agentMessageCount, toolCount, expanded: expanded.has(head) }
            for (let i = start; i < end; i++) {
                const item = items[i]
                const output = outputRows.get(item.line_num)
                if (!item.async_message_id && item.display_level !== DISPLAY_LEVEL.DEBUG_ONLY && (includeOtherDetails
                    || output?.agentMessage || output?.thinking || modelOutputToolCount(item))) {
                    byLine.set(item.line_num, group)
                }
            }
        }
        head = tail = null
        agentMessageCount = toolCount = 0
        start = end + 1
    }

    for (let i = 0; i < items.length; i++) {
        const item = items[i]
        const line = item.line_num
        if (cuts.has(line)) {
            endRun(i)
            start = i
        }
        if (item.async_message_id) {
            if (asyncRows.has(line)) endRun(i)
            continue
        }
        if (item.display_level === DISPLAY_LEVEL.DEBUG_ONLY) continue
        if (isUserMessageBoundary(item)) detailed = detailedBlocks.has(line)
        const output = outputRows.get(line)
        const tools = modelOutputToolCount(item)
        if (detailed || output?.commentary || output?.final || (!output?.agentMessage && !output?.thinkingOnly && !tools
            && item.display_level !== DISPLAY_LEVEL.COLLAPSIBLE)) {
            endRun(i)
            continue
        }
        if (output?.thinkingOnly) continue
        if (!includeOtherDetails && !tools && !output?.agentMessage) continue
        head ??= line
        if (line >= 0) tail = line
        if (output?.agentMessage && !tools) agentMessageCount++
        toolCount += tools
    }
    endRun(items.length)
    return byLine
}

/**
 * Compute visual items list from session items based on display mode and expanded groups.
 *
 * In simplified mode, ALWAYS items (display_level 1) may participate in groups:
 * - group_head != null: item has a connected prefix (part of a group ending at this item)
 * - group_tail != null: item has a connected suffix (starts a group continuing after)
 *
 * COLLAPSIBLE items (display_level 2) can have:
 * - group_head == line_num: this item starts a group (pure COLLAPSIBLE sequence or ending on ALWAYS prefix)
 * - group_head pointing to an ALWAYS: this item is part of a group started by an ALWAYS suffix
 *
 * @param {Array} items - Array of session items with metadata
 * @param {string} mode - Display mode: 'conversation' | 'simplified' | 'normal' | 'debug'
 * @param {Array} expandedGroups - Array of expanded group_head line numbers
 * @param {boolean} [isAssistantTurn=false] - Whether we're currently in an assistant turn.
 *   Unclassified model text in the active turn is displayed as commentary until settled.
 * @param {Set} [detailedBlocks=new Set()] - Set of user_message line_nums whose following
 *   non-user block should be rendered in detailed (normal) mode instead of conversation mode.
 *   Only used when mode is 'conversation'. Each entry is the line_num of the last
 *   user_message before a non-user block; all non-user items following that user_message
 *   (up to the next user_message) will be shown using normal-mode filtering (levels 1+2,
 *   hide level 3).
 * @returns {Array} Array of visual items with properties:
 *   - lineNum: the item's line number
 *   - content: the item's raw content (for reactivity in virtual scroller)
 *   - kind: the item's kind
 *   - groupHead: the item's group_head
 *   - groupTail: the item's group_tail
 *   - externallyGrouped: true when the whole item is owned by a session-level
 *     collapsible group (its content must not add another nested group toggle)
 *   - isGroupHead?: true if this COLLAPSIBLE starts a group (shows toggle before it)
 *   - isExpanded?: true if the group is expanded
 *   - prefixGroupHead?: group_head for prefix (ALWAYS items)
 *   - prefixExpanded?: true if prefix group is expanded (ALWAYS items)
 *   - suffixGroupHead?: this item's line_num when it starts a group via suffix (ALWAYS items)
 *   - suffixExpanded?: true if suffix group is expanded (ALWAYS items)
 *   - detailToggleFor?: user_message line_num identifying the block this item's toggle controls
 *     (conversation mode only). Always set on the first non-user-message visual item after
 *     the last user_message of a user block.
 */
export function computeVisualItems(items, mode, expandedGroups = [], isAssistantTurn = false, detailedBlocks = new Set(), eventBoundaries = [], asyncMessages = []) {
    if (!items || items.length === 0) return []

    const result = []
    const { rows: outputRows, asyncRows: asyncPairs } = modelOutputRows(items, isAssistantTurn)
    const asyncRows = new Map()
    if (asyncPairs.size) {
        const durableById = new Map(asyncMessages.map(message => [message.id, message]))
        for (const [id, { call, delivery }] of asyncPairs) {
            // Keep the first occurrence's place while preferring completed delivery text.
            const anchor = call && (!delivery || call.line_num < delivery.line_num) ? call : delivery
            if (!anchor) continue
            const row = {
                lineNum: anchor.line_num, kind: 'assistant_message', timestamp: anchor.timestamp ?? null,
                content: null, contentLineNum: null, groupHead: null, groupTail: null,
                externallyGrouped: false, asyncMessageId: id,
            }
            if (delivery && readCodexAsyncMessage(delivery)) {
                row.contentLineNum = delivery.line_num
                setParsedContent(row, getParsedContent(delivery))
            } else {
                const durable = durableById.get(id)
                const message = durable?.source === 'delivery' ? durable : (call && readCodexAsyncMessage(call)) || durable
                if (message) setParsedContent(row, asyncMessagePayload(anchor, message.text))
            }
            asyncRows.set(anchor.line_num, row)
        }
    }

    // Helper to build visual items.
    // Forwards the parsed content cache from the source item so that
    // getParsedContent() on the visual item hits cache immediately.
    // Extras override or extend the base properties (isGroupHead, isExpanded, etc.).
    const makeVisualItem = (item, extras) => {
        const output = outputRows.get(item.line_num)
        const vi = {
            ...(output?.commentary ? { commentary: true } : {}),
            ...(output?.agentMessage ? { agentMessage: true } : {}),
            lineNum: item.line_num,
            content: item.content,
            kind: item.kind,
            groupHead: item.group_head ?? null,
            groupTail: item.group_tail ?? null,
            externallyGrouped: item.display_level === DISPLAY_LEVEL.COLLAPSIBLE,
            timestamp: item.timestamp ?? null,
            ...(item.segmentRange ? { segmentRange: item.segmentRange } : {}),
            ...(item.prefixSegmentRange ? { prefixSegmentRange: item.prefixSegmentRange } : {}),
            ...(item.suffixSegmentRange ? { suffixSegmentRange: item.suffixSegmentRange } : {}),
            ...(item.eventInternalControls ? { eventInternalControls: item.eventInternalControls } : {}),
            ...extras
        }
        const parsed = getParsedContent(item)
        if (parsed !== null) setParsedContent(vi, parsed)
        return vi
    }

    const expandedSet = new Set(expandedGroups) // Convert to Set for O(1) lookup
    const agentGroups = mode === DISPLAY_MODE.SIMPLIFIED || mode === DISPLAY_MODE.CONVERSATION
        ? groupAgentExchanges(items, outputRows, asyncRows, expandedSet, mode === DISPLAY_MODE.CONVERSATION ? detailedBlocks : new Set(),
            eventBoundaries, mode === DISPLAY_MODE.SIMPLIFIED)
        : null

    // undefined means an ordinary row. null means a hidden group member.
    function groupedVisualItem(item) {
        const group = agentGroups?.get(item.line_num)
        if (!group) return undefined
        const isHead = group.head === item.line_num
        const output = outputRows.get(item.line_num)
        const showThinkingOnly = !group.expanded && output?.thinking && !output.thinkingOnly
        if (isHead || group.expanded || output?.thinking) return makeVisualItem(item, {
            externallyGrouped: true,
            ...(group.expanded ? { insideThinkingGroup: true } : {}),
            groupHead: group.head,
            groupTail: group.tail,
            ...(item.segmentRange ? { segmentRange: null } : {}),
            ...(showThinkingOnly ? { thinkingOnly: true } : {}),
            ...(isHead ? {
                isGroupHead: true, isExpanded: group.expanded, hasToolGroup: group.toolCount > 0,
                groupSize: group.toolCount, agentMessageCount: group.agentMessageCount,
            } : {}),
        })
        return null
    }

    // Count items per group (keyed by group_head)
    const groupSizes = new Map()
    const toolGroups = new Set()
    const toolCounts = new Map()
    // A mixed commentary row gives the tool blocks within that row their own
    // controls. Re-anchor any external suffix at its first separate tool row.
    const commentarySuffixHeads = new Map()
    if (mode === DISPLAY_MODE.SIMPLIFIED) {
        for (const item of items) {
            if (!item.async_message_id && item.group_head != null && item.display_level === DISPLAY_LEVEL.COLLAPSIBLE
                && !agentGroups?.has(item.line_num)) {
                if (outputRows.get(item.group_head)?.commentary && !commentarySuffixHeads.has(item.group_head)) {
                    commentarySuffixHeads.set(item.group_head, item.line_num)
                }
                const head = commentarySuffixHeads.get(item.group_head) ?? item.group_head
                groupSizes.set(head, (groupSizes.get(head) || 0) + 1)
                const count = modelOutputToolCount(item)
                if (count) toolCounts.set(head, (toolCounts.get(head) || 0) + count)
                if (count || isTextNavigationToolRow(item)) toolGroups.add(head)
            }
        }
    }

    // Conversation mode: show only user_messages + last assistant_message before each user_message
    // + trailing assistant_message (unless we're in assistant_turn, since the optimistic
    // user_message already captures the last pre-turn assistant_message naturally).
    //
    // Items naturally alternate between "user blocks" (consecutive user_messages) and
    // "non-user blocks" (all other items until the next user_message).
    // Each non-user block is identified by the line_num of the last user_message that precedes it.
    // The detail toggle is always on the first visible non-user item of that block.
    //
    // When a block's user_message line_num is in detailedBlocks, all its non-user items
    // are shown with normal-mode filtering (levels 1+2, hide level 3).
    if (mode === DISPLAY_MODE.CONVERSATION) {
        // Phase 1: identify which assistant_messages to keep (one per non-user block).
        // Each non-user block keeps only the last assistant_message before the next user_message.
        // Both real and synthetic items participate: synthetic user_messages (optimistic)
        // close blocks, but only real assistant_messages (line_num >= 0) are tracked.
        const keptAssistantLineNums = new Set()
        let lastAssistantLineNum = null

        for (const item of items) {
            if (item.async_message_id) continue
            const output = outputRows.get(item.line_num)
            if (item.kind === 'assistant_message' && item.line_num >= 0 && !output?.commentary && !output?.thinkingOnly
                && (output || item.display_level !== DISPLAY_LEVEL.COLLAPSIBLE)) {
                lastAssistantLineNum = item.line_num
            } else if (isUserMessageBoundary(item)) {
                if (lastAssistantLineNum !== null) {
                    keptAssistantLineNums.add(lastAssistantLineNum)
                    lastAssistantLineNum = null
                }
            }
        }

        // Trailing assistant_message: show last one only if not in assistant_turn
        if (lastAssistantLineNum !== null && !isAssistantTurn) {
            keptAssistantLineNums.add(lastAssistantLineNum)
        }

        // Phase 2: identify non-user blocks and their user_message identifiers.
        // Maps each non-user item's line_num → the user_message line_num that identifies its block.
        // Also counts visible (level 1+2) non-user items per block to decide whether
        // the detail toggle is useful (only shown when there are 2+ visible items).
        const itemBlockId = new Map() // item line_num → user_message line_num
        const blockVisibleCount = new Map() // user_message line_num → count of visible non-user items
        let lastUserLineNum = null

        for (const item of items) {
            if (isUserMessageBoundary(item)) {
                lastUserLineNum = item.line_num
            } else if (lastUserLineNum !== null && (!item.async_message_id || asyncRows.has(item.line_num))) {
                // Non-user item after a user_message: belongs to this block
                itemBlockId.set(item.line_num, lastUserLineNum)
                if (item.display_level == null || item.display_level !== DISPLAY_LEVEL.DEBUG_ONLY) {
                    blockVisibleCount.set(lastUserLineNum, (blockVisibleCount.get(lastUserLineNum) || 0) + 1)
                }
            }
        }

        // Phase 3: build result.
        // Track whether we've placed the detail toggle for each block.
        const togglePlaced = new Set()
        function pushDetailsRow(row, blockId) {
            if (blockId != null && !togglePlaced.has(blockId) && (blockVisibleCount.get(blockId) || 0) > 1) {
                row.detailToggleFor = blockId
                togglePlaced.add(blockId)
            }
            result.push(row)
        }

        for (const item of items) {
            const blockId = itemBlockId.get(item.line_num)
            if (item.async_message_id) {
                const row = asyncRows.get(item.line_num)
                if (row) pushDetailsRow(row, blockId)
                continue
            }
            const output = outputRows.get(item.line_num)
            const isDetailed = blockId != null && detailedBlocks.has(blockId)
            const grouped = groupedVisualItem(item)

            if (grouped !== undefined) {
                if (grouped) pushDetailsRow(grouped, blockId)
            } else if (isUserMessageBoundary(item)) {
                // User messages always pass through
                result.push(makeVisualItem(item, { groupHead: null, groupTail: null }))
            } else if (blockId == null) {
                // A loaded page can start partway through a response.
                if (output?.commentary || output?.thinking || output?.liveFinal) {
                    result.push(makeVisualItem(item, { groupHead: null, groupTail: null, outputOnly: !output.final }))
                }
                continue
            } else if (isDetailed) {
                // Block is in detailed mode: show non-user items with normal-mode filtering
                if (item.display_level == null || item.display_level !== DISPLAY_LEVEL.DEBUG_ONLY) {
                    pushDetailsRow(makeVisualItem(item), blockId)
                }
            } else if (isVisibleInConversation(item, keptAssistantLineNums, output)) {
                pushDetailsRow(makeVisualItem(item, {
                    groupHead: null, groupTail: null,
                    ...(output && !output.final && !keptAssistantLineNums.has(item.line_num) ? { outputOnly: true } : {}),
                }), blockId)
            }
        }
        return result
    }

    for (const item of items) {
        if (item.async_message_id) {
            const row = asyncRows.get(item.line_num)
            if (row) result.push(row)
            continue
        }
        const grouped = groupedVisualItem(item)
        if (grouped !== undefined) {
            if (grouped) result.push(grouped)
            continue
        }
        // Skip items without display_level (not yet computed)
        if (item.display_level == null) {
            // In debug mode, show anyway; in other modes, skip
            if (mode === DISPLAY_MODE.DEBUG) {
                result.push(makeVisualItem(item))
            }
            continue
        }

        // Debug mode: show everything
        if (mode === DISPLAY_MODE.DEBUG) {
            result.push(makeVisualItem(item))
            continue
        }

        // Normal mode: show levels 1 and 2, hide level 3
        if (mode === DISPLAY_MODE.NORMAL) {
            if (item.display_level !== DISPLAY_LEVEL.DEBUG_ONLY) {
                result.push(makeVisualItem(item))
            }
            // level 3: skip entirely
            continue
        }

        // Mixed Claude commentary keeps its internal tool disclosures and
        // stays independent of external groups on either side.
        if (outputRows.get(item.line_num)?.commentary) {
            result.push(makeVisualItem(item, { groupHead: null, groupTail: null, externallyGrouped: false }))
        } else if (item.display_level === DISPLAY_LEVEL.ALWAYS) {
            // Level 1 (ALWAYS): always visible, but may have group participation
            const visualItem = makeVisualItem(item)

            // Check if this ALWAYS has a connected prefix (group_head points to previous item)
            if (item.group_head != null) {
                const head = commentarySuffixHeads.get(item.group_head) ?? item.group_head
                visualItem.groupHead = visualItem.prefixGroupHead = head
                visualItem.prefixExpanded = expandedSet.has(head)
                if (toolGroups.has(head)) visualItem.hasToolPrefix = true
            }

            // Check if this ALWAYS starts a group with its suffix (group_tail points to following item)
            if (item.group_tail != null) {
                // This ALWAYS's suffix starts a group. The group_head for this group is this item's line_num.
                // Following COLLAPSIBLE items will have group_head pointing here.
                visualItem.suffixGroupHead = item.line_num
                visualItem.suffixExpanded = expandedSet.has(item.line_num)
                visualItem.suffixGroupSize = groupSizes.get(item.line_num) || 0
                if (toolGroups.has(item.line_num)) visualItem.hasToolSuffix = true
            }

            result.push(visualItem)
        } else if (item.display_level === DISPLAY_LEVEL.COLLAPSIBLE) {
            // Keep model output on screen even while its surrounding group is closed.
            const head = commentarySuffixHeads.get(item.group_head) ?? item.group_head
            const isOwnGroupHead = item.line_num === head
            const isExpanded = expandedSet.has(head)
            const output = outputRows.get(item.line_num)
            const groupSize = groupSizes.get(head) || 0

            if (output?.thinkingOnly && isOwnGroupHead && groupSize === 1) {
                result.push(makeVisualItem(item))
            } else if (isOwnGroupHead) {
                // This COLLAPSIBLE starts a group (may end on ALWAYS prefix or be pure COLLAPSIBLE)
                result.push(makeVisualItem(item, {
                    groupHead: head,
                    isGroupHead: true,
                    isExpanded: isExpanded,
                    ...(isExpanded ? { insideThinkingGroup: true } : {}),
                    ...(toolGroups.has(head) ? { hasToolGroup: true } : {}),
                    groupSize: toolCounts.get(head) || groupSize,
                    ...(output && !isExpanded ? { outputOnly: true } : {}),
                }))
            } else if (isExpanded) {
                result.push(makeVisualItem(item, { insideThinkingGroup: true }))
            } else if (output) {
                result.push(makeVisualItem(item, { outputOnly: true }))
            }
        }
        // Level 3 in simplified mode: never visible (skip)
    }

    return result
}

/**
 * Shallow-compare two visual items, ignoring the internal _parsedContent cache.
 * Used by the stabilization layer to decide whether to reuse a cached visual item
 * (same JS reference → Vue skips re-render) or replace it with the new one.
 *
 * @param {Object} a - Previous (cached) visual item
 * @param {Object} b - Newly computed visual item
 * @returns {boolean} true if all non-cache properties are identical
 */
/**
 * Local calendar-day key for a visual item, derived from its ISO `timestamp`.
 * Returns null for separators, synthetic/dayless items, or unparseable values.
 */
function visualItemDayKey(vi) {
    if (!vi || vi.isDaySeparator || !vi.timestamp) return null
    return dayKeyOfTimestamp(vi.timestamp)
}

/**
 * Build a day-separator visual item placed before `beforeItem` (a block-start),
 * showing the day of `dayItem` (that block's block-end — the day the user
 * actually sees for the block). Keyed on the block-start's line number so the
 * key is unique per block and stable across recomputes.
 */
function makeDaySeparatorItem(beforeItem, dayItem) {
    const ms = Date.parse(dayItem.timestamp)
    return {
        lineNum: `daysep-${beforeItem.lineNum}`,
        isDaySeparator: true,
        dayKey: formatDayKey(ms),
        dayLabel: formatDaySeparatorLabel(ms),
    }
}

/**
 * Insert day-separator entries into the visual items list, BEFORE each block
 * whose "shown day" differs from the previous block's.
 *
 * A block's shown day is the day of its **block-end** item — the only timestamp
 * the user sees for the block, since the HH:MM label is rendered on the
 * block-end. So a block visually belongs to its end day: an assistant turn that
 * starts at 23:58 (day J) and ends at 00:18 (day J+1) shows "00:18" and is a
 * J+1 block — its separator is placed BEFORE it (between the day-J user message
 * and the turn), not after.
 *
 * A `displayedDay` is tracked across blocks (seeded from the first dated block,
 * which therefore gets no leading separator). Blocks with no dated item at all
 * (e.g. a synthetic live placeholder) are skipped without touching displayedDay.
 *
 * Requires `isBlockEnd` flags to already be set; each item carries a `timestamp`
 * (ISO 8601) when available.
 *
 * @param {Array} visualItems - Flagged visual items (with isBlockStart/End + timestamp).
 * @returns {Array} A new array with day separators interleaved (or the input when none).
 */
export function insertDaySeparators(visualItems) {
    if (!visualItems || visualItems.length === 0) return visualItems
    refreshDayKeysTimeZone()

    const n = visualItems.length
    const result = []
    let displayedDayKey = null
    let i = 0

    while (i < n) {
        // Block = run of consecutive same-kind items, ending at the first
        // isBlockEnd from i onward (the last item is always a block-end).
        let j = i
        while (j < n && !visualItems[j].isBlockEnd) j++
        if (j >= n) j = n - 1

        // Shown day = the block-end item's day; fall back to the last dated item
        // in the block if the block-end itself carries no timestamp.
        let dayItem = null
        for (let k = j; k >= i; k--) {
            if (visualItemDayKey(visualItems[k])) { dayItem = visualItems[k]; break }
        }
        const blockDayKey = dayItem ? visualItemDayKey(dayItem) : null

        if (blockDayKey) {
            if (displayedDayKey === null) {
                displayedDayKey = blockDayKey  // first dated block: no leading separator
            } else if (blockDayKey !== displayedDayKey) {
                result.push(makeDaySeparatorItem(visualItems[i], dayItem))
                displayedDayKey = blockDayKey
            }
        }

        for (let k = i; k <= j; k++) result.push(visualItems[k])
        i = j + 1
    }

    return result
}

// Live placeholders that can close an assistant block while the agent works.
// They are not the block's real end, so the block-end time is missing.
const LIVE_PLACEHOLDER_KINDS = new Set([
    SYNTHETIC_ITEM.STARTING_ASSISTANT_MESSAGE.kind,
    SYNTHETIC_ITEM.STREAMING_BLOCK.kind,
    SYNTHETIC_ITEM.WORKING_ASSISTANT_MESSAGE.kind,
])

/** An optimistic user bubble row (idle or mid-turn: same synthetic kind). */
function isOptimisticUserRow(vi) {
    return vi.kind === 'user_message' && vi.syntheticKind === SYNTHETIC_ITEM.MID_TURN_USER_MESSAGE.kind
}

/**
 * While the agent works, the last block ends with a live placeholder (starting,
 * streaming or working message). Flag the last item of that block rendered as a
 * message (`isLiveTimestampAnchor`), so it shows its time in place of the
 * missing block-end time. When the turn ends, the flag disappears and the time
 * moves back to the real block-end.
 *
 * A streaming block counts as a message: it carries the time its stream started.
 * The time leaves the previous message as soon as the stream appears, and the
 * real line that replaces the stream keeps it at the same place, so that swap
 * does not change the height of anything.
 *
 * Collapsed group heads are skipped: their toggle renders no message, hence no
 * time. The walk stops at the block start (never crosses a user message).
 *
 * Trailing optimistic user bubbles (mid-turn bubbles, possibly after the idle
 * one), optionally followed by the working message, are skipped first: the
 * block they close is the one before them. It gets an anchor only when it ends
 * with a live placeholder; a real item there shows its own time.
 *
 * Requires the `syntheticKind` tags and the block flags to already be set.
 *
 * @param {Array} visualItems - Flagged visual items (mutated in place).
 */
export function markLiveTimestampAnchor(visualItems) {
    if (!visualItems?.length) return
    let end = visualItems.length - 1
    if (visualItems[end].syntheticKind === SYNTHETIC_ITEM.WORKING_ASSISTANT_MESSAGE.kind) end--
    let start = end
    while (start >= 0 && isOptimisticUserRow(visualItems[start])) start--
    // No optimistic row skipped: the list ends as before mid-turn bubbles existed.
    if (start === end) start = visualItems.length - 1

    const last = visualItems[start]
    if (!last || last.kind === 'user_message' || !LIVE_PLACEHOLDER_KINDS.has(last.syntheticKind)) return

    for (let i = start; i >= 0; i--) {
        const vi = visualItems[i]
        if (vi.kind === 'user_message' && !vi.agentMessage) return
        const isMessage = vi.lineNum >= 0 || vi.syntheticKind === SYNTHETIC_ITEM.STREAMING_BLOCK.kind
        if (isMessage && !(vi.isGroupHead && !vi.isExpanded && !vi.outputOnly)) {
            vi.isLiveTimestampAnchor = true
            return
        }
        if (vi.isBlockStart) return
    }
}

/**
 * Build the static status line shown at the very bottom of a USER_TURN session
 * (background shells still running, active crons) as a ready-made visual item.
 *
 * Appended AFTER computeVisualItems, the block flags and the day separators on
 * purpose: it is visible in every display mode (conversation included), never
 * takes a conversation detail toggle, and never changes the flags of the item
 * above it — the last message keeps its `isBlockEnd`, hence its timestamp. The
 * card styling (SessionItem.vue) draws it as the closing row of the last
 * assistant block, or as its own card right after a user message.
 *
 * `backgroundStatusKey` is a top-level signature of the lines: the stabilizer
 * (visualItemEqual) skips `_parsedContent`, so without it a count change would
 * reuse the cached item and never re-render.
 *
 * @param {Array<{kind: string, text: string}>} lines - From buildBackgroundWorkStatusLines.
 * @param {Object|null} previousItem - The visual item it follows, if any.
 * @returns {Object|null} The visual item, or null when there are no lines.
 */
export function makeBackgroundWorkStatusItem(lines, previousItem) {
    if (!lines?.length) return null
    const { lineNum, kind: syntheticKind } = SYNTHETIC_ITEM.BACKGROUND_WORK_STATUS
    const item = {
        lineNum,
        content: null,
        kind: 'assistant_message',
        syntheticKind,
        groupHead: null,
        groupTail: null,
        externallyGrouped: false,
        timestamp: null,
        isBlockStart: !previousItem || (previousItem.kind === 'user_message' && !previousItem.agentMessage) || !!previousItem.isDaySeparator,
        isBlockEnd: true,
        backgroundStatusKey: JSON.stringify(lines),
    }
    setParsedContent(item, { type: 'assistant', syntheticKind, lines })
    return item
}

export function visualItemEqual(a, b) {
    if (a === b) return true
    if (!a || !b) return false
    const keysA = Object.keys(a)
    const keysB = Object.keys(b)
    if (keysA.length !== keysB.length) return false
    for (const key of keysA) {
        if (key === '_parsedContent') continue
        if (a[key] !== b[key]) return false
    }
    return true
}
