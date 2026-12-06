# 0012 — The app reads `QuestVoteEnforcer` from a per-chain manifest

**Status:** Accepted
**Date:** 2026-12-06
**Details:** `spec/plan/quest-delegation.md` step 4; `apps/quest/app/lib/delegation/quest-vote-enforcer.ts`, `deployments.ts`

## Context

The delegation services sign `QuestVoteEnforcer` into every Quest delegation and read its use
flags, so they need its address on each chain, and the four atom ids it pins (ADR 0008) to build
the args and match quests. The security rules ask for one JSON manifest per chain holding the
deployed addresses and the term ids the app relies on, the single source for tests, app and
script. The enforcer is not deployed on 13579 or 1155 yet, and its deploy script only logs the
address.

## Decision

- The manifest of chain `<chainId>` is `apps/quest/deployments/<chainId>.json`. The folder sits
  inside the app, so the Docker build ships it; the resolution script reads the same file.
- The app reads these fields, validated with zod; any other field the deployment records
  (deploy block, owner, admins) is allowed and ignored:

  | Field | Type |
  | --- | --- |
  | `chainId` | positive integer, equal to the file's chain |
  | `multivault` | non-zero address, equal to the app's vault for the chain |
  | `questVoteEnforcer` | non-zero address |
  | `collectionId`, `bestOfId`, `startsOnId`, `endsOnId` | non-zero 32-byte term ids |

- A chain without a file is `{ kind: 'not-deployed' }`; a file that fails the schema, names
  another chain or another vault is `{ kind: 'invalid', reason }`. Both are values the app
  shows; nothing throws and no address is invented.
- No manifest ships for 13579 or 1155 now. Writing it belongs to the step 2 deployment; the
  deploy script is unchanged here.
- The window offsets are not in the manifest: they are 3 days and 1 day on every chain
  (ADR 0008), constants in the app checked against the deployed enforcer by the fork test.

## Alternatives considered

- **Environment variables for the address**: build-time, invisible to the script, and one more
  thing to keep in step with the deployment.
- **Read the atom ids from the enforcer's immutables at runtime**: one more round of reads per
  page, and the script would need an RPC for ids the deployment already knows.
- **A manifest with the ids and no address before deployment**: the step 2 deployment would
  then have two writers.

## Consequences

- Until the step 2 deployment writes `13579.json`, the delegation services report
  `not-deployed` and the app keeps the step 1 vote.
- A redeployment is a one-file change, reviewed like code.
