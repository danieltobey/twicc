# Child-to-parent message queue — draft

Status: draft, awaiting review. Daniel requested that subagent responses always queue rather than interrupt.

## Problem

TwiCC session messages sent to a running Codex parent currently steer its active turn. A child reporting while the parent is working can therefore change what the parent is doing before the current turn ends. Claude's SDK queues active-turn input; provider-native subagent results are delivered by the provider and are outside TwiCC's send-message path.

## Required behaviour

1. A message sent by a spawned TwiCC session to its direct parent via either `send-message` or `send-messages`, including MCP and CLI routes, is accepted into a per-parent queue while the parent has an active turn. It is delivered after that turn completes, without interrupting or steering it. Messages to other recipients and manually composed messages keep their existing behaviour, including explicit interrupt.
2. Identify the caller and its parent using trusted structured identity and session relationships, not the rendered sender header. Preserve sender headers, text, attachments and ordering among queued child messages. Commands and attachment-only messages need explicit coverage.
3. Acceptance must complete independently of delivery: a parent waiting in a tool for its child must not block the child from reporting. `--wait-reply` and wait tokens must track the eventual delivery and subsequent response, rather than treating the still-running parent turn as a reply. Neither the send lane nor provider lock may be held while waiting for the turn to end.
4. Accepted messages must survive backend restart, retain attachment ownership until delivered or explicitly failed, and not duplicate on recovery or retry. Define and expose accurate queued, delivered and failed outcomes; never claim provider delivery at queue acceptance. Serialize delivery with other sends and handle races with a new manual turn, pending approvals, stop, deletion, project moves and provider failures without dropping messages.
5. Native provider subagent results remain on the provider lifecycle: do not delay them, as they may be required to finish the parent's active turn. Document this boundary. No new setting; queueing is on by default.

## Implementation investigation

The existing `session_move_gate` lane serializes sends; `send_message_from_drop_payload` waits for provider admission and completion receipts. It is not a durable next-turn inbox. Codex `_send_input` calls `turn/steer` during an active turn. A safe implementation needs a persistent inbox, a nonblocking acceptance receipt and a delivery pump coordinated with the turn boundary and existing send lane. Assess schema/migration, attachment lifecycle, wait-token protocol, idempotency and recovery before implementation. Claude and Codex must share observable queue semantics for TwiCC child messages, independent of provider-native queues.

## Verification

Exercise both providers and both singular/batch entry points: active parent and idle parent, multiple concurrent child sends in order, ordinary manual steer/interrupt, other senders, commands and attachments. Verify the child returns while its parent is blocked waiting for it, and `--wait-reply` does not return the parent's earlier turn. Cover concurrent manual send at the boundary, pending approval, stop, restart and recovery, duplicate retries, deletion/move, delivery failure and attachment cleanup. Verify native subagent completion still allows the parent turn to end. Use isolated provider fixtures and data.
