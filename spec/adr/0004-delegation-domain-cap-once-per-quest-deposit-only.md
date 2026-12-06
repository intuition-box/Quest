# 0004 — A delegation has a domain and a cap, is used once per quest, and only deposits

**Status:** Accepted
**Date:** 2026-12-06
**Amends:** 0001 (the scope becomes a domain; the per-quest spending ledger becomes one use per quest; delegates deposit only)
**Details:** `spec/plan/quest-delegation.md`

## Context

ADR 0001 scopes a delegation to every quest or one quest id, caps it per quest, and leaves it
to the UI to avoid voting twice for a delegator. The 2026-12-05 call added that the owner keeps
the last word and that a delegate only deposits; the quest ontology schema draws delegations as
domains and sub-domains, as Mission 10's `GraphDomainScope` does.

## Decision

- **Domain.** A delegation's scope is a domain atom: the collection (Intuition.box Quest, every
  quest) or one quest. A vote passes if its quest equals the domain or `(quest, best of, domain)`
  exists.
- **Cap per quest**, signed, chosen by the delegator. A wallet may delegate to several people,
  each with their own domain and cap.
- **Once per quest.** A delegation is used by its first redemption on a quest; later ones on that
  quest revert. A sub-delegate draws on the same use: the first of the delegate and its
  sub-delegates to vote uses it.
- **Deposit only.** A delegate deposits, never redeems. The owner deposits, redeems and re-splits
  at any time, including what a delegate placed. Nothing checks on-chain whether the owner
  already voted.
- **Chains.** A delegation names the delegate's **wallet**: receiving one needs no signature. A
  delegate re-delegates with one relay per voice it carries, signed by its wallet, the parent's
  hash as `authority`; a relay may narrow the domain and lower the cap. Revoking a voice
  (`disableDelegation`) leaves the delegate's other voices standing.
- **Expiry**, optional: the standard `TimestampEnforcer`.
- **Publication.** A signed delegation is pinned to IPFS and published as
  `(delegation, <delegates to>, delegate)`; the delegate finds it by GraphQL and verifies it
  before use.

## Alternatives considered

- **No use limit, cap accumulated per quest (ADR 0001 as written)**: a delegate could vote, see
  the owner withdraw, and vote again up to the cap.
- **Delegates may redeem what they deposited**: needs per-term counters in the enforcer, and the
  owner loses the last word.
- **A quest id or nothing (ADR 0001)**: the domain form covers both and leaves room for topic
  domains later.

## Consequences

- A delegate cannot fix their vote; the owner can.
- A domain is one more graph read per vote.
- Cycles are not blocked on-chain; the UI warns before signing one, and they are harmless: a vote
  happens only when someone redeems.
