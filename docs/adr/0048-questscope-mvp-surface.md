# 0048 - QuestScope MVP surface: terms, delegated redemptions refused, events

**Status:** Accepted
**Date:** 2026-12-05
**Supersedes:** 0016 (terms with `verifier` and `budget`, `QuestScope` on every link), 0017
(phases, lock, counters), 0018 (execution bookkeeping)
**Triggered by:** task-verifier on ADRs 0041-0047; user answer the same evening (refuse delegated
redemptions in the contract)

## Context

ADRs 0041-0047 reshape `QuestScope`, but the encoding and rule ADRs written for the previous
contract (0016-0018) still describe four-field terms, a caveat on every link, phases, a lock,
counters and execution bookkeeping. `AllowedMethods` keeps delegates to deposits only on the
delegations the app builds; a wallet could still sign, outside the app, a sub-delegation of its
self-delegation that keeps `redeem`.

## Decision

- Terms: `abi.encode(address wallet, bytes32 collectionId)`. Args:
  `abi.encode(bytes32 questId, bytes32[] entryIds)`, one entry per term id, bounded by
  `MAX_TERMS_PER_CALL`.
- `QuestScope` sits on the self-delegation and voice delegations, not on relays (ADR 0046).
- A delegated execution (redeemer other than `wallet`) calling `redeem` or `redeemBatch`
  reverts, whatever the other caveats allow.
- Events: `ScheduleSet(questId, start, end)` and
  `VoiceCast(delegationManager, questId, wallet, redeemer)` the first time the cast flag is set.
- No execution bookkeeping, counters, lock stages or phase reads remain.

## Alternatives considered

- **Rely on `AllowedMethods` alone** - the rule "a delegate never withdraws" would hold only for
  delegations the app builds.

## Consequences

**Positive:**
- G4 is a contract invariant, pinned by a Foundry test.
- `VoiceCast` lets the resolution script and the app list who cast a voice first.

**Negative:**
- None beyond one selector check per delegated execution.

## References

- Spec: `spec-liquid-voting.md` ch. 5.5
- Related ADR: 0016, 0017, 0018, 0041, 0042, 0046
