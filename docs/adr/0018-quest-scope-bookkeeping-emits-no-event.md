# 0018 - QuestScope's per-execution bookkeeping emits no event

**Status:** Proposed (taken in task B, after the contract-reviewer pass on ADR 0025-0027)
**Date:** 2026-12-05
**Triggered by:** `contracts/SECURITY_REVIEW.md` finding 19; rule `.claude/rules/solidity.md`
("Events on every state change")

## Context

To count each execution once across the links of a chain (ADR 0017), `QuestScope` keeps two
storage records between the first `beforeHook` and the last `afterHook` of one delegated
execution: the open execution (`_openExecutions`: execution hash, link count, settling flag,
the wallet's balance) and the share snapshots of a deposit (`_shareSnapshots`). The last
`afterHook` deletes both; if anything reverts, the transaction reverts them. Solc 0.8.23, the
framework's pinned version, has no transient storage, so they live in ordinary storage. The
solidity rule asks for an event on every storage mutation.

## Decision

The open-execution and snapshot writes emit no event. Every write that outlives the
transaction does: the lock (`VoiceLocked`), the delegated share count (`DelegatedSharesSet`) and
the net amount (`DelegatedNetSet`). This is the one exception to the event rule in
`QuestScope`.

## Alternatives considered

- **An event per bookkeeping write** - up to two events per link and one per deposited term,
  for values no reader can observe after the transaction; noise for the resolution script and
  gas for every voter.
- **Transient storage (`tstore`)** - the natural fit, but it needs solc 0.8.24 or later, a
  compiler change away from the framework's 0.8.23 pin (solidity.md requires an ADR for that);
  not worth it for this alone.

## Consequences

**Positive:**
- Off-chain readers see exactly the state that persists: locks, counts, nets.

**Negative:**
- A reader of the rule must know this exception; it is recorded here and in the security
  review.

**Neutral (worth knowing):**
- The bookkeeping never outlives a transaction: written by the first `beforeHook`, deleted by
  the last `afterHook` of the same execution, or reverted with it.

## References

- Related rule: `.claude/rules/solidity.md` (events, compiler version)
- Related doc: `contracts/SECURITY_REVIEW.md` (findings 19, 21)
- Related ADR: 0017, 0025, 0026
