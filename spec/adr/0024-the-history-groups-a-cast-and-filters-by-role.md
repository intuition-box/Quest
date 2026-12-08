# 0024 — The History groups a delegated cast into one block and filters by role

**Status:** Accepted (user, 2026-12-06)
**Date:** 2026-12-06
**Extends:** 0020 (a delegated vote reads as the owner's), 0023 (a delegate's History lists the votes it cast for others)
**Details:** `apps/quest/app/lib/delegation/history-casts.ts`, `apps/quest/app/components/activity/ActivityFeed.tsx`, `apps/quest/app/lib/hooks/useActivityFeed.ts`

## Context

Since ADRs 0020 and 0023 the profile History lists one row per entry and per owner wallet:
"<owner> voted FOR <entry> in <quest> · cast by <delegate> · amount". On 13579,
`0xE596096F4176b682E300d73963e7B04B383C1AA1` redeemed tx
`0x0bc44698cfc2a62f8192e70b2ead6960f86946e130daaa64f217d598c3de5189` for two owners
(`0xCd62c554bdEF0501158Bd6513e0654cd3cc8ae88` and `0xc634457aD68b037E2D5aA1C10c3930d7e4E2d551`,
labelled wieedze.eth) on quest `0x1c60bb00…a918f8`: ten interleaved rows for one action. The user
finds the History cluttered, and it mixes three roles a wallet plays: voter, delegate, owner.

## Decision

- **One block per cast.** A delegated cast is the group of delegated signals (ADR 0020
  `isDelegated`) that share a transaction hash. The History shows it as one row: "<delegate> cast
  2 voices in <quest>", then "for <owner>, <owner> · <total> tTRUST · <time> ↗". The voice count is
  the number of distinct owner wallets in the transaction. Owners use the label the indexer gives
  (an ENS-like name), else a short hex, as the other rows do. A cast over several quests reads
  "in 2 quests" and names the quest on each detail line.
- **The block expands.** A button with `aria-expanded` and `aria-controls` ("10 votes") opens the
  detail: one line per owner and entry, "<owner> FOR|AGAINST <entry> <amount>", grouped by owner
  in the order they first appear. The block is collapsed by default.
- **Personal activity stays as today**, one row per event: the wallet's own votes, withdrawals,
  flips and submissions.
- **The delegate of a block** is the transaction's sender read by `useRedeemers` (ADR 0020). When
  that read failed but the transaction is one the wallet redeemed (ADR 0023 logs), the delegate is
  the wallet. When neither is known the block reads "A delegate cast …".
- **Filter chips above the History**: All · My votes · Cast for others · Cast for me, default All.
  They filter the one list in the browser; no chip opens another query.
  - *All*: every row.
  - *My votes*: the wallet's personal rows, its non-delegated votes, withdrawals and flips, and its
    submissions. A submission carries the proposer's initial stake, a vote of its own, so it
    belongs with the wallet's votes rather than in a fifth chip.
  - *Cast for others*: the blocks whose delegate is the wallet.
  - *Cast for me*: the blocks in which the wallet is one of the owners.
  - A block where the wallet is both delegate and owner shows under both chips.
- **Each chip has its own empty state**, saying what would be there and how it appears. The *All*
  state now also names the votes cast for others, which ADR 0023 left unchanged.
- **The logic** (grouping, the delegate of a block, the filter) is the service module
  `history-casts.ts`, pure and tested on fixtures shaped like the tx above. `ActivityFeed` uses it
  only with `account`; `useActivityFeed` also returns the redeemed transactions it already reads.
- **The chips reuse the home page's quest filter**: the same rounded segmented control, with a
  focus ring added. They are toggle buttons (`aria-pressed`) in a labelled group.

## Alternatives considered

- **Keep one row per signal and only add the chips**: the chips sort the rows by role but a cast
  still takes ten lines.
- **Group per owner** (one block per owner per transaction): two blocks for one action, and the
  delegate's view of its cast is split.
- **Chips as separate indexer queries**: three subscriptions for one History, and a block could
  be cut differently in each. One list filtered in the browser is consistent across chips.

## Consequences

- The global Activity feed and a quest's Activity tab are unchanged and still list one row per
  signal. Grouping casts there is a later decision for the user (`docs/notes/FUTURE.md`).
- The feed's `limit` (50 events in the History) applies before grouping, so a cast at the end of
  the window may show fewer votes than it holds; the block's link opens the whole transaction.
- A chip shows only what the last 50 events hold: a filter over a short list, not a search.
