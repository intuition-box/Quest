# 0007 — Results are snapshots; members' votes decide

**Status:** Accepted
**Date:** 2026-12-06
**Details:** `spec/plan/quest-delegation.md`

## Context

The app already computes the winners from members' votes only (`standings.ts`). Positions keep
moving after a quest ends. The 2026-12-05 call dropped any deliberation phase: members meet
off-app after the end.

## Decision

`apps/quest/scripts/resolve-quest.ts`, open source, sharing its logic with `standings.ts`, writes
to JSON with block numbers:

- the community prediction, every wallet's voice when delegations open;
- the result, members' voices at the end, with the `standings.ts` formula unchanged;
- the community signal, every wallet's voice at the end;
- each delegated vote and who cast it.

## Alternatives considered

- **Read live standings after the end**: they keep moving.
- **A deliberation phase on-chain**: dropped for now.

## Consequences

- Reading at a past block needs an archive RPC or an indexer query by block; otherwise the
  script runs at the instant itself.
