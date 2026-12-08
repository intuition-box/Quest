# 0076 — The snapshot is the last block at or before the end second

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Supersedes:** ADR 0022, the "Snapshot block" bullet
**Details:** PR #21 review, finding 4; `snapshotBlock` in `apps/quest/app/lib/quest/resolution.ts`

## Context

ADR 0022 took the first block whose timestamp is at or after `end second + 1`: every transaction
of that block is after the quest's end, and its stakes were counted.

## Decision

- The snapshot block is the last block whose timestamp is at or before the quest's end second,
  read after all its transactions: `firstBlockAtOrAfter(end + 1) - 1` (`snapshotBlock`).
- It stays undefined while no block is after the end second (a later block could share it).
- The script, the delegate signal and the quest outcome go through `snapshotBlock`.

## Alternatives

- **Keep ADR 0022's first block at or after the end:** counts the stakes of that block, all after
  the end second.

## Consequences

- Resolution files keep `questEnd` as `end second + 1`; `snapshot.timestamp` is now at or before it.
