# 0012 — A relay shares its root delegation's use: the flag is keyed by each link's own hash

**Status:** Accepted
**Date:** 2026-12-06
**Details:** `spec/plan/quest-delegation.md`

## Context

ADR 0004: a delegation is used once per quest, and "a sub-delegate draws on the same use: the
first of the delegate and its sub-delegates to vote uses it". ADR 0005 keys the use flag by
`(DelegationManager, delegation hash, quest)`. A relay is a separate delegation with its own
hash, so it must be shown how one flag covers both.

Delegation Framework v1.3.0, `DelegationManager.redeemDelegations`: for each chain (leaf to root)
it computes every link's hash, then calls every caveat of every link with **that link's** hash as
`_delegationHash`, the link's delegator, and `msg.sender` as the redeemer; then executes on the
root delegator; chains of one call run one after the other, each chain's before-hooks, execution
and after-hooks in turn.

## Decision

- Every Quest delegation carries `QuestVoteEnforcer`: the self-delegation, every voice
  delegation (owner's voting account to the delegate's wallet) and every relay. Its hook writes
  the flag under the hash it is called with.
- The root link of a relay chain is the owner's voice delegation, and its hook always runs with
  the root's hash, whoever redeems. The first delegated vote on a quest, by the delegate directly
  or by any sub-delegate through any relay of it, sets `(manager, rootHash, quest)`; every later
  one, through any path, reverts `DelegationAlreadyUsed` on the root link. A relay's own flag is
  set too, under the relay's hash, and binds nothing more.
- Two chains through the same root in one `redeemDelegations` call fail the same way: the second
  chain's before-hooks run after the first chain's.

This holds as ADR 0004 states it; the fork suite pins it (a delegate votes, then its
sub-delegate through a relay reverts; the reverse; and both in one call).

## Alternatives considered

- **Key the flag by the root delegator and the domain**: two delegations from the same owner
  to two delegates would share a use, against ADR 0004 (each delegation has its own use).
- **Read the chain from `_args`**: untrusted, and the hook already gets the trusted hash.

## Consequences

- A delegation whose root does not carry `QuestVoteEnforcer` is not a Quest delegation; the
  app never signs one.
- The self-delegation's own hash is never flagged (the owner's path writes nothing). If a wallet
  relays its self-delegation to someone, that relay chain is a delegated path on the
  self-delegation's terms and shares one use per quest under the self-delegation's hash.
