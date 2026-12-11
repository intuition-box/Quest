# 0031 — A delegation's domain is the collection (depth 0) or one quest (depth 1)

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Supersedes in part:** 0004 (the rule "the quest equals the domain or `(quest, best of, domain)` exists")
**Details:** `contracts/src/QuestVoteEnforcer.sol` (`_validateDomain`), `contracts/test/QuestVoteEnforcer.t.sol`, `apps/quest/app/lib/delegation/delegate-vote.ts` (`inDomain`)

## Context

ADR 0004 let a vote pass when its quest equals the delegation's domain, or when the triple
`(quest, best of, domain)` exists, to leave room for topic domains. Anyone can create that triple.
A delegate holding a voice scoped to quest Q could create `(Y, best of, Q)` and vote with it on any
quest Y of the collection, inside Y's window and under the cap: the scope to one quest did not hold.
Jeremie pointed at the line in his popup-free delegation brainstorm (PR #27, 2026-12-08), and
`test_RevertWhen_DelegateLinksAnotherQuestUnderTheDomain` reproduced it against the code then
deployed on 13579 (`0xc57Aa2D55c7633BbE3A7AA8596754AF122fda16D`).

Mission 10's `GraphDomainScope` closed the same hole by making every hop of the domain path carry
an attestor's stake, so a created triple alone extends nothing.

## Decision

- **Domains are a tree rooted at the collection, counted by depth.** Depth 0 is the collection:
  a delegation on it votes on every quest of the collection. Depth 1 is one quest: a delegation on
  it votes on that quest only.
- **The enforcer accepts depth 0 and depth 1 only.** A vote passes when the domain is the
  collection or equals the quest voted on; any other domain reverts `QuestNotInDomain`, whatever
  triples exist. Membership in the collection is still `(quest, best of, collection)` (ADR 0008),
  and a quest created by anyone still fails the window check, whose schedule triples must be held
  by a listed admin (ADR 0002).
- **The app's planner applies the same rule** and reports such a voice `out-of-domain` before
  the call is built.
- **Deeper levels come later, attested.** Topics between the collection and the quests (depth 2
  and below) need a path witness whose every hop carries an attestor's stake, as
  `GraphDomainScope` does; who attests is decided when topics are specified.

## Alternatives considered

- **Keep the triple check and require a listed admin's stake on it**: opens topics now, but the
  spec has no topics, and the admin would have to stake on every hop.
- **Require the delegator's own stake on each hop** (`GraphDomainScope`'s default): the voting
  account holds no positions; every delegator would stake on its domain's hops.

## Consequences

- The deployed enforcer on 13579 keeps the hole: it must be redeployed, the manifest updated, and
  every delegation signed against the old address signed again (the enforcer address is part of
  each signed caveat).
- **The redeploy is deferred** (user, 2026-12-08): it happens once, with the enforcer change of
  the delegation-account rework, so testnet delegations migrate once instead of twice. Until then
  `0xc57Aa2D55c7633BbE3A7AA8596754AF122fda16D` on 13579 keeps the escape; it holds test TRUST
  only. Nothing is deployed on 1155.
- Gas of an accepted vote is unchanged (both accepted cases returned before the triple read);
  a refused domain reverts without the two reads. The planner makes no read for the domain.
- Topic domains need a contract change and a new ADR.
