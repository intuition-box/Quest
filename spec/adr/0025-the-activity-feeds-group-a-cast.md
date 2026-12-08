# 0025 — The Activity feeds group a delegated cast into one block

**Status:** Accepted (user, 2026-12-06)
**Date:** 2026-12-06
**Extends:** 0024 (the History groups a delegated cast into one block), 0020 (a delegated vote reads as the owner's)
**Details:** `apps/quest/app/components/activity/ActivityFeed.tsx`, `apps/quest/app/lib/delegation/history-casts.ts`

## Context

ADR 0024 groups a delegated cast into one block in the profile History only; the global Activity
page and a quest's Activity tab ("Activity log", and its five-row recap on the quest overview)
still list one row per signal. Tx
`0x0bc44698cfc2a62f8192e70b2ead6960f86946e130daaa64f217d598c3de5189` on 13579, one cast by
`0xE596096F4176b682E300d73963e7B04B383C1AA1` for two owners, takes ten rows there. ADR 0024 left
grouping in these feeds to the user (`docs/notes/FUTURE.md`); the user decided it on 2026-12-06.

## Decision

- **One block per cast in every feed.** The global Activity and a quest's Activity show a
  delegated cast (the ADR 0020 delegated signals sharing one transaction hash) as the History's
  block: "<delegate> cast N voices in <quest>", then "for <owners> · <total> · <time> ↗", with
  the same disclosure per owner and entry. Personal votes, withdrawals, flips and submissions stay
  one row each.
- **In a quest's feed the quest is dropped from the header**, "<delegate> cast 2 voices", as the
  other rows of that feed drop "in <quest>".
- **The delegate** is the transaction's sender read by `useRedeemers` (ADR 0020). These feeds
  have no wallet, so there is no redeemed-transaction fallback (ADR 0024): an unread sender
  reads "A delegate cast …".
- **No filter chips** in these feeds. A chip names a role relative to a profile's wallet (My
  votes, Cast for others, Cast for me), which a feed of every account does not have.
- **The logic is ADR 0024's**: `groupHistory` with no wallet and no redeemed transactions, and
  the same `CastRow`. The History's behaviour does not change.

## Alternatives considered

- **Keep one row per signal in the feeds** (ADR 0024 as it stood): a cast for several owners
  floods the global feed and the quest overview's five-row recap.
- **Chips in the global feed** (e.g. personal votes / delegated casts): a second filter model
  beside the History's; the user kept chips History-only.

## Consequences

- The feed's `limit` (100 in the feeds, 5 in the quest overview recap) applies before grouping,
  as in ADR 0024: a recap of five events can hold one block and fewer than five rows, and a cast
  at the end of the window may show fewer votes than it holds; the block's link opens the whole
  transaction.
- Every delegated signal now renders inside a block, a lone one as a block of one voice, as in
  the History since ADR 0024. The single row's "cast by <delegate>" mark (ADR 0020) has no caller
  left and is removed.
