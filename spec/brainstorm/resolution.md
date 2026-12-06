# The resolution script

Status: brainstorm. Decision in ADR 0007.

## Goal

When a quest's end timestamp passes, a script snapshots members' positions on the quest's
entries and computes the standings with the app's formula, then members meet and the funds are
sent.

## What exists

| Piece | Where |
| --- | --- |
| Standings formula (per account normalised to 1, AGAINST subtracts, top 3 pro rata, members only) | `lib/quest/standings.ts` |
| Delegated casts are attributable from `RedeemedDelegation` and `DelegationUsed` (canonical DelegationManager only) | ADR 0008 |

## Open points [DRAFT - input wanted]

1. Snapshot block: the first block at or after the end timestamp, read with an archive RPC?
2. Output: a JSON file in the repo, a page in the app, or both?
3. Does the output show which part of each member's position was cast by a delegate?
