# 0008 — `QuestVoteEnforcer` atom ids on testnet, read where the app reads them

**Status:** Accepted
**Date:** 2026-12-06
**Details:** `spec/plan/quest-delegation.md`

## Context

ADR 0005 fixes four atom ids in `QuestVoteEnforcer` at deployment: the collection, `best of`,
`starts_on` and `ends_on`. The app never hard-codes term ids: it resolves each by label at
runtime (`apps/quest/app/consts/general.ts`: `QUEST_COLLECTION`, `BEST_OF`, `META.startsOn`,
`META.endsOn`) through `findCanonicalAtomByLabel` (`lib/intuition/atoms.ts`), which queries
`GetAtomsByLabel` (`lib/intuition/queries.ts`) on the GraphQL endpoint of
`lib/intuition/network.ts` and keeps the first atom that is not a `TextObject`, ordered by use as
predicate, then as object. A contract cannot resolve labels, so the ids must be read once and
pinned.

## Decision

The testnet ids are the ones the app's own resolution returns. Read on 2026-12-06 at 02:27 UTC
with the app's query (`atoms(where: {label: {_eq: $label}}, order_by: [{as_predicate_triples_aggregate:
{count: desc}}, {as_object_triples_aggregate: {count: desc}}])`) on
`https://testnet.intuition.sh/v1/graphql`; each label matched exactly one atom, so no choice was
needed. Each id was then checked on chain 13579 against vault
`0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91` at block 9,557,793: `calculateAtomId(data)` returns
it, and `isTermCreated` and `isAtom` are true.

| Label | term_id | Atom data | Created (block) |
| --- | --- | --- | --- |
| `Intuition.box Quest` | `0xae2a10b4b578a90f843ca9b13ec2d6ee5471e0d67d9290852717e60ecab68659` | `ipfs://bafkreiatla64qyodt7o2ytaq6zmzq63nt7hs4kd5cenqsjzxdhvxqtzgqy` | 9,519,040 |
| `best of` | `0xda00c8b305eda3350956f78c2d14b6cd7d794cadac6d2bb23d4d425abf002313` | `ipfs://bafkreifwfwm2kt5x7ov5w7udfld2g43abxthpypjfwzhwweiuhnve6eqkm` | 9,519,040 |
| `starts_on` | `0x2cb1ffb607e726d6e4b375acc63c114b6b9f84d8eae1a2da64cfa6d5de308d5c` | `ipfs://bafkreigtwdjihhvhoebrtygizsm5exygk3uue74l5jrp6vponnvl54d36q` | 9,507,071 |
| `ends_on` | `0xe8fc2097d0de4dbc436cd0a1a3e89e9e7da875cf9d86c99a5ced86b15f5477d6` | `ipfs://bafkreid6m2lliwie655g756ea67r4jmslg3wdjuvrwftvdwgjgb6y2yiny` | 9,507,071 |

The deploy script takes them from the environment (`contracts/.env.example` lists these values
for 13579) and refuses any that is not an atom on the target vault. The fork suite pins the same
ids and checks each against `calculateAtomId(data)` in its setup. Mainnet ids are read the same
way before the mainnet deployment, in a new ADR.

## Alternatives considered

- **Resolve the labels in the deploy script**: Solidity scripts cannot query GraphQL, and the
  label ordering is the app's convention, not the chain's.
- **Hard-code the ids in the contract**: one contract per chain, and the ids could not be checked
  at deployment.

## Consequences

- If the app's resolution ever picks a different atom for a label (a new atom overtakes it in
  use), the enforcer keeps the pinned one and the app's schedule triples stop counting for
  delegates. The app should resolve these four ids from the deployment, not by label, once
  step 3 writes timestamp atoms.
