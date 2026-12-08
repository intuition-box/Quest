# 0073 — The manager link carries no cap per quest

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Details:** `apps/quest/app/lib/hooks/useAccountSetup.ts` (`MANAGER_LINK_CAP`); ADRs 0033, 0039, 0072
**Settles:** the open point of ADR 0072 on the manager link's cap

## Context

The manager link's terms carry a cap per quest that bounds each delegated execution through it
(ADR 0033). The setup has to sign the link with some value, and the plan named "the owner's total
per quest", which the user only types later, in "My delegates".

## Decision

- The setup signs the manager link with `capPerQuest = maxUint256`: no limit. No field at setup,
  and "My delegates" makes no check against the link's cap.
- `QuestVoteEnforcer` reads the cap as a `uint256` and compares `value > capPerQuest`, so the
  maximum passes; `buildManagerLink` only refuses zero.

## Why

- The budget in the voting account is the real bound: nothing goes through the link beyond it.
- An own vote through the link carries no cap anyway (ADR 0033): a link cap would not bound a
  stolen key.
- Raising a cap later would need a new link, which stops every voice entrusted to the user
  (ADR 0039).
- Deposits stay credited to the wallet, deposit-only, on quest entries only; "revoke everything"
  stops a stolen key.

## Alternatives considered

- **A cap typed at setup**: one more field, and a ceiling the user would hit later at the cost
  of every voice entrusted to them.

## Consequences

- Each delegation and relay keeps its own cap per quest; the chain's cap is their minimum.
