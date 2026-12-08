# Signals in the delegate picker

Status: brainstorm, 2026-12-08. Follows the liquid democracy review of 2026-12-08. Related:
ADR 0021 (the signal on a delegate), ADR 0015 ("My delegates"), `lib/delegation/participation.ts`
(delegate suggestions), Atlas (`atlas.box`, `intuition-box` Atlas repo,
`src/lib/attestations/definitions.ts`, `src/lib/intuition/client.ts`).

## Goal

Someone choosing a delegate sees who it is and how much power it already holds. Today the picker
lists members first, then accounts by participation, and shows the delegate's own votes on the
last 5 quests (ADR 0021). It shows neither how many voices the delegate already carries nor what
others say about it.

Two reasons:

- **Concentration.** Onboarding leads everyone to delegate to members, and only members' voices
  pick the winners. A few delegates can end up carrying most voices. Showing the count lets a
  delegator spread its choice.
- **Evidence.** Atlas users already attest to each other on the Intuition graph: trust,
  collaboration, skills. That is the reputation a delegator needs.

## What to show per delegate

1. **Voices carried**: how many owners' voices it carries now, and how many of them are members'.
2. **Trust**: how many accounts trust it, members and everyone.
3. **Governance**: how many accounts endorse its Governance skill, FOR and AGAINST.
4. The existing signal: its votes on the last 5 ended quests (ADR 0021, unchanged).

Possibly later: follows, "interacted with", "collaborates with", other skills.

## Sources

### Voices carried: Quest's own data

The live `(delegation, delegates to, delegate)` claims, verified as `findCarried` does
(`published-delegations.ts`): not revoked, not expired, chain valid. Count distinct owners; a relay
counts for its voice's owner. A member's voice is one whose owner is a member
(`useQuestMembers`).

### Atlas signals: the Intuition graph only

Decided (user, 2026-12-08): read from the Intuition graph, not from Atlas's API or database.

Atlas mints each attestation on the wallet's **account atom**
(`createAtomFromEthereumAccount`), so a delegate is matched by its address with no profile
lookup. Each signal has its own triple shape (`client.ts`, "Build triple arrays"):

| Signal | Triple | Predicate atom | How to count |
| --- | --- | --- | --- |
| I Trust | `(attester, trusts, delegate)` | `0x3a73f3b1…7c3ee9` | one triple per attester: count triples with the delegate as object where the subject holds a FOR position |
| I Interacted With | `(attester, interacted with, delegate)` | `0x6e465963…676b8a` | same |
| I Collaborate With | `(attester, collaborates with, delegate)` | `0x314e6d36…6cccdc` | same |
| I Follow | `(I, follows, delegate)`, `I` = `0x7ab197b3…cd016b` | `0xffd07650…319260` | one shared triple: count its FOR positions |
| Skill | `(delegate, is skilled in, <skill>)` | `0xe332e7d6…549103` | one shared triple: count its FOR and AGAINST positions |

Full ids are in Atlas's `definitions.ts` and `config.ts`. The Governance skill is the attribute
`governance`, minted as a pinned schema.org Thing atom.

## Limits of reading the graph only

- **Only minted attestations appear.** Atlas keeps an attestation in its database until the user
  mints it (`Attestation.mintedAt`). Counts will be lower than on atlas.box.
- **Anyone can write these triples**, not only Atlas users, and one person can hold many wallets.
  Hence two numbers: from members (admin-backed, so one per person) and from everyone.
- **A trust triple can be staked by others.** `(Max, trusts, Saulo)` counts only when Max itself
  holds a FOR position on it; a stranger staking on it does not make Max trust Saulo.
- **AGAINST exists.** Atlas stores a stance; an attester holding the counter-triple opposes. Show
  it for skills; for trust, count FOR only and decide later whether distrust is shown.

## Risks

- **A popularity signal feeds concentration.** A trust count beside each delegate pulls more
  delegations to the most trusted. Showing voices carried beside it is the counterweight;
  ordering the suggestions by trust would make it worse.
- **Buying a signal.** A trust attestation costs a small deposit. The members-only number resists
  this; the everyone number does not.

## Open points [DRAFT - input wanted]

1. **Chain.** Quest runs on testnet 13579. Atlas's local config also targets testnet; which chain
   does production atlas.box mint on? If mainnet, the testnet picker shows almost nothing until
   Quest deploys there. To check: that the predicate atoms above exist on the chain Quest reads.
2. **The Governance atom's id.** It is a pinned Thing, so its id depends on the pinned URI. Resolve
   it by label as the app resolves `best of` (ADR 0014), or read it once and pin it in the
   deployment manifest?
3. **Order of the suggestions.** Keep members first then participation, or use voices carried to
   put less-loaded delegates higher?
4. **A soft limit.** Warn when a delegate already carries more than a share of the members'
   voices (for example a quarter)? A hard cap would need the enforcer.
5. **Where it shows**: the picker row, the "My delegates" line, or a delegate page that links to
   the Atlas profile?
6. **Request budget.** One indexer query per signal for the delegates shown, cached for the
   session like the delegate signal (ADR 0019, ADR 0021).
