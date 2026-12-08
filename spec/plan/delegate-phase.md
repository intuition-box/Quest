# The delegate's vote (phase 2)

Status: plan, decided 2026-12-06, built (step 5); testnet check pending. Part of [quest-delegation.md](quest-delegation.md);
decisions in ADRs 0005, 0013, 0015, 0026. Owner of the UI: Maxime.

## Goal

During a quest's delegation window, a delegate casts every voice it carries in one transaction,
with the same split as its own vote. This happens in its own place and moment, after the personal
vote (phase 1).

## What exists

| Piece | Where |
| --- | --- |
| The window, read from admin-held timestamp atoms | `delegation-window.ts` `readDelegationWindow`, `windowStatus` |
| Chains the delegate carries, usable or not and why | `published-delegations.ts` `findCarried`, `delegate-vote.ts` |
| Plan: scale the split to each cap and balance, drop lines on the owner's opposite side | `delegate-vote.ts` `planDelegateVote` |
| One `redeemDelegations` for every voice, preflight, readable revert | `vote.ts` `buildVotesCall`, `preflightCall`, `revert-messages.ts` |

## Flow

1. Phase indicator on the quest: personal vote (from start), delegates (start + 3 days to
   end - 1 day), last day owners only.
2. In the window, the delegate's quest page shows "You carry N voices" with their owners, caps
   and budgets.
3. The delegate's own vote is its personal vote (phase 1, direct). Its split is reused for the
   carried voices.
4. "Cast for my delegators": the plan lists each owner, the TRUST it will deposit per entry,
   and the skipped voices with their reason (budget empty, holds the other side, already used, a line under the
   vault's minimum deposit: ADR 0026).
   A revoked or expired delegation (`revoked`, `expired`, `not-yet-valid`) is not shown at all:
   the delegate simply no longer sees that owner, with no "you are no longer a delegate" notice
   (decided 2026-12-06). A delegation whose domain does not hold this quest (`out-of-domain`) is
   not carried for it and is not shown either.
5. One transaction; the result shows what was cast for whom.

## Decided (2026-12-06)

1. A delegate with no personal vote on the quest first votes for itself on the existing vote
   page (no new split screen); its carried voices then reuse that split.
2. "Cast for my delegators" is one button for every usable voice, with no deselect (ADR 0013).
3. Owners are not notified in v0.1: a cast shows in the history of the profile page.
4. Reuse first: the existing vote page, `StakeDistribution` and the transaction forms
   (`useTxAction`, `TxError`); new UI only for the carried-voices list and its button.
