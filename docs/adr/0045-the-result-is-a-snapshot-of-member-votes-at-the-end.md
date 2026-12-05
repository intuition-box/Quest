# 0045 - The result is a snapshot of member votes at the end; no deliberation phase

**Status:** Accepted
**Date:** 2026-12-05
**Supersedes:** 0005 in part (what the script reads and when); the deliberation phase of 0004
**Triggered by:** call with Jérémy, 2026-12-05 (only members' votes pick the winner; the
community is a visible secondary signal); user, same evening ("the script takes a screenshot when
the timer reaches `ends_on`, then the members meet and the funds are sent")

## Context

The spec planned a jury deliberation phase after the session and a jury list in configuration.
The app already defines members (an `(account, is member of, intuition.box)` claim backed FOR by
a quest admin, `useQuestMembers`) and computes the split from members' votes only, each member
normalised to 1, the top 3 sharing the reward pro rata (`standings.ts`).

## Decision

`scripts/resolve-quest.ts` takes two snapshots of positions, with the `standings.ts` formula
unchanged:

- at `start + DELEGATION_DELAY`: the community prediction, every wallet's voice;
- at `end`: the result, members only, as `standings.ts` counts it today; and the final
  community signal.

It writes them, with the block numbers, to a JSON file. Members then meet off-app and the
funds are sent. There is no deliberation phase and no jury list: members are those
`useQuestMembers` returns.

## Alternatives considered

- **A deliberation phase on chain (ADR 0004, 0023)** - two more days and a lock reset; Jérémy
  dropped it for the MVP.
- **Read the live standings after the end** - positions keep moving after the end; the
  snapshot freezes them.

## Consequences

**Positive:**
- The formula and the member definition are the ones already shipped; nothing new to agree on.
- The prediction snapshot is what a later activity score compares to the result.

**Negative:**
- Reading positions at a past block needs an archive RPC or indexer support by block; if
  neither is available the script must run at the instant itself (spec Q8).

## References

- Spec: `spec-liquid-voting.md` ch. 5.6
- Code: `apps/quest/app/lib/quest/standings.ts`, `apps/quest/app/components/quest/LiveSplit.tsx`
- Related ADR: 0004, 0005, 0023
