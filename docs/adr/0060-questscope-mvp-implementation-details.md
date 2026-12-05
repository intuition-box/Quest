# 0060 - QuestScope MVP implementation details: types, sentinels, checks, getters

**Status:** Accepted
**Date:** 2026-12-05
**Triggered by:** Task A of the MVP plan (rework `QuestScope` to ADR 0048 and 0049)

## Context

ADRs 0042, 0043, 0048 and 0049 fix what `QuestScope` checks and stores, but leave the encoding
of the schedule, the constructor checks, the getter names and the order of the checks to the
implementation. The app (Task B) reads the getters and decodes the errors, so the choices must be
written down once.

## Decision

- **Schedule types.** `setSchedule(bytes32 questId, uint64 start, uint64 end)`, stored as one
  `Schedule {uint64 start; uint64 end}` slot, so a delegated cast reads the schedule with one
  `SLOAD`. `DELEGATION_DELAY` is a `uint64` immutable. Window arithmetic is done in `uint256`,
  so `start + DELEGATION_DELAY` cannot overflow.
- **"Unscheduled" is `end == 0`.** `setSchedule` refuses `end <= start + DELEGATION_DELAY`, so a
  written schedule always has `end > 0`; `start == 0` stays a valid value.
- **Constructor checks.** `ZeroAddress` for the MultiVault, `ZeroTermId` for `best of`,
  `ZeroDelay` for a zero delay (the window would open at the start, contradicting the order of
  ch. 5.4); a zero admin is refused by OpenZeppelin's `Ownable` (`OwnableInvalidOwner`). The
  contract does not check that the vault has code or that `best of` is an atom: the deploy script
  does, on the target chain.
- **Getters.** `schedule(questId) returns (uint64 start, uint64 end)` (zeros when unscheduled)
  and `castFlag(delegationManager, questId, wallet) returns (bool)`. The window opens at
  `start + DELEGATION_DELAY()` and closes at `end`, both included.
- **Check order.** Call shape (mode, terms length, target, selector, receiver, term count, args
  length), then a delegated redemption is refused (`DelegateCannotRedeem`), then entries, then
  the collection triple, then, delegated only, the schedule and the flag. The flag is written in
  `beforeHook`, after every external read; `afterHook` is the framework's no-op.
- **Batches.** For `depositBatch` and `redeemBatch` only the receiver and `termIds` are decoded.
  Whatever array lengths the vault accepts, every term it can touch is in `termIds`, which the
  entry check covers; the caveat no longer compares array lengths.
- **Admin.** OpenZeppelin 5.0.2 `Ownable2Step`, from the Delegation Framework v1.3.0 dependency
  (`pragma ^0.8.20`, compiles under 0.8.23); no new dependency. `renounceOwnership` is inherited
  unchanged (see the open question in the task report).

## Alternatives considered

- **`uint256` timestamps** - simpler ABI, two storage slots and two `SLOAD`s per delegated cast.
- **A separate `scheduled` boolean** - one more field to keep in sync with no gain over `end == 0`.
- **Checking the vault's code in the constructor** - duplicates the deploy script's check.

## Consequences

**Positive:**
- The app reads one getter per quest and per voice; errors carry the values it needs to explain a
  refusal (window bounds, the stored start).

**Negative:**
- The ABI uses `uint64` for times; the app passes `bigint` values below 2^64.

**Neutral (worth knowing):**
- A redemption with mismatched batch arrays is refused by the vault, not the caveat.

## References

- Spec: `spec-liquid-voting.md` ch. 5.4, 5.5
- Code: `contracts/src/QuestScope.sol`, `contracts/test/QuestScope.t.sol`
- Related ADR: 0042, 0043, 0048, 0049
