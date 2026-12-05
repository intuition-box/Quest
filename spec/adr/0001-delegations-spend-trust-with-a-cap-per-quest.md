# 0001 — Delegations spend TRUST, with a cap per quest

**Status:** Accepted
**Date:** 2026-12-05
**Details:** `spec/brainstorm/quest-delegation.md`

## Context

Quest votes are TRUST staked FOR / AGAINST a quest's entries. Members want to delegate their
vote, to several people, for every quest or for one quest only. The MetaMask Delegation
Framework v1.3.0 is deployed on Intuition testnet and mainnet.

## Decision

- A delegate votes by redeeming an ERC-7710 delegation: the delegator's TRUST is deposited
  into the MultiVault from the delegator's smart account, and the shares go to the
  delegator.
- A delegation is **long-lived** (every quest, until it expires or is revoked) or scoped to
  **one quest**. The same custom enforcer handles both: the scope is a quest id, or none.
- Each delegation has a **cap per quest**. A member can delegate to several people, each
  with their own cap.
- Delegated votes are possible only from the quest's start + 3 days to its end − 1 day.
- If a delegate doesn't vote, his share stays unused (no rebalancing between delegates).
- Sub-delegation is allowed. Cycles are prevented in the UI.
- No on-chain check that the delegator already voted. The delegate's UI suggests voting
  only for delegators without a position.

## Alternatives considered

- **Lending voting weight, no tokens moved** (Liquid-Voting, Mission 10): needs a ledger so
  the same weight isn't counted twice. Quest votes are stakes, so spending real TRUST is
  the natural fit, and double counting can't happen.
- **One delegation per quest only**: members would sign every week.
- **Total cap instead of per quest**: a long-lived delegation would run out after a few
  weeks.
- **Spreading a missing delegate's share across the others** (66% / 33%): needs a withdraw
  and deposit after each new vote, with fees each time, or a settlement at the close.

## Consequences

- Every delegator needs a smart account or an EIP-7702 upgraded wallet holding TRUST.
- The enforcer must read each quest's dates on-chain (ADR 0002) and keep what each
  delegation spent per quest.
- Kotsialou & Riley's guru participation problem (AAMAS 2020) doesn't arise: nothing routes
  votes automatically, a vote happens only when someone redeems.
