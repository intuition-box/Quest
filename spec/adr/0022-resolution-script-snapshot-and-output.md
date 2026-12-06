# 0022 — The resolution script: snapshot block, members, output file

**Status:** Accepted (user, 2026-12-06)
**Date:** 2026-12-06
**Details:** `spec/plan/resolution.md`, `apps/quest/scripts/resolve-quest.ts`, `apps/quest/app/lib/quest/resolution.ts`, `resolution-reads.ts`, `score-standings.ts`

## Context

ADRs 0007 and 0015 decide that a script snapshots members' positions at the quest's end, computes
the standings with the app's formula and marks what a delegate cast. They leave the exact block,
the member rule at that block, how a cast is matched and the file's path and schema open.

## Decision

- **Run:** `bun run resolve <questTermId> [--chain 13579|1155] [--out file] [--rpc url] [--snapshot-now]`
  in `apps/quest`. Read only, no key. A chain without a deployment manifest is refused.
- **Snapshot block:** the first block whose timestamp is at or after the quest's end instant
  rounded up to a whole second, that is `end second + 1` (ADR 0010 reads the end second as its
  last millisecond). The end is read as the app reads it: the latest `ends_on` timestamp atom an
  admin holds shares on (`resolveQuestSchedule`), now. A quest dated by the older IPFS dates is
  refused. The block is found by binary search over block timestamps from the manifest's
  `deployBlock`.
- **Not ended:** the script stops, unless `--snapshot-now`, which reads the latest block and
  writes `snapshot.provisional: true`. On an ended quest the flag has no effect.
- **Members:** the app's rule (accounts of membership claims an admin backs), with the admins'
  backing read on chain at the snapshot block (`getShares`), not from the indexer's current state.
  Admins: `VITE_QUEST_ADMINS`, else the manifest's.
- **Positions:** `getShares` of each member on each entry's triple (FOR) and counter-triple
  (AGAINST), default curve, and `currentSharePrice` of each term, all at the snapshot block through
  Multicall3. The entries are the quest's "best of" triples created by the snapshot time (indexer).
  The standings are `scoreStandings`, the app's own function, fed these rows.
- **Delegated part:** a `Deposited` of the MultiVault paid by the member's voting account for the
  member on a quest term counts as cast by a delegate when its transaction also holds the canonical
  DelegationManager's `RedeemedDelegation` rooted in that voting account (names the delegate) and
  the enforcer's `DelegationUsed` under the canonical manager for that wallet (ADR 0008). Scanned
  from `deployBlock` to the snapshot block. A position's delegated shares are capped at the shares
  still held.
- **Output:** `apps/quest/resolutions/<chainId>/<questTermId>.json`, `version: 1`, validated by
  `resolutionSchema`: `quest`, `chainId`, `multivault`, `curveId`, `snapshot` (block, timestamp,
  time, questEnd, provisional), `members` (address, votingAccount, positions with side, shares,
  amount in wei, `delegated` with its casts or null), `memberVoters`, `standings`, `top3`.
  Wei and block numbers are decimal strings.

## Alternatives considered

- **Block at `end second` exactly:** a block in the quest's last second would be read as after it.
- **Members read from the indexer's current state:** drifts if an admin backs or unbacks later.
- **Per-cast amounts from `DelegationUsed`:** it carries none; the `Deposited` event does.

## Consequences

- Old quests need an archive RPC; the 13579 RPC answered a historical call at block 9,000,000.
- A relay chain's cast shows the redeemer (the leaf delegate) only.
- The standings use the share price at the snapshot block, as the app uses the indexer's current price.
