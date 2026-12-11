# 0014 — Distribution and discovery

**Status:** Accepted; "Who publishes" and "Discovery" amended by 0027 (the Quest publisher)
**Date:** 2026-12-06
**Details:** `spec/plan/quest-delegation.md` "Delegations", open point 1, step 4; `apps/quest/app/lib/delegation/quest-vote-enforcer.ts`, `deployments.ts`, `publication.ts`, `published-delegations.ts`

## Context

The delegation services sign `QuestVoteEnforcer` into every delegation and read its use flags,
so they need its address on each chain and the four atom ids it pins (ADR 0008). The security
rules ask for one JSON manifest per chain, the single source for tests, app and script. ADR 0004
publishes a signed delegation on IPFS as `(delegation, <delegates to>, delegate)`, where the
delegate finds it by GraphQL and verifies it before use; the predicate's name is open point 1 of
the plan, for Jeremie. A wallet may hold several delegations at once.

## Decision

### The per-chain manifest

- The manifest of chain `<chainId>` is `apps/quest/deployments/<chainId>.json`, inside the app
  so the Docker build ships it; the resolution script reads the same file.
- The app reads these fields, validated with zod; other fields (deploy block, owner, admins) are
  allowed and ignored:

  | Field | Type |
  | --- | --- |
  | `chainId` | positive integer, equal to the file's chain |
  | `multivault` | non-zero address, equal to the app's vault for the chain |
  | `questVoteEnforcer` | non-zero address |
  | `collectionId`, `bestOfId`, `startsOnId`, `endsOnId` | non-zero 32-byte term ids |

- A chain without a file is `{ kind: 'not-deployed' }`; a file that fails the schema, names
  another chain or another vault is `{ kind: 'invalid', reason }`. Both are values the app
  shows; nothing throws and no address is invented.
- The step 2 deployment writes the manifest; the deploy script is unchanged here.
- The window offsets (3 days, 1 day, ADR 0008) are app constants, checked against the deployed
  enforcer by the fork test, not manifest fields.

### Publication

- **Payload.** A pinned Thing: `name` `Quest delegation <hash>` or `Quest relay <hash>`, empty
  `image` and `url`, and as `description` the JSON
  `{ type: "quest-delegation", version: 1, chainId, delegation }`, without its args (the
  redeemer's) and its hash (recomputed on read). Anything else reads as unreadable.
- **Triple.** Subject: the Thing's atom (`ipfs://…`). Predicate: the atom labelled
  `delegates to`, resolved at runtime like the app's other predicates (a structured atom with
  the exact label, most used first); none is `predicate-missing`, and nothing is published. The
  label is a placeholder until open point 1 is settled. Object: the delegate's account atom,
  its data the checksummed address. Missing atoms and the triple are created at the costs read
  on chain; existing ones are reused.
- **Who publishes.** The signer: the owner's wallet for a delegation (the wallet its
  `QuestVoteEnforcer` terms name), the carrier's wallet for a relay. A publication by anyone
  else is reported `not-published-by-signer` and never used.
- **Discovery.** The chains a wallet carries are the publications to its account atom, each
  relay's chain rebuilt from its parents' publications (8 links at most), every chain then
  verified on chain (ADR 0012 shape, root = the owner's derived voting account, every
  signature, no link disabled). What a wallet published is listed by creator. Reads stop at 250
  rows per query and 1,000 for the cycle graph.
- **No fallback flag.** Every published delegation stands on its own until it is revoked or
  expires; none supersedes another. Naming a delegate at onboarding is a delegation with the
  collection domain.

## Alternatives considered

- **Environment variables for the address**: build-time, invisible to the script.
- **Read the atom ids from the enforcer at runtime**: one more round of reads per page, and an
  RPC for the script, for ids the deployment already knows.
- **A "current" fallback delegation that supersedes older ones**: the plan lets a wallet
  delegate to several people at once and gives no rule for "current".
- **Delegations off-graph (local storage only)**: the delegate could not find them.
- **Trust the indexer's payload**: anyone can publish any JSON; only chain checks decide.

## Consequences

- Until the step 2 deployment writes `13579.json`, the delegation services report
  `not-deployed`; owners still vote directly.
- A redeployment is a one-file change, reviewed like code.
- Publishing costs up to two transactions (atoms, triple) after the signature.
- Until Jeremie names the predicate, a testnet atom `delegates to` must exist for publication to
  work; the app does not create it.
- A delegation published by a third party is visible but never used.
