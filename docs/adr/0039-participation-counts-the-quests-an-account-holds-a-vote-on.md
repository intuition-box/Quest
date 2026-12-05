# 0039 - Participation counts the quests an account holds a vote on

**Status:** Proposed
**Date:** 2026-12-05
**Triggered by:** step 3; spec ch. 5.1 step 5, CONTEXT.md (participation), ADR 0031, ADR 0047.
Ported from branch `feat/voice-delegation` to the MVP design (ADRs 0041-0049)

## Context

This ADR was first written on `feat/voice-delegation`, which was never merged, when suggestions
were ranked by participation alone (ADR 0031). This version keeps its number and adds the order
of ADR 0047: approved members first, then participation. Its first port matched quests by
label; review asked for `term_id` matching (CLAUDE.md: resolve graph terms by `term_id`, never
by label), which this version records.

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
- Entries and quests are matched by `term_id`: the triple's `predicate_id` is the `best of`
  atom, and the quest's own triple has `predicate_id` `best of` and `object_id` the collection
  atom. Both ids are read on chain from the deployed `QuestScope` (`BEST_OF_ID()`,
  `COLLECTION_ID()`, `readQuestTermIds`), the ids its own checks use, so the app and the
  contract agree on what a quest is. No id is written in the app's code.
- While `QuestScope` is not deployed on the chain, the hook reads no participation and suggests
  approved members alone; delegations need `QuestScope` anyway (ADR 0046).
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
- **Match by label, as the app's quest scope and standings do** - anyone can create an atom
  labelled `best of` or `Intuition.box Quest`; a look-alike quest would count, against the
  project rule.
- **Ids from the `QuestScope` manifest** - the manifest records the collection id but not the
  `best of` id; reading both from the contract needs no new manifest field and cannot disagree
  with the contract.

## Consequences

**Positive:**
- One GraphQL read gives the whole ranking.

**Negative:**
- A voice cast by a delegate lands on the owner's wallet (spec ch. 5.1): the owner's
  participation counts it, the delegate's does not.
- An account that withdrew every stake on a quest no longer counts it.
- Past 1000 positions the oldest are not read.
- Until `QuestScope` is deployed on a chain, suggestions there are members only.
- Participation and the app's existing quest lists can differ on a look-alike quest: the lists
  still match by label (Jérémy's code, untouched).

## References

- Spec: `spec-liquid-voting.md` ch. 5.1
- Glossary: `CONTEXT.md` (participation)
- Code: `apps/quest/app/lib/delegation/participation.ts`, `lib/hooks/useDelegateSuggestions.ts`
- Related ADR: 0001, 0031, 0033, 0046, 0047, 0050
