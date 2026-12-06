# 0014 — Admin list and deployment parameters of `QuestVoteEnforcer`

**Status:** Accepted
**Date:** 2026-12-06
**Details:** `spec/plan/quest-delegation.md`

## Context

ADR 0005: the admin list is kept by an `Ownable2Step` owner (the co-founder's wallet),
`renounceOwnership` reverts, every change emits an event. The plan has test account 1 deploy
and be a listed admin. The list's shape, its initial content and how deployment values are
supplied were left open.

## Decision

- `setAdmin(address admin, bool listed)`, owner only, emits `AdminSet(admin, listed)`; it refuses
  the zero address (`ZeroAddress`) and a call that changes nothing (`AdminUnchanged`), so every
  event is a real change. `isAdmin(address)` reads the list; off-chain readers rebuild it from
  the events.
- The constructor takes the owner and up to 16 initial admins (`MAX_INITIAL_ADMINS`), listing
  each through the same path (same checks, same event). The owner need not be an admin.
- The other parameters go in one `Config` struct: MultiVault, the four atom ids (none zero),
  `DELEGATE_OPENS`, `DELEGATE_CLOSES`.
- `script/DeployQuestVoteEnforcer.s.sol` reads every value from the environment and stops when
  one is missing; it refuses a chain other than `EXPECTED_CHAIN_ID`, a vault without code, any
  id that is not an atom on that vault, and on chain 1155 any offsets other than 3 days / 1 day
  (ADR 0009). It never runs a broadcast from tests.

## Alternatives considered

- **`addAdmin` / `removeAdmin`**: two functions for one bit.
- **An enumerable list**: needs storage and an unbounded view; events suffice.
- **No initial admins, the owner lists them after deployment**: one more transaction signed by
  the co-founder before any test.

## Consequences

- Delisting an admin withdraws the authority of every schedule triple it holds from the next
  vote on; a schedule stays valid while any listed admin holds it and is named in the args.
