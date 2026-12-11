# Delegated voting for Quest

Status: plan, being built. Merges the brainstorm of 2026-12-05 (Jeremie) with the liquid-voting
work (Maxime), after the 2026-12-05 call. Decisions: `spec/adr/0001` to `0008`. Glossary:
[`spec/CONTEXT.md`](../CONTEXT.md). Deadline: a testable version on 2026-12-09, everything
delivered before 2026-12-10.

Ontology and delegation schema: [`spec/quest-ontology.png`](../quest-ontology.png).

## Summary

- Voting stays staking TRUST FOR / AGAINST a quest's entries; only members' votes pick the
  winners (`apps/quest/app/lib/quest/standings.ts`, unchanged).
- Each wallet votes directly, as before. A wallet that delegates has a **voting account**, a
  smart account it owns, which holds the TRUST budgeted for its delegates and deposits in the
  wallet's name (ADR 0012).
- A wallet may **delegate** to several people. Each delegation has a **domain** (every quest of
  Intuition.box Quest, or one quest), a **cap per quest**, an expiry, and is used **once
  per quest**. A delegate only deposits; the owner keeps the last word (ADRs 0001, 0004).
- One custom enforcer, `QuestVoteEnforcer`, checks every vote: which entries, to whose credit,
  in which window, how much, and that a delegation is used once per quest (ADR 0005).
- Delegates vote from the quest's start + 3 days to its end − 1 day, read on-chain from
  timestamp atoms that an admin attests (ADR 0002).
- At the end a script snapshots the positions; members then meet and the funds are sent
  (ADR 0007).

## Facts this rests on

Chain state read 2026-12-04 to 2026-12-06.

| Fact | Source |
| --- | --- |
| Quests and entries are `best of` claims: `(entry, best of, quest)`, `(quest, best of, Intuition.box Quest)` | `apps/quest/app/consts/general.ts` |
| An account's stakes on a quest are normalised to 1 (AGAINST subtracts); the top 3 entries share the reward pro rata; only members count | `apps/quest/app/lib/quest/standings.ts` |
| Members are `(account, is member of, intuition.box)` claims backed by a FOR stake from a quest admin | `lib/quest/members.ts`, `standings.ts` (`useQuestMembers`) |
| Quest admins are the wallets in `VITE_QUEST_ADMINS` (comma-separated, build-time); they schedule quests and approve members | `apps/quest/app/consts/general.ts:64`, `lib/quest/ontology.ts` |
| Testnet 13579 uses MultiVault `0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91`, the one `testnet.intuition.sh` indexes; mainnet 1155 uses `0x6E35cF57A41fA15eA0EaE9C33e751b01A784Fe7e` | `lib/intuition/network.ts`, `.agents/skills/intuition/` |
| Both vaults support `approve(sender, BOTH)` and `depositBatch`; a deposit or redemption by an approved sender with `receiver` = the approving wallet pays the wallet | `cast` probes and anvil forks, 2026-12-04/05 |
| A deposit to a receiver that has not approved the sender reverts `MultiVault_SenderNotApproved` (checked on testnet; to check on mainnet before deploying there) | fork test, 2026-12-06 |
| Delegation Framework v1.3.0 at its canonical addresses on both chains: DelegationManager `0xdb9B…7dB3`, HybridDeleGator impl `0x48dB…FEC4`, SimpleFactory `0x69Aa…c77c`, EntryPoint v0.7 `0x0000…a032`, TimestampEnforcer `0x1046…c069` | `cast code`, 2026-12-05 |
| `redeemDelegations` is callable by any delegate, an EOA included, executes on the root delegator, takes several chains at once, and runs every caveat of every link; the leaf's delegate is `msg.sender` | `DelegationManager.sol` (v1.3.0) |
| Every redemption emits `RedeemedDelegation(rootDelegator, redeemer, delegation)` | `IDelegationManager.sol` (v1.3.0) |
| Intuition is an Arbitrum Nitro chain: `block.number` is the parent chain's height; time is `block.timestamp` | Liquid-Voting ADR 0026 |
| Mission 10 signs one delegation per voice; a relay carries its parent's hash as `authority`, so revoking a voice leaves the others standing; `GraphDomainScope` checks a domain path hop by hop | `intuition-box/Liquid-Voting` |

## Model

### Voting account (ADR 0012)

Owners vote directly from the wallet. The voting account is for delegations only: when a wallet
first delegates, the app derives its `HybridDeleGator` (Smart Accounts Kit 0.3.0), owned by the
wallet; the wallet deploys it, approves it for deposits only (`approve(votingAccount, 1)`) and
funds it with the budget for its delegates, topped up the same way. A delegate's vote through it
deposits with `receiver = wallet`, so positions and identity stay on the wallet; the account
cannot redeem them (`MultiVault_RedeemerNotApproved`). The budget comes back to the wallet by
the account's own user operation, signed and sent by the wallet. No self-delegation. Any EOA
works. The app suggests a budget proportional to the delegates chosen and their caps; wallets
top it up by hand until MetaMask wallets get an automatic refill (step 6, ADR 0012).

### Delegations (ADRs 0001, 0004)

| Term | Meaning |
| --- | --- |
| Domain | the collection (depth 0, every quest) or one quest (depth 1, that quest only), counted by depth like `GraphDomainScope`; compared by id, no graph read (ADR 0031) |
| Cap per quest | the most TRUST the delegation deposits on one quest |
| Expiry | optional, the standard `TimestampEnforcer`; none by default (ADR 0012) |

- A wallet may sign several delegations, each to one delegate's **wallet**, each with its own
  domain and cap. Example: Max gives Zet every quest with a 2 TRUST cap and Saulo quest 5 with
  1 TRUST.
- Two types, both revocable: **general** (every quest) and **per-quest** (one quest); no
  per-quest opt-out of a general one. Overlapping delegations **add up**: on quest 5 both Zet
  and Saulo cast, each within its own cap. A delegation lasts until revoked unless its
  delegator sets an expiry; a per-quest one is bounded by its quest's window (ADR 0012).
- A delegate re-delegates with a **relay**, signed by its wallet, one per voice it carries, the
  parent's hash as `authority`; a relay may narrow the domain (every quest → one quest) and
  lower the cap. Every link's checks apply.
- A delegation is used **once per quest**: the first redemption through it on a quest, by the
  delegate or a sub-delegate, uses it up for that quest. A sub-delegate who casts before its
  intermediary takes the voice for that quest; accepted, as the window opens three days in.
- A delegate only **deposits**. The owner deposits, withdraws and re-splits at any time,
  including what a delegate placed. Nothing checks on-chain whether the owner already voted.
- Signed delegations are pinned to IPFS and published as
  `(delegation, <delegates to>, delegate)`, where the delegate finds them and verifies them
  before use. Revocation is `disableDelegation`. Cycles are prevented in the UI.
- The Quest publisher, the server's wallet, publishes them so the owner only signs; it holds a
  position on each claim and withdraws it once the delegation is revoked. A wallet can still
  publish its own (ADR 0027).

### Quest window (ADR 0002)

Scheduling writes `starts_on` and `ends_on` as timestamp atoms; a schedule triple counts if an
admin listed in the enforcer holds shares on it.

| Time | Owners | Delegates |
| --- | --- | --- |
| start → start + 3 days | vote | no (entries are still coming in) |
| start + 3 days → end − 1 day | vote | vote |
| last 24 h | vote and adjust | no |
| after end | the script snapshots the result | no |

The two offsets are fixed at deployment: 3 days and 1 day, on testnet as on mainnet. Tests
reach the window without waiting by scheduling quests whose timestamp atoms lie in the past.

### `QuestVoteEnforcer` (ADR 0005)

Terms, signed: the owner's `wallet`, the `domainId` (collection or quest), `capPerQuest`.
Args, from the redeemer: the quest id, the entry behind each term id, the quest's two schedule
triples with their timestamp atoms and the admin holding each.

Per execution:

1. A single MultiVault `deposit`, `depositBatch`, `redeem` or `redeemBatch` with
   `receiver = wallet`.
2. Each term id is `(entry, best of, quest)` or its counter-triple.
3. The quest is in the domain: the domain is the collection (depth 0) or equals the quest
   (depth 1); no other domain passes (ADR 0031).
4. Owner (redeemer = `wallet`): nothing more. Unused since ADR 0012: owners vote directly.
5. Delegated: deposits only, on the vault's default curve; total value ≤ `capPerQuest`; the
   schedule triples exist, are positive, are held by a listed admin, and
   `start + 3 days ≤ now ≤ end − 1 day`; this delegation has not been used on this quest. The
   use is recorded per `(DelegationManager, delegation hash, quest)` and emits
   `DelegationUsed`.

Admins are a list kept by the enforcer's owner (`Ownable2Step`, never renounced): the quest
admin wallets. The collection, `best of`, `starts_on` and `ends_on` atom ids and the offsets are
fixed at deployment. Not upgradeable.

### The delegate's vote in the app (ADRs 0012, 0013)

A delegate votes for themselves directly from the wallet, then, in one transaction, for every
delegation they carry that is still usable on the quest, with their own split: they cannot leave
one out. The delegate pays the gas for the voices they carry (ADR 0012). Each carried
vote is scaled down, keeping the percentages, to its cap and to the voting account's balance,
so it always passes; the app shows the amounts before signing. No voice deposits on an entry
whose other side its owner holds: that line is left out and its share unspent (ADR 0013). Delegate suggestions list
approved members first, then other accounts by participation (quests matched by term id); any
address can be searched. Naming a delegate at onboarding is optional.

### Results (ADR 0007)

`apps/quest/scripts/resolve-quest.ts` shares its logic with `standings.ts` and writes, with
block numbers:

- the **community prediction**: every wallet's voice when delegations open (start + 3 days);
- the **result**: members' voices at the end, with the `standings.ts` formula;
- the **community signal**: every wallet's voice at the end;
- each delegated vote and who cast it, from `RedeemedDelegation` and `DelegationUsed`.
  The script keeps only `DelegationUsed` events whose indexed `delegationManager` is the
  canonical DelegationManager `0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3`, and matches each to
  the `RedeemedDelegation` of the same transaction: anyone can call `beforeHook` directly and
  emit `DelegationUsed` under their own address.

Members then meet off-app and the funds are sent.

## Where the code goes

| Piece | Location |
| --- | --- |
| `QuestVoteEnforcer`, tests, deploy script | `contracts/` (Foundry, solc 0.8.23) |
| Voting account, delegations, relays, publication, revocation, vote planning | `apps/quest/app/lib/delegation/`, hooks in `lib/hooks/` |
| Timestamp atoms in scheduling; reading both date formats | `apps/quest/app/lib/quest/ontology.ts`, `lib/hooks/useQuests.ts` |
| Onboarding tutorial, Delegation page, delegate picker (`AccountPicker`), window indicator | `apps/quest/app/components/`, `routes/` |
| Resolution script | `apps/quest/scripts/resolve-quest.ts` |
| User guide | `/app/guide` |

## Status and steps

| Step | Content | State |
| --- | --- | --- |
| 1 | Voting account for delegations only: deploy, approve DEPOSIT, fund, withdraw the budget; owners vote directly (ADR 0012) | reworked: PR #12's vote path reverted, services built |
| 2 | `QuestVoteEnforcer` to ADR 0005, Foundry tests, deployed on testnet | built and fork-tested (ADR 0008); deployed on 13579 at `0xc57A…a16D`, block 9564199 (`apps/quest/deployments/13579.json`), source verified on Blockscout (polled 2026-12-06); domain fix to ADR 0031 built and fork-tested, the 13579 deployment still carries the old domain check, redeploy deferred to the delegation-account change (ADR 0031) |
| 3 | Timestamp atoms in scheduling (ADR 0002) | built (PR #23, ADRs 0009-0011); testnet seed not run |
| 4 | Delegation services to ADRs 0004, 0005, 0013 | built and fork-tested (ADRs 0012-0014); reads the 13579 manifest |
| 5 | UI: profile page ([voting-account.md](voting-account.md), [profile.md](profile.md)), delegate's vote ([delegate-phase.md](delegate-phase.md)), window indicator (ADRs 0015, 0016) | built; relays of carried voices built (ADRs 0017, 0018); checked on 13579 on 2026-12-06 by `scripts/e2e-testnet.ts` (steps 0-14d: relays, revocation, edit, one-quest and collection domains, one cast per delegation and quest, owner redeems and votes after a cast, delegate and voting account cannot redeem); a carried voice with a line under the vault's minimum deposit, read live, is skipped with its reason and the others cast (ADR 0026); delegate signal built (ADR 0021: whole FOR/AGAINST split on the last 5 ended quests at each quest's snapshot); expiry input not built |
| 6 | Auto-refill of the voting account's budget for MetaMask wallets: EIP-7702 upgrade, ERC-7715 native-token stream to the voting account, refill triggered by delegates (ADR 0012); first test that MetaMask exposes ERC-7715 on 13579 and 1155 | designed, not built |
| 7 | Resolution script ([resolution.md](resolution.md), ADRs 0015, 0022) | built (`scripts/resolve-quest.ts`, `bun run resolve`); run on testnet quest 1 as a provisional snapshot (it ends 2026-12-08); no delegated cast on it yet |
| 8 | Onboarding and guide ([`brainstorm/onboarding.md`](../brainstorm/onboarding.md), Jeremie) | brainstorm |
| 9 | Delegation account: popup-free delegation, relays and own votes ([delegation-account.md](delegation-account.md), ADRs 0032-0034) | decided 2026-12-08, not built; replaces PR #27's browser key on the voting account |

PRs #12-#17 cite the ADR numbers of the earlier liquid-voting series; steps 2 and 4 replace those
references with ADRs 0001-0007.

Tests run on testnet with ten accounts from one seed phrase (`trust-testing-account1`-`10` in
OWS); account 1 deploys and is a listed admin.

## Open points

1. ~~Name of the predicate that publishes a signed delegation.~~ Closed 2026-12-06: the
   `delegates to` atom exists on 13579 (`0x8a53de18114cfd3e03e7550b92afb221ad4dc8a78b98291bfc7653b3ee3e2f08`,
   tx `0x7aacc9927dcafdb9001cf2c28ee88f04d2e6412f3b9c4e171c533f84525f36d4`) and carries the
   published delegations (16 triples on 2026-12-06). The app resolves it by label (ADR 0014);
   create it on 1155 with the mainnet deployment.
2. Members may vote before delegations open; the chain cannot stop it. Should the app hide
   members' vote button until then? Jeremie.
3. ~~Snapshots at a past block need an archive RPC on 13579 and 1155.~~ Closed 2026-12-06: both
   public RPCs serve historical state (13579 read at block 9,000,000; 1155
   `https://rpc.intuition.systems/http` read at blocks 1,000, 100,000 and head − 100,000). We do
   not run these RPCs: if one stops serving old blocks, the script runs at the end itself
   (`--snapshot-now`) or takes `--rpc` to another archive node.
