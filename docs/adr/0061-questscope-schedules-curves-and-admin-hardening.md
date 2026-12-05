# 0061 - QuestScope: past starts allowed, admin not renounceable, schedules bound to the collection, delegates on the default curve

**Status:** Accepted
**Date:** 2026-12-05
**Amends:** 0060 (constructor, renounceOwnership); extends 0043, 0049 (setSchedule refusals)
**Triggered by:** user answers to the open questions Q1-Q4 of Task A (contract-reviewer pass on
`feat/quest-scope-mvp`)

## Context

The MVP `QuestScope` (ADR 0048, 0049, 0060) left four points open: whether `setSchedule` may
name a start already past; whether the inherited `renounceOwnership` stays; whether `setSchedule`
accepts a zero quest id or a quest outside the collection; and whether a delegate may deposit on
any bonding curve, including one the app does not count (it reads one curve, the vault's default).

## Decision

1. **Past starts stay allowed.** `setSchedule` accepts a start already past, on a first write and
   on a rewrite made before the stored start. The delegation window then opens as soon as
   `start + DELEGATION_DELAY` is reached, which may be immediately. Rewrites after the stored
   start still revert `ScheduleLocked` (ADR 0049).
2. **The admin role cannot be renounced.** `renounceOwnership` is overridden to revert
   `RenounceDisabled()`. The role is still transferable in two steps (`Ownable2Step`).
3. **Schedules only for quests of the collection.** `setSchedule` reverts `ZeroQuestId()` on a
   zero id and `QuestNotInCollection(questId, COLLECTION_ID)` unless `(quest, best of,
   collection)` exists, read live with `calculateTripleId` and `isTermCreated`. The collection
   is a new immutable constructor argument, `COLLECTION_ID`:
   `constructor(multiVault, bestOfId, collectionId, delegationDelay, admin)`, zero refused with
   `ZeroTermId()`. The deploy script reads it from `COLLECTION_TERM_ID` and checks it is an atom.
   The terms keep ADR 0048's encoding `(wallet, collectionId)`, and `beforeHook` keeps using
   `terms.collectionId` for its per-execution collection check, unchanged: it is not compared to
   `COLLECTION_ID`.
4. **Delegated deposits use the default curve.** On a delegated execution, the curve id paired
   with each term id (`deposit`, and every entry of `depositBatch`) must equal the vault's
   default curve, read live from `getBondingCurveConfig()` (MultiVault v1.1.0; the registry on
   13579 holds curves 1 and 2, default 1, read with `cast` at block 9,537,405). Otherwise it
   reverts `CurveNotDefault(curveId, defaultCurveId)`. Owner executions are not restricted.

## Alternatives considered

- **Q1: refuse `start < block.timestamp`** - prevents opening a window at once, but blocks
  scheduling a quest that has already started; the user kept the current behaviour.
- **Q3: the collection as a `setSchedule` parameter checked against an immutable** - the
  immutable is needed either way; the extra parameter adds ABI surface and a mismatch error for
  no gain. The immutable alone is simpler.
- **Q3: require `terms.collectionId == COLLECTION_ID` in `beforeHook`** - one more check and
  error on every execution. Without it, a delegated cast still needs a schedule, which only
  quests of `COLLECTION_ID` can have, and the quest must also be in `terms.collectionId`; the
  owner's own executions keep the collection they signed. Not needed for the MVP.
- **Q4: a curve fixed at deployment** - would drift from the vault if governance changes the
  default; the live read follows it.

## Consequences

**Positive:**
- The admin key cannot be thrown away by mistake; a schedule cannot target a stray id.
- A delegate cannot spend a voice on a curve the standings do not count.

**Negative:**
- A deployment is bound to one collection; another collection needs another `QuestScope`.
- An admin can still open a delegation window at once by naming a past start (accepted).
- One more vault read per delegated execution and two per `setSchedule`.

**Neutral (worth knowing):**
- The constructor ABI changed: Task B and the deploy step pass the collection id.
- If governance changes the default curve, delegated casts follow it at once.

## References

- Spec: `spec-liquid-voting.md` ch. 3 (G6) and 5.5 (rule 4, the `setSchedule` paragraph), updated with this ADR
- Code: `contracts/src/QuestScope.sol`, `contracts/script/DeployQuestScope.s.sol`
- Related ADR: 0043, 0046, 0048, 0049, 0060
