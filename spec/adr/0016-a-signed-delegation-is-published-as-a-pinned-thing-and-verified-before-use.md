# 0016 — A signed delegation is published as a pinned Thing and verified before use

**Status:** Accepted
**Date:** 2026-12-06
**Details:** `spec/plan/quest-delegation.md` "Delegations", open point 1; `apps/quest/app/lib/delegation/publication.ts`, `published-delegations.ts`

## Context

ADR 0004 publishes a signed delegation on IPFS as `(delegation, <delegates to>, delegate)`, where
the delegate finds it by GraphQL and verifies it before use. It leaves the payload, the atoms,
who may publish, and what verification covers to the implementation. The predicate's name is
open point 1 of the plan, for Jérémy. The PR #17 series added a "fallback" flag and replaced an
owner's older fallback by the newer one; the plan lets a wallet hold several delegations at
once and has no such notion.

## Decision

- **Payload.** A pinned Thing: `name` `Quest delegation <hash>` or `Quest relay <hash>`, empty
  `image` and `url`, and as `description` the JSON
  `{ type: "quest-delegation", version: 1, chainId, delegation }`, the delegation without its
  args (the redeemer's) and without its hash (recomputed on read). Anything else reads as
  unreadable.
- **Triple.** Subject: the Thing's atom (`ipfs://…`). Predicate: the atom labelled
  `delegates to`, resolved at runtime like the app's other predicates (a structured atom with
  the exact label, most used first); none is `predicate-missing`, and nothing is published.
  The label is a placeholder until open point 1 is settled. Object: the delegate's account atom,
  its data the checksummed address, as the app's membership claims use. Missing atoms and the
  triple are created at the costs read on chain; existing ones are reused.
- **Who publishes.** The signer: the owner's wallet for a delegation (the wallet its
  `QuestVoteEnforcer` terms name), the carrier's wallet for a relay. A publication by anyone
  else is reported `not-published-by-signer` and never used.
- **Discovery.** The chains a wallet carries are the publications to its account atom, each
  relay's chain rebuilt from its parents' publications (8 links at most), every chain then
  verified on chain (ADR 0013 shape, root = the owner's derived voting account, every
  signature, no link disabled). What a wallet published is listed by creator. Reads stop at 250
  rows per query and 1,000 for the cycle graph.
- **No fallback flag.** Every published delegation stands on its own until it is revoked or
  expires; none supersedes another. Naming a delegate at onboarding is just a delegation with
  the collection domain.

## Alternatives considered

- **Keep the PR #17 fallback and its supersession**: the plan has a wallet delegate to several
  people at once; a "current" delegation would need a rule the spec does not give.
- **Store delegations off-graph (local storage only)**: the delegate could not find them.
- **Trust the indexer's payload**: anyone can publish any JSON; only chain checks decide.

## Consequences

- Publishing costs up to two transactions (atoms, triple) after the signature.
- Until Jérémy names the predicate, a testnet atom `delegates to` must exist for publication to
  work; the app does not create the predicate.
- A delegation published by a third party is visible but never used.
