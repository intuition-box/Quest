# 0013 — Every voted quest belongs to the collection

**Status:** Accepted
**Date:** 2026-12-06
**Details:** `spec/plan/quest-delegation.md`

## Context

ADR 0005 fixes the collection atom id at deployment but lists no check that reads it: the
domain check (ADR 0004) compares the quest with the signed `domainId`, which may be the
collection or one quest. With a one-quest domain, nothing would tie the quest to Intuition.box
Quest.

## Decision

Check 3 of every execution, owner or delegated, first requires `(quest, best of, collection)` to
exist (`QuestNotInCollection` otherwise), then applies ADR 0004's domain rule. When the domain is
the collection, the first read is the domain check and no second read is made.

## Alternatives considered

- **Use the collection id only to refuse domains that are not the collection or one of its
  quests**: the domain rule of ADR 0004 is generic on purpose (topic domains later).
- **Leave the immutable unused**: it would be a deployment parameter with no effect.

## Consequences

- A quest proposal not claimed as `(quest, best of, Intuition.box Quest)` cannot be voted
  through any Quest delegation, the self-delegation included; the app only lists claimed quests.
- One more vault read per vote on a one-quest domain.
