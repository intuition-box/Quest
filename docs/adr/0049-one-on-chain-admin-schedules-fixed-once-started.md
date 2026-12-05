# 0049 - One on-chain admin; a schedule is fixed once its quest has started

**Status:** Accepted
**Date:** 2026-12-05
**Triggered by:** task-verifier on ADR 0043; user answer the same evening

## Context

`VITE_QUEST_ADMINS` is a list, but `QuestScope` has one `Ownable2Step` owner (ADR 0043). It was
also open whether the admin may rewrite a schedule, which would let it open or extend a
delegation window mid-quest.

## Decision

`QuestScope` has one admin: the co-founder's wallet from `VITE_QUEST_ADMINS`, set at deployment,
transferable with `Ownable2Step`. The app offers the on-chain scheduling step only to that
address. `setSchedule` may overwrite a schedule only while `block.timestamp < start` of the
schedule already stored; afterwards it reverts (`ScheduleLocked`).

## Alternatives considered

- **Free rewrites** - lets the admin fix mistakes mid-quest, but also move the delegation window.
- **An on-chain admin list** - matches the env list, at the cost of more code to audit.

## Consequences

**Positive:**
- Once a quest starts, its delegation window cannot move; the threat model is one key.

**Negative:**
- Other quest admins schedule quests in the app (triples) but cannot write the on-chain
  schedule; the owner must do it.
- A wrong schedule found after the start stays until the quest ends.

## References

- Spec: `spec-liquid-voting.md` ch. 5.4, 5.5
- Code: `apps/quest/app/consts/general.ts` (`QUEST_ADMINS`)
- Related ADR: 0043
