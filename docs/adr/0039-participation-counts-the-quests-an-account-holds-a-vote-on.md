# 0039 - Participation counts the quests an account holds a vote on

**Status:** Proposed
**Date:** 2026-12-05
**Triggered by:** step 3; spec ch. 5.1 step 5, CONTEXT.md (participation), ADR 0031, ADR 0047.
Ported from branch `feat/voice-delegation` to the MVP design (ADRs 0041-0049)

## Context

This ADR was first written on `feat/voice-delegation`, which was never merged, when suggestions
were ranked by participation alone (ADR 0031). This version keeps its number and adds the order
of ADR 0047: approved members first, then participation.

The fallback step suggests delegates "from participation (number of quests voted)" (spec
ch. 5.1), in the existing `AccountPicker` (ADR 0031). The glossary reads participation "from its
positions on quest lists and entries". A vote is a FOR or AGAINST stake on an entry's
`(entry, best of, quest)` triple; the indexer keeps an account's current positions, FOR on the
triple's term and AGAINST on its counter-term, both resolving to the triple.

## Decision

- An account's participation is the number of distinct quests on whose entries it holds a
  position with shares, FOR or AGAINST: positions on `(entry, best of, quest)` where `quest` is
  itself `(quest, best of, Intuition.box Quest)`. Positions on the quest list (proposals) do not
  count, as spec ch. 5.1 counts quests voted.
- Entries and quests are matched by label, as the app's own quest scope and standings match them
  (`BEST_OF`, `QUEST_COLLECTION`), the caller passing the app's constants.
- Participation suggestions are every account with a participation above zero, most quests
  first, ties by address. The read is bounded (1000 positions, newest first).
- `delegateSuggestions` merges them with the approved members (`useQuestMembers`, reused as
  is): every member first, a member who never voted included with 0 quests, then the other
  participants; each group most quests first, ties by address; each account once, compared
  checksummed; the owner asking left out. Search for any address stays the picker's job.
- `useDelegateSuggestions(owner)` is the hook the onboarding step and the Delegation page read.
  Wiring it into `AccountPicker`, which has its own suggestion list today, is a UI change left
  to the UI task.

## Alternatives considered

- **Count votes (deposits) rather than held positions** - counts a vote withdrawn since; the
  standings read held positions too.
- **Count quest proposals as well** - the glossary's "quest lists", but spec ch. 5.1 says
  quests voted; a proposal is not a vote.

## Consequences

**Positive:**
- One GraphQL read gives the whole ranking.

**Negative:**
- A voice cast by a delegate lands on the owner's wallet (spec ch. 5.1): the owner's
  participation counts it, the delegate's does not.
- An account that withdrew every stake on a quest no longer counts it.
- Past 1000 positions the oldest are not read.
- Quests and entries are matched by label, as the existing app does, while the project rule asks
  to resolve terms by `term_id`; the `best of` and collection term ids are not in the app's
  configuration yet (the collection id arrives with the `QuestScope` manifest, ADR 0033).

## References

- Spec: `spec-liquid-voting.md` ch. 5.1
- Glossary: `CONTEXT.md` (participation)
- Code: `apps/quest/app/lib/delegation/participation.ts`, `lib/hooks/useDelegateSuggestions.ts`
- Related ADR: 0001, 0031, 0033, 0047
