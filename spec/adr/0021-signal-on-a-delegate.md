# 0021 — The signal on a delegate: last 5 ended quests, its largest stake, top 3

**Status:** Proposed (to confirm by the user)
**Date:** 2026-12-06
**Details:** `spec/plan/profile.md` ("Decided" 2), ADR 0015, ADR 0016 (the signal was left unbuilt), ADR 0019 (request budget); `apps/quest/app/lib/delegation/delegate-signal.ts`, `apps/quest/app/lib/quest/score-standings.ts`, `apps/quest/app/lib/hooks/useDelegateSignals.ts`, `apps/quest/app/components/profile/DelegateSignal.tsx`

## Context

The plan decides that a delegate shows "its personal votes on the last 5 quests (entry and
percentage), and how often its choice ended in the top 3". It leaves open which quests are "the
last 5", what "its choice" is when a delegate splits its stake, and what "top 3" is measured on.
Where the owner picks and lists delegates ("My delegates") must show it.

## Decision

Each reading is the most literal one of the plan's sentence; the user confirms or changes it.

- **The last 5 quests** are the 5 newest ended quests of the collection (status `past`, newest
  end date first), the same list for every delegate. A quest the delegate did not vote on stays
  in its list as "Did not vote": the line says how much of the 5 it covered, not only what it voted.
- **Personal votes** are the positions held by the delegate's own wallet. Voices it carries are
  deposited on the owners' wallets and never count.
- **Its choice** on a quest is the entry it backs (FOR) with the largest stake, valued at the
  vault's current price on the default curve, as the delegate's split is (ADR 0016). A delegate
  with only AGAINST stakes on a quest has no choice there. A tie takes the first entry read.
- **The percentage** is the stake on its choice over its whole stake on the quest, FOR and
  AGAINST, the base the standings normalise on, rounded to a whole percent.
- **Top 3** is the quest's standings from `standings.ts` (members' stakes normalised per member,
  entry score FOR minus AGAINST floored at 0): the choice is in the top 3 when its entry shares in
  the reward (`split > 0`). The count is "quests whose choice was in the top 3" out of "quests it
  backed an entry on".
- **Standings are read now, not as of the end.** The indexer has no position history, so the
  top 3 uses the current positions on the ended quest. Withdrawals after the end can change it.
- **Source and budget.** One indexer query for every delegate shown (the listed ones and the one
  being picked) over the 5 quests, asking the positions of the delegates and of the members
  together; it runs when that list changes, is kept 5 minutes, never polls and adds no RPC read
  (ADR 0019).
- **Seam in Jérémy's code.** The pure scoring of `standings.ts` moves unchanged to
  `lib/quest/score-standings.ts`, so the service reuses it with no React; `standings.ts`
  imports it and re-exports `Standing`.
- **Display.** One line under each delegate and under the picker's chosen address: "Last 5 quests:
  backed an entry on N, in the top 3 on M of them", opening to one line per quest (entry,
  percentage, "Top 3" mark or "Did not vote").

## Alternatives considered

- **Only quests the delegate voted on, up to 5**: shows more votes for an occasional voter, but
  hides how rarely it votes, and the "last 5" would differ per delegate.
- **Top 3 over all voters, not members**: the quest's reward follows the members' standings; any
  other ranking would not be the one that decided the quest.
- **Positions as of the end, from events**: heavier reads, outside the 5-quest budget.

## Consequences

- A delegate who never votes shows "backed an entry on 0" and five "Did not vote".
- More than 1000 entry triples over the 5 quests would be cut by the query limit.
- Changing the window (5), the choice rule or the percentage base changes only
  `delegate-signal.ts`.
