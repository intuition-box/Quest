# 0017 - QuestScope reads the phase from deployment-fixed ids, locks in `beforeHook`, and counts once per execution

**Status:** Proposed (taken in task B; follows ADR 0003 and 0008, both Proposed; lock stages per ADR 0023; counters per ADR 0025, 0026, 0027)
**Date:** 2026-12-05
**Triggered by:** task B (spec ch. 5.4, 5.5): how the caveat finds the phase and when it writes the lock

## Context

ADR 0008 makes the phase the phase triple `(quest, <phase predicate>, <phase atom>)` the
verifier holds shares on, with the predicate and atom ids "fixed and set once, in the caveat's
deployment". Their names are pending (spec Q4), so no term_id exists yet. ADR 0003 keys the lock
by `(DelegationManager, quest, wallet)`. The framework calls `beforeHook` once per link of a
chain (leaf to root), all links with the same redeemer and execution, then executes, then calls
`afterHook` once per link (root to leaf); one `redeemDelegations` runs its executions one after
the other, each with its own before, call and after. If anything reverts, the whole
transaction reverts. ADR 0025, 0026 and 0027 add two counters keyed by wallet, not by
delegation: a share count per `(DelegationManager, quest, wallet, term, curve)` and a net
amount per `(DelegationManager, quest, wallet)`. Solc 0.8.23 has no transient storage. Spec ch. 5.4 lets phase 3 be voted only by jury members on their own voice;
`QuestScope` holds no jury list (Q5).

## Decision

- The `best of` predicate, the phase predicate and the three phase atoms are constructor
  immutables. Zero ids, duplicate phase atoms, and a phase predicate or phase atom equal to
  `best of` (or a phase atom equal to the predicate) revert at deployment. The deployment script
  reads all five from the environment; none is in code.
- Shares are read on the vault's default curve, from `getBondingCurveConfig()` at each call.
- The phase is the one phase triple of the quest the verifier holds shares on. None reverts
  `NoActivePhase`; more than one reverts `AmbiguousPhase`. Phase 1 and phase 3 require
  `redeemer == wallet`; phase 2 accepts any redeemer the `DelegationManager` let through.
  Phase 3 is not restricted to a jury (Q5 open). A delegate holder edits a split both ways
  within the counters below (ADR 0025, 0026).
- The lock is taken in `beforeHook`, after every other check, and is keyed by
  `(DelegationManager, quest, wallet, stage)`. Following ADR 0023, phases 1 and 2 write the
  `Voting` stage and phase 3 the `Deliberation` stage, which starts empty. No holder in the
  stage means the redeemer takes it and `VoiceLocked(manager, quest, wallet, stage, holder)` is
  emitted; a different holder reverts `VoiceHeldByAnother(quest, wallet, stage, holder)`. Every
  link re-checks it; the first link takes it, the others find their own redeemer. Nothing ever
  clears either stage. Since phase 3 admits only the owner, the deliberation lock is always the
  owner's; the voting lock stays with its phase-2 holder.
- **Who counts.** An execution is delegated when `redeemer != wallet`; the owner's own moves
  never touch the counters (except the cap below) and are never bounded by them.
- **Once per execution.** Every link runs `QuestScope` on the same execution, so the counters
  move once per execution, not once per link. The first link's `beforeHook` opens the
  execution in storage under `(DelegationManager, wallet)`: `keccak256(redeemer,
  executionCalldata)`, a count of links, and for redemptions the wallet's native balance. Later
  links join it (the count grows); each `afterHook` leaves it (the count falls); the last one
  settles and deletes it. A `beforeHook` for another execution on the same wallet while one is
  open, or an `afterHook` with none open, reverts `ExecutionMismatch`: two snapshots never
  cross. The first `afterHook` marks the execution as settling; a join after that reverts
  `NestedExecution`. Every `beforeHook` of a chain runs before its first `afterHook`, so a join
  that late can only come from an identical execution (same redeemer, same calldata) nested by a
  re-entering caveat or redeemer: it would otherwise only join and leave, skipping checks 7 and 8
  (security review finding 22). A nested execution started from a `beforeHook` settles before the
  outer chain's remaining `beforeHook`s, among them the owner-signed root's QuestScope, whose join
  then reverts; one started from an `afterHook` meets the settling flag at once. One started
  from `beforeAllHook` or `afterAllHook` finds no open execution and is checked in full. The rule does not depend on which link is the root: a redeemer cannot prove that on
  chain without trusting the delegator's code, and a link added with QuestScope only joins and
  leaves the open execution.
- **Delegated deposit.** First link: the net grows by the execution's value; the wallet's shares
  on each term are snapshotted (plus one, so 0 means none). Every link with a non-zero budget
  then reverts `BudgetExceeded` if the net is above it (ADR 0026). Last link: each term's count
  grows by the shares the wallet gained; a term repeated in a batch is credited once, by its
  first occurrence.
- **Delegated redemption.** First link, before the call: per term, the count is capped to the
  wallet's current shares (a direct sale on the vault, ADR 0027), then the shares burned must
  not exceed it (`RedemptionExceedsDelegatedShares`), and it decreases by them; a repeated term
  is checked against what its earlier occurrence left. Last link: the net decreases by the
  wallet's native balance increase since the first link (ADR 0020: the vault pays the wallet),
  floored at zero so a gain never widens the budget. Gas is bought before and refunded after
  the whole transaction, so it never moves the wallet's balance between the hooks, whoever
  the redeemer is.
- **Owner redemption** (ADR 0027): each `afterHook` caps each redeemed term's count to the
  shares the wallet has left; the cap is idempotent across links.
- Every write to a counter emits `DelegatedSharesSet` or `DelegatedNetSet`.

## Alternatives considered

- **Phase ids in the terms** - every delegation would carry five more words, and a change of
  phase atoms would need every user to re-sign.
- **Lock in `afterHook`** - the same outcome on success, but a delegate's execution would run
  before the lock is checked.
- **One lock through every phase** - a delegate who took a jury member's voice in phase 2
  would hold its deliberation; rejected by ADR 0023.
- **Clearing the voting lock when phase 3 opens** - needs a write the caveat cannot trigger
  at a phase change; a second stage key does the same without one.
- **Count only on the root link** (`_delegator` is the wallet's voting account) - the caveat
  cannot tell the root from inside a hook without calling the delegator (`owner()`), whose code
  a redeemer may control on its own links; the open-execution count needs no such trust.
- **Snapshot keyed by delegation hash** - each link has its own hash, so every link would
  count; keyed by wallet, the counters must be shared across links anyway.
- **Shares burned measured by a before/after diff** - the calldata already names them exactly,
  so the bound is checked before the call and costs no snapshot.
- **A signed (negative) net** - a delegate's redemption gain would widen the budget beyond
  1 TRUST of fresh TRUST; the floor at zero keeps the budget a hard limit.

## Consequences

**Positive:**
- Deployment parameters are read from the environment and checked; nothing invented.
- A failed execution leaves no lock behind (the transaction reverts).

**Negative:**
- A new phase vocabulary needs a new `QuestScope` and re-signed delegations.
- Two lock slots per voice and quest at most, one per stage; one more cold write when the
  owner first deliberates.
- A delegated execution writes the open-execution slots and, for deposits, one snapshot per
  term, all cleared in the same transaction (refunded in part); the counters add one slot per
  voice and quest and one per term and curve.
- A delegated execution nested inside another on the same wallet reverts: `ExecutionMismatch`
  if it differs, `NestedExecution` if it is identical. Code that can run there: the wallet's on
  a redemption payout, and any enforcer on a link the redeemer's side signed.
- The bookkeeping writes (open execution, snapshots) emit no event (ADR 0018).

**Neutral (worth knowing):**
- Up to three `getShares` reads for the phase, one for the quest and one per entry, per link.

## References

- Spec: `spec-liquid-voting.md` ch. 5.4, 5.5, 5.6, Q4, Q5
- Related ADR: 0003, 0006, 0008, 0018, 0020, 0023, 0024, 0025, 0026, 0027
