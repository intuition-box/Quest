# Delegated voting for Quest

Status: brainstorm. The main choices are decided (`spec/adr/0001`, `0002`), open points
remain, nothing is built. Follows the liquid democracy open point in
`spec/plan/quest-rework.md`. Background: Kotsialou & Riley, AAMAS 2020 (breadth-first delegation).

## Model

- Voting = staking TRUST FOR / AGAINST a quest's entries (unchanged).
- Delegation uses ERC-7710 delegations (MetaMask Delegation Framework). A delegate votes
  for a delegator by redeeming the delegation: the delegator's TRUST is deposited, and the
  shares go to the delegator.
- A member can delegate to several people, each with their own amount.
  Example: Max gives Saulo 1 TRUST and Zet 2 TRUST.
- Delegates can sub-delegate (re-delegate) what they received. Each link's caveats all
  apply, so a sub-delegate never gets more than its delegator received.

## Two kinds of delegation

Same caveats and same enforcer; only the scope term differs.

| Kind | Scope | Expected use |
|---|---|---|
| **Long-lived** | every quest, until the delegation's expiry or revocation | most delegations: one signature for months |
| **Quest-specific** | one quest id | "for this topic I trust Saulo": domain scoping, a core value of liquid voting |

Both kinds can coexist: Max can delegate to Zet for all quests and to Saulo for quest 5 only.

## Phases (per quest)

Voting runs at the same time as submissions (7 days).

| Days | Direct votes | Delegated votes |
|---|---|---|
| 0 → 3 | yes | no (entries are still coming in) |
| 3 → 6 | yes | yes |
| last 24h | yes | no (delegators and voters adjust their votes) |

The enforcer reads each quest's dates on-chain, so the same long-lived delegation follows
every quest's own window.

## Schedule on-chain: timestamp atoms

- Scheduling writes the start and end dates as atoms whose data is a unix timestamp as text
  (`"1765152000"`), not a pinned IPFS Thing.
- The app reads both formats: older quests keep their `YYYY-MM-DD` IPFS atoms (they aren't
  eligible for delegated voting).
- A schedule triple `(quest, starts_on | ends_on, <timestamp atom>)` counts only if an admin
  holds FOR shares on it (the same rule as membership). Anyone can create a competing triple;
  it is ignored.

## `QuestVoteEnforcer` (custom caveat)

Terms (set by the delegator when signing):
- `questId`: `0x0` for long-lived, or one quest's atom id;
- `capPerQuest`: the most TRUST the delegation can spend on one quest.

Args (given by the delegate when redeeming): the quest id, its `starts_on` / `ends_on`
triple ids and their timestamp atoms.

Checks before the call:
1. The call is MultiVault `deposit` / `depositBatch` / `redeem` / `redeemBatch`, and the
   receiver is the delegator.
2. Every term is a triple `(entry, best of, quest)` (`getTriple`), for the given quest.
   If the terms set a `questId`, it must be that quest.
3. The schedule triples match `calculateTripleId(quest, starts_on | ends_on, atom)`, are
   positive triples (`getVaultType == 1`), and an admin holds shares on each (`getShares`),
   as in Liquid-Voting's `_verifyHops`.
4. The timestamps parse, and `start + 3 days ≤ now ≤ end − 1 day`.
5. What this delegation spent on this quest, plus this call's value, stays within
   `capPerQuest` (the enforcer stores spending per delegation and quest).

The enforcer stores the admin list, or one admin multisig address. Expiry and revocation
use the standard `TimestampEnforcer` and `disableDelegation`.

## Decided

- Long-lived delegations by default, quest-specific ones available.
- Timestamp atoms for quest dates.
- Fixed caps: if a delegate doesn't vote, his share stays unused (no rebalancing).
- No on-chain "delegator already voted" check. The delegate's UI suggests voting only for
  delegators without a position. The delegator may have staked more than he delegated,
  and can update his vote at any time.
- Cycles are prevented in the UI. They are harmless anyway: nothing routes votes
  automatically, a vote happens only when someone redeems.

- Cap per quest (`capPerQuest`), so a long-lived delegation doesn't run dry.

## Framework deployment (checked on-chain, 2026-12-05)

| Contract | Address | Testnet | Mainnet |
|---|---|---|---|
| DelegationManager | `0xdb9b1e94b5b69df7e401ddbede43491141047db3` | deployed | deployed |
| EntryPoint v0.7 | `0x0000000071727de22e5e9d8baf0edac6f37da032` | deployed | deployed |
| TimestampEnforcer (standard) | `0x1046bb45C8d673d4ea75321280DB34899413c069` | deployed | deployed |
| HybridDeleGator impl | `0x48dBe696A4D990079e039489bA2053B36E8FFEC4` | deployed | deployed |
| SimpleFactory | `0x69Aa2f9fe1572F1B640E1bbc512f5c3a734fc77c` | deployed | deployed |

Framework v1.3.0 at its canonical CREATE2 addresses. `@metamask/delegation-deployments`
doesn't list the Intuition chains: the app carries the addresses itself.

## Reference: `deGov/Liquid-Voting` (Mission 10)

Live on testnet (liquid-voting.dao.intuition.box). What to reuse:

- **`GraphDomainScope` hop check** (`contracts/src/enforcers/GraphDomainScope.sol`,
  `_verifyHops`): `calculateTripleId` → `getVaultType == 1` (a positive triple, not a
  counter-triple) → `getShares(attestor) > 0`. Same check for our schedule triples and
  for domain paths.
- **Path witness in args** (ADR 0003): the redeemer supplies the path, the enforcer
  verifies each hop against live state.
- **Domain scoping** (`rootDomainId`, `is a sub-domain of`, `maxDepth`): ready for a
  "domain" delegation kind.
- **Expiry** (ADR 0009): compose the standard `TimestampEnforcer` rather than custom terms.
- **One delegation per voice** (ADR 0012): when sub-delegating, sign the delegate's own
  grant plus one relay per voice received, so revoking upstream doesn't cut the delegate's
  own vote.
- **Read on-chain bounds, never copy them** (ADR 0014).
- **Time** (ADR 0026): Intuition is an Arbitrum Nitro chain. `block.number` is the parent
  chain's height; use `block.timestamp` for the phases.

Key difference: Liquid-Voting lends governor *weight* (ERC20Votes, no tokens move) and needs
a "spent once" ledger (ADR 0020). Quest votes spend the delegator's real TRUST into
MultiVault from his smart account, so double counting can't happen. The delegator's account
must hold the TRUST.

## Open points

1. **Sub-delegation shares one budget.** If Zet re-delegates to Saulo, Zet and Saulo both
   draw from Zet's cap. The first one to vote spends it.
2. **Smart accounts.** Every delegator needs a smart account or an EIP-7702 upgraded wallet.
3. **One member, one vote.** Weight is TRUST. If the goal is one member one vote, TRUST
   should only set the ratio between delegates.
4. **Scope by quest or by domain.** Quests could carry a topic atom (attested by an admin),
   and a delegation could name a domain ("development") instead of one quest id, reusing
   the `GraphDomainScope` logic. `GraphDomainScope` itself is bound to a governor; Quest
   needs its own enforcer, targeting the MultiVault.

## Steps (later)

1. Timestamp atoms in scheduling; the app reads both formats.
2. `QuestVoteEnforcer` + tests (Foundry), deployed on testnet.
3. App: delegate (long-lived or per quest, several delegates with caps), my delegations,
   revoke; the delegate's view with delegators and "vote for them" during the window.
4. Results: show which votes were delegated.
