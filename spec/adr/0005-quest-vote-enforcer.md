# 0005 — `QuestVoteEnforcer`: terms, checks, admins

**Status:** Accepted
**Date:** 2026-12-06
**Details:** `spec/plan/quest-delegation.md`

## Context

ADRs 0001, 0002 and 0004 need one custom caveat on every Quest delegation. It must trust only
live chain state and signed terms; the redeemer's args are witnesses it verifies.

## Decision

- **Terms** (signed): `wallet` (the owner, the only receiver), `domainId`, `capPerQuest`.
- **Args** (redeemer): the quest id; the entry behind each term id; the quest's `starts_on` and
  `ends_on` triples' timestamp atoms and the admin holding each.
- **Checks**, per execution:
  1. one MultiVault `deposit`, `depositBatch`, `redeem` or `redeemBatch`, `receiver = wallet`,
     at most 32 terms;
  2. each term id is `(entry, best of, quest)` or its counter-triple;
  3. the quest is in the domain (ADR 0004);
  4. owner (redeemer = `wallet`): nothing more;
  5. delegated: deposits only; every curve id is the vault's default, read live; total value
     ≤ `capPerQuest`; both schedule triples exist, are positive and held by a listed admin, and
     `start + DELEGATE_OPENS ≤ now ≤ end − DELEGATE_CLOSES`; the delegation is unused on this
     quest.
- **State**: one flag per `(DelegationManager, delegation hash, quest)`, written in the hook,
  emitting `DelegationUsed(delegationManager, delegationHash, questId, wallet, redeemer)`.
- **Admins**: a list kept by the owner (`Ownable2Step`; `renounceOwnership` reverts), each change
  emitting an event; the owner is the co-founder's wallet. The collection, `best of`,
  `starts_on` and `ends_on` atom ids, `DELEGATE_OPENS` and `DELEGATE_CLOSES` are immutable:
  3 days and 1 day on mainnet, minutes on testnet.
- Solidity 0.8.23 (the framework's), Foundry, not upgradeable, 100% coverage, a fork suite on
  testnet with the real `DelegationManager`.

## Alternatives considered

- **A schedule registry written by the admin**: dates leave the graph; ADR 0002 keeps them
  there.
- **Standard `ValueLteEnforcer` for the cap**: workable, but the cap is per quest and sits
  better with the use flag in one place.

## Consequences

- Each delegated vote reads about a dozen vault views; each first use writes one slot.
- Before mainnet: check that vault 1155 refuses a deposit to a receiver that has not approved
  the sender, which is what stops a stranger's voting account depositing in someone else's name.
