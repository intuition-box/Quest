# 0009 — Timestamp atoms are plain text, an exception to pinning

**Status:** Accepted
**Date:** 2026-12-06
**Details:** `spec/plan/quest-delegation.md`, "Quest window"

## Context

ADR 0002 makes each quest date an atom whose data is a unix timestamp as text, so that
`QuestVoteEnforcer` (ADR 0005) can parse it on chain. The intuition skill the app follows pins
every atom to IPFS, except CAIP-10 addresses: its data is then `ipfs://…`, which a contract
cannot read. The two rules collide on the `starts_on` and `ends_on` objects. The user decided
on 2026-12-06.

## Decision

- The objects of `(quest, starts_on, <time>)` and `(quest, ends_on, <time>)` are plain-text
  atoms: the data is the UTF-8 decimal unix time in seconds, 1 to 12 digits, nothing else
  (no sign, no space, no leading zero), e.g. `"1796688000"`. The indexer files them as
  `TextObject`, label equal to the data.
- This is the only exception to the skill's pinning rule. The `starts_on` and `ends_on`
  predicates, the reward, quests and entries stay pinned Things.
- Scheduling reuses a timestamp atom or schedule triple that already exists: ids come from
  `calculateAtomId` and `calculateTripleId`, existence from `isTermCreated`. Never by label:
  the app's label lookup skips `TextObject` atoms.
- The app and the seed script write and read the text through one module,
  `apps/quest/app/lib/quest/schedule.ts`. The reader accepts what the enforcer accepts (1 to 12
  digits, leading zeros included); the writer emits the canonical form.

## Alternatives considered

- **Pinned Thing with the timestamp as name**: the data stays `ipfs://…`; the enforcer cannot
  read it.
- **Pinned date plus a plain-text twin**: two atoms per date and two triples to keep in step.

## Consequences

- The Intuition explorer shows the dates as bare numbers; the app formats them.
- `"1796688000"` and `"01796688000"` are two atoms for one instant. Writing only the canonical
  form keeps one schedule triple per date.
