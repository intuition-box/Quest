# 0006 — A delegate votes every carried voice with their own split

**Status:** Accepted
**Date:** 2026-12-06
**Amends:** 0001 ("the delegate's UI suggests voting only for delegators without a position": a delegate now votes every usable delegation)
**Details:** `spec/plan/quest-delegation.md`

## Context

A delegate may carry several delegations, each with its own cap, and votes are weighed by the
percentages of a split, not its volume (`standings.ts` normalises each account to 1).

## Decision

- When a delegate votes on a quest, every delegation they carry that is still usable there is
  redeemed in the same transaction, with the delegate's own split. They cannot leave one out.
- Each carried vote keeps the split's percentages, scaled down to the delegation's cap and to the
  voting account's balance, so it always passes; slippage floors account for the deposits
  before it in the same call. The app shows the amounts before signing, and lists any delegation
  it could not use with the reason.
- Delegate suggestions: approved members first, then other accounts by participation, quests
  matched by term id; any address can be searched. Naming a delegate at onboarding is optional.

## Alternatives considered

- **Pick voices one by one, or a split per voice**: heavier, and not wanted.
- **Revert when a voting account lacks TRUST**: one empty account would block the delegate's
  whole vote.

## Consequences

- Front-running can take about 1% of a carried vote's shares per earlier deposit on the same
  term; accepted.
