// Run with: node --test src/utils/sendAnchorGeometry.test.js (from the frontend dir)
// Send-anchor geometry (docs/plans/2026-12-04-anchor-sent-message-design.md §B3-§B5).
import test from 'node:test'
import assert from 'node:assert/strict'

import { anchoredClampPx } from './sendAnchorGeometry.js'

test('anchoredClampPx is half the viewport', () => assert.equal(anchoredClampPx(601), 300))
