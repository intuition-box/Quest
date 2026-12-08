# 0068 — The snapshot search reaches below the deployment block

**Status:** Accepted (Claude, 2026-12-08; a fix of a PR #21 finding the user asked to fix, reported to the user)
**Date:** 2026-12-08
**Details:** PR #21 review, finding 7; `firstBlockAtOrAfter` in `apps/quest/app/lib/quest/resolution.ts`
**Supersedes:** ADR 0022, the sentence "The block is found by binary search over block timestamps
from the manifest's `deployBlock`"

## Context

The snapshot block (ADR 0022) was searched between the manifest's `deployBlock` and the latest
block. For a quest that ended before the enforcer's deployment, the search answered
`deployBlock` itself, and the delegate signal (ADR 0021), the quest outcome and the resolution
script read every position at that later block.

## Decision

- `deployBlock` is where the search starts. When the deployment block's timestamp is already at
  or after the target, the search runs from block 0, so the answer is the quest's own snapshot
  block.
- The rule for which block is the snapshot is unchanged (ADR 0022).
- The resolution script's event scan still starts at `deployBlock`: no delegated cast exists
  before it, and a snapshot block below it scans nothing.

## Alternatives

- **Refuse a quest that ended before the deployment:** the signal and the outcome lose quests
  whose positions are readable.
- **Search from block 0 always:** a few more reads on every quest for no change in the answer.

## Consequences

- Reading such a quest needs an archive RPC at its end block, as ADR 0022 already notes for old
  quests.
