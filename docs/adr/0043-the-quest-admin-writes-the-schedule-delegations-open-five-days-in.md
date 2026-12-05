# 0043 - The quest admin writes the schedule on chain; delegations open five days after the start

**Status:** Accepted
**Date:** 2026-12-05
**Supersedes:** 0004, 0008; the phase parts of 0017
**Triggered by:** call with Jérémy, 2026-12-05 (one session for the MVP, several phases in
January); user answers the same evening ("the enforcer must be timed: a delegation can be
claimed only x after the quest start"; x fixed in the contract, 5 days; the admin writes it)

## Context

ADRs 0004 and 0008 ran three phases per quest, marked by a verifier position on pinned phase
atoms. The MVP keeps one session per quest, from its `starts_on` to its `ends_on` (the admin
triples the app already writes), with an order: first everyone votes their own voice (the
community's prediction), then delegates cast the voices they carry. A contract cannot read a
date from the `starts_on` triple: its object is a pinned IPFS atom.

## Decision

`QuestScope` stores a schedule per quest, `(start, end)` in Unix seconds, written by
`setSchedule(questId, start, end)`. Only the contract's admin may call it: the quest admin
wallet (`VITE_QUEST_ADMINS`), set at deployment, transferable with `Ownable2Step`. The admin
writes it when scheduling the quest in the app, alongside the `starts_on` and `ends_on` triples:
`start` is 00:00 UTC of `starts_on`, `end` is 23:59:59 UTC of `ends_on`. A delegated execution
passes only when `start + DELEGATION_DELAY <= block.timestamp <= end`, with `DELEGATION_DELAY`
an immutable set at deployment to 5 days. The owner's self-delegation is not timed.
`setSchedule` reverts when `end <= start + DELEGATION_DELAY`, so no scheduled quest is left
without a delegation window. Each write emits `ScheduleSet`.

## Alternatives considered

- **Verifier positions on phase atoms (ADR 0008)** - one more role and one transaction per
  boundary; the MVP has one boundary.
- **One delegation per quest with the standard `TimestampEnforcer`** - no contract state, but
  every delegator re-signs every week.
- **x chosen by the admin per quest or by each delegator** - more flexible; the user chose a
  fixed delay.

## Consequences

**Positive:**
- One delegation covers every future quest; the window is enforced on chain.
- The verifier role disappears from the voting path (ADR 0044).

**Negative:**
- Scheduling a quest costs the admin one more transaction.
- Changing the delay means redeploying `QuestScope`, so every delegation is re-signed (they
  name the caveat's address).
- The app counts whole days in the visitor's timezone; the chain counts them in UTC. The
  delegation window shown to the user is read from the chain.

**Neutral (worth knowing):**
- A member's own vote is not timed: the chain cannot stop a member voting early (self-delegation
  or a direct vault deposit). Spec Q7.

## References

- Spec: `spec-liquid-voting.md` ch. 5.4, 5.5
- Code: `apps/quest/app/lib/quest/ontology.ts` (`scheduleQuest`), `consts/general.ts` (`QUEST_ADMINS`)
- Related ADR: 0004, 0008, 0017, 0044
