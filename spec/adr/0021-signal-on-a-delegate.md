# 0021 — The signal on a delegate: its whole split on the last 5 ended quests, at each quest's end

**Status:** Accepted (user, 2026-12-06)
**Date:** 2026-12-06
**Details:** `spec/plan/profile.md` ("Decided" 2), ADR 0015, ADR 0016 (the signal was left unbuilt), ADR 0019 (batched client, request budget), ADR 0022 (the snapshot block); `apps/quest/app/lib/delegation/delegate-signal.ts`, `signal-snapshot.ts`, `apps/quest/app/lib/quest/score-standings.ts`, `resolution-reads.ts`, `apps/quest/app/lib/hooks/useDelegateSignals.ts`, `apps/quest/app/components/profile/DelegateSignal.tsx`

## Context

The plan decides that a delegate shows "its personal votes on the last 5 quests". It leaves open
which quests are "the last 5", what is shown of a delegate that splits its stake, and what "top 3"
is measured on. Where the owner picks and lists delegates ("My delegates") must show it. The
user reviewed the first reading of this ADR and decided the points below (2026-12-06).

## Decision

- **The last 5 quests** are the 5 most recent ended quests of the collection (status `past`,
  newest end date first), the same list for every delegate. A quest the delegate did not vote on
  stays in the list as "Did not vote".
- **Personal votes** are the positions held by the delegate's own wallet. Voices it carries are
  deposited on the owners' wallets and never count.
- **The ranking that counts is the one closed at the quest's end.** Positions stay open after the
  end by design, so current positions would be wrong. Each quest is read at its snapshot block, by
  the resolution script's own rule and reads (ADR 0022): the first block at or after the quest's
  end second rounded up; the entries created by then; the members as the admins' backing of the
  membership claims at that block (`getShares`); every position by `getShares` and
  `currentSharePrice` at that block, default curve, through Multicall3.
- **Top 3** of a quest is `scoreStandings` (`score-standings.ts`, the app's own) on that snapshot:
  the members' stakes normalised per member, entry score FOR minus AGAINST floored at 0. An entry
  is marked "Top 3" when it shares in the reward (`split > 0`).
- **FOR and AGAINST are equally important.** The signal shows the delegate's whole split on each
  quest: every entry it holds a position on, FOR and AGAINST alike, each with its percentage of
  the delegate's total stake on that quest (FOR + AGAINST, valued at the snapshot price: the base
  the standings normalise on). Percentages are whole numbers that sum to 100 (largest remainder).
  There is no main choice and no largest-stake pick. Rows follow the entry order, FOR before
  AGAINST on one entry. The entries that ended in the quest's top 3 are marked, whichever side
  the delegate took.
- **No summary rate.** The "in the top 3 on M of them" counter is dropped. The collapsed line says
  only what is factual: "Voted on N of the last 5 quests".
- **Display.** One line under each delegate and under the picker's chosen address, opening to one
  block per quest. A position is a FOR (brand mint) or AGAINST (brand orange) pill of the same
  size, the entry, its percentage, and the "Top 3" mark, as the vote page colours the two sides.
- **Source and budget.** The batched client of ADR 0019, nothing polls. Per ended quest: the block
  search (binary search over block timestamps from the enforcer's deployment block, as the script
  does, a few small batched reads), one round of two concurrent multicalls for the admin backing,
  one for the members' positions and prices, one indexer query for the entries; the membership
  claims are one indexer query shared by the 5 quests. An ended quest's snapshot never changes:
  it is kept for the session. The delegates' own shares are one batch of two multicalls per quest,
  read again only when the list of delegates shown changes.
- **Seam in Jérémy's code.** The pure scoring of `standings.ts` moves unchanged to
  `lib/quest/score-standings.ts` (already done); `standings.ts` imports it and re-exports
  `Standing`.

## Alternatives considered

- **Current positions of the ended quests** (the first reading): free of RPC reads, but positions
  stay open after the end, so the top 3 drifts; the user ruled it out.
- **The largest FOR stake as "its choice" and a top-3 rate**: hides AGAINST, which weighs as much
  as FOR, and a rate invites ranking delegates on a number the user does not want to give.
- **Only quests the delegate voted on, up to 5**: shows more votes for an occasional voter, but
  hides how rarely it votes, and the "last 5" would differ per delegate.
- **Positions as of the end, from events**: heavier reads than `getShares` at the block.

## Consequences

- The reads need an RPC that serves historical state (the 13579 RPC answered a historical call at
  block 9,000,000; mainnet to check before use), and the first display of a delegate costs the 5
  quests' snapshots; later ones cost only the delegates' shares.
- A delegate who never votes shows "Voted on 0 of the last 5 quests" and five "Did not vote".
- More than 1000 entries on a quest is refused by `readEntries`, as in the script.
- Changing the window (5), the percentage base or the display changes only `delegate-signal.ts`
  and `DelegateSignal.tsx`.
