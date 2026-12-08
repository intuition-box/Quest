# The resolution script

Status: plan, decided 2026-12-06, built (step 7; choices in ADR 0022, accepted). Part of
[quest-delegation.md](quest-delegation.md); decisions in ADRs 0007, 0015, 0022.

## Goal

When a quest's end timestamp passes, a script snapshots members' positions on the quest's
entries and computes the standings with the app's formula, then members meet and the funds are
sent.

## What exists

| Piece | Where |
| --- | --- |
| Standings formula (per account normalised to 1, AGAINST subtracts, top 3 pro rata, members only) | `lib/quest/standings.ts` |
| Delegated casts are attributable from `RedeemedDelegation` and `DelegationUsed` (canonical DelegationManager only) | ADR 0008 |

## Decided (2026-12-06)

1. Snapshot block: the last block at or before the quest's end second, read after all its
   transactions (ADR 0076, superseding ADR 0022's first block at or after the end); positions are
   read at that block (an archive RPC for past quests).
2. Output: one JSON file per quest written by the script; the app's existing results page is
   unchanged.
3. The JSON shows, for each member, the part of its position cast by a delegate (from
   `RedeemedDelegation` and `DelegationUsed` of the canonical DelegationManager, ADR 0008). In the
   app, the profile page's history already shows "cast by".

## Built

`bun run resolve <questTermId>` in `apps/quest` (`scripts/resolve-quest.ts`), output
`resolutions/<chainId>/<questTermId>.json`. Details and open choices: ADR 0022.
