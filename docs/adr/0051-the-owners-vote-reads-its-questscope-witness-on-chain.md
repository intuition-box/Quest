# 0051 - The owner's vote reads its QuestScope witness on chain

**Status:** Accepted
**Date:** 2026-12-05
**Triggered by:** step 3 (task B of the MVP plan); ADR 0046 (the self-delegation carries
`QuestScope`), ADR 0048 (args `abi.encode(questId, entryIds)`)

## Context

Once `QuestScope` is deployed, the self-delegation carries it (ADR 0046) and every vote must
hand the caveat, per execution, the quest and the entry atom behind each term id (ADR 0048). The
vote screen gives the voting-account hook term ids and amounts only (`VoteRequest`); changing the
screen to pass the quest and entries is UI work, outside this task. The MultiVault knows the
atoms behind a term: on a 13579 fork, `triple(id)` returned the same `(subject, predicate,
object)` for a triple and for its counter-triple, and zeros for an id that is no triple
(checked 2026-12-05 with `cast call` on an anvil fork, port 8612).

## Decision

- `readQuestScopeWitness(client, { multivault, termIds })` reads `triple(id)` for each term id
  and returns the quest (the object) and the entry behind each term (the subject), or a typed
  refusal: `empty`, `not-a-triple`, `mixed-quests` (one vote's args name one quest). It checks
  nothing `QuestScope` checks itself (the predicate, the collection).
- `useVotingAccount` changes only at its seam with the chain's `QuestScope` config (ADR 0033):
  `sign` adds `QuestScope` to the self-delegation; a stored self-delegation without it is stale
  and the wallet signs again (ADR 0034); `vote` builds the same one-voice call through
  `buildVotesCall` with the witness. While `QuestScope` is not deployed, every path is the
  step 1 code, unchanged. A manifest that does not validate stops `sign` and `vote` with its
  reason rather than signing without the caveat.

## Alternatives considered

- **The vote screen passes the quest and entries** - no extra reads, but a change to the
  screen's props and the route, outside the services task; the on-chain read also cannot
  disagree with what the caveat will check.
- **Read entries from the indexer** - one more network dependency, and an indexer lag would
  make a fresh entry unvotable.

## Consequences

**Positive:**
- The vote screen needs no change for the owner's vote to pass `QuestScope`.

**Negative:**
- One `triple` read per term id before each vote, once `QuestScope` is deployed.
- Every wallet signs its self-delegation again when `QuestScope` lands on its chain.

## References

- Spec: `spec-liquid-voting.md` ch. 5.2, 5.5
- Code: `apps/quest/app/lib/delegation/quest-scope.ts`, `lib/hooks/useVotingAccount.ts`
- Related ADR: 0013, 0014, 0033, 0034, 0035, 0046, 0048
