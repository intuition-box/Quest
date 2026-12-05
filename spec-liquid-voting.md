# spec: liquid voting for the Intuition.box Quest

**Adds liquid delegation and a community prediction to the weekly quest vote, with every vote kept as positions on the voter's own wallet.**

|              |                                                                                           |
| ------------ | ----------------------------------------------------------------------------------------- |
| **Status**   | Draft, request for comments                                                               |
| **Owner**    | Maxime (implementation), Jérémy (ontology and product decisions)                          |
| **Scope**    | Liquid democracy on the weekly quest vote: voting accounts, delegation, the delegation window, resolution |
| **Out**      | Reputation-weighted votes, several phases per quest (January), an activity score, a UI redesign, gasless voting |
| **Related**  | [CONTEXT.md](CONTEXT.md) (glossary), `plan-quest-rework.md`, `plan-quest-ontology.md`, the Mission 10 code (`intuition-box/Liquid-Voting`) |
| **Audience** | Jérémy and whoever builds or reviews the Quest app                                        |

---

## 1. Summary

The Quest app already counts one voice per account: an account's stakes on a quest's entries
weigh 1 in total, whatever the amounts, and only members' voices pick the winners
(`apps/quest/app/lib/quest/standings.ts`). It lacks delegation, and a way to see what the
community predicted before the members decided.

We propose (call with Jérémy, 2026-12-05):

1. **A voting account per wallet.** At first login the app creates a `HybridDeleGator` owned by
   the wallet. The wallet funds it with TRUST and approves it on the MultiVault, so every
   deposit it makes lands on the **wallet's** positions. Identity stays on the wallet.
2. **Voting through one self-delegation.** The voting account signs one delegation to its own
   wallet. The wallet then votes by sending `redeemDelegations` itself: one wallet popup per
   quest, no bundler, no extra key. The owner stays master of their vote at all times.
3. **Liquid delegation as in Mission 10.** One delegation per voice, chains A to B to C,
   revocable. A delegate may only **deposit**, at most 1 TRUST per cast, and casts a voice only
   if nothing was deposited on it for that quest yet. Members are suggested first; anyone can be
   a delegate.
4. **One new caveat, `QuestScope`.** It restricts every vote it sees to entries of quests in
   the collection, credited to the voice's owner; it lets delegates deposit only, from five days
   after a scheduled quest's start to its end, and never on a voice that already voted.
5. **One session per quest, in two windows.** First everyone votes their own voice (the
   community's prediction), then delegations open. At the end a script snapshots the positions:
   members' votes decide, as today.

## 2. What exists today

Facts this design rests on. Quest at `f0990daf`; chain state read between 2026-12-04 and
2026-12-05.

| Fact | Source |
| --- | --- |
| Quests and entries are `best of` claims: `(entry, best of, quest)`, `(quest, best of, Intuition.box Quest)` | `apps/quest/app/consts/general.ts` |
| Staking FOR or AGAINST an entry's `best of` triple is the vote | `README.md`, `plan-quest-ontology.md` |
| An account's stakes on a quest are normalised to 1 (AGAINST subtracts); the top 3 entries share the reward pro rata | `apps/quest/app/lib/quest/standings.ts` |
| Members are `(account, is member of, intuition.box)` claims backed by a FOR stake from a `VITE_QUEST_ADMINS` wallet; 13 such claims on the testnet indexer, 2 on mainnet | `apps/quest/app/lib/quest/members.ts`, `standings.ts` (`useQuestMembers`), GraphQL query 2026-12-05 |
| Atlas keeps its members in its own database, not on chain | Atlas Prisma `Membership` model |
| The app writes the MultiVault from the user's wallet: `receiver` is the connected account | `apps/quest/app/lib/intuition/multivault.ts` |
| The testnet build uses MultiVault `0x2Ece…AB91`; mainnet uses `0x6E35…Fe7e` | `apps/quest/app/lib/intuition/network.ts` |
| Testnet MultiVault `0x2Ece…AB91` (the one `testnet.intuition.sh` indexes) and mainnet `0x6E35…Fe7e` support `approve(address,uint8)` and `depositBatch`; a third-party deposit and redemption with `receiver` = the approving wallet work on testnet | `cast` probes and anvil fork, 2026-12-04 and 2026-12-05 (ADR 0028) |
| MultiVault approvals: a receiver calls `approve(sender, type)` with `DEPOSIT`, `REDEMPTION`, `BOTH`… | `IMultiVault.sol` in `0xIntuition/intuition-contracts-v2` |
| Delegation Framework v1.3.0 is deployed at its canonical addresses on testnet and mainnet | `cast code` on both chains |
| `DeleGatorCore.execute` is `onlyEntryPoint`; `redeemDelegations` is callable by any delegate, an EOA included, and executes on the root delegator through `executeFromExecutor` | `DelegationManager.sol`, `DeleGatorCore.sol` (v1.3.0) |
| `redeemDelegations` takes arrays of chains: several voices move in one transaction | `IDelegationManager.sol` (v1.3.0) |
| Every redemption emits `RedeemedDelegation(rootDelegator, redeemer, delegation)` | `IDelegationManager.sol:14` (v1.3.0) |
| `DelegationManager.disabledDelegations(hash)` is public | `DelegationManager.sol:44` (v1.3.0) |
| 15 of the standard enforcers keep state, keyed by the calling `DelegationManager` (e.g. `LimitedCallsEnforcer.callCounts`) | `delegation-framework/src/enforcers/` (v1.3.0) |
| OpenZeppelin `GovernorCountingSimple` reverts `GovernorAlreadyCastVote` on a second vote by the same account | `GovernorCountingSimple.sol` |
| Quest admins are the wallets in `VITE_QUEST_ADMINS` (comma-separated, build-time); they write `starts_on`, `ends_on` and reward triples, and approve members | `apps/quest/app/consts/general.ts:64`, `lib/quest/ontology.ts` |
| A quest's dates are whole days in the visitor's timezone; `starts_on` and `ends_on` objects are pinned IPFS atoms, unreadable by a contract | `apps/quest/app/lib/hooks/useQuests.ts` (`questSchedule`), `lib/quest/ontology.ts` |
| `AccountPicker` already suggests accounts and marks members and nominees | `apps/quest/app/components/quest/AccountPicker.tsx` |
| `ValueLteEnforcer` bounds the native value of one execution; `TimestampEnforcer` bounds a delegation in time | `delegation-framework/src/enforcers/` (v1.3.0) |
| Mission 10 signs one delegation per voice; a relay carries its parent's hash as `authority`, so revoking a voice leaves the others standing | Liquid-Voting `src/lib/actions/delegating.ts:73-81` |

## 3. Goals and non-goals

Goals, each with the check that shows it is met:

- **G1. Vote in one popup.** A wallet sets its whole split on a quest in one transaction.
  Check: one `redeemDelegations` moves every FOR and AGAINST stake of the split.
- **G2. Chains.** A to B to C: C votes with C's, B's and A's voices in one transaction. Check:
  testnet run; each voice lands on its owner's wallet.
- **G3. A delegate casts a voice once.** After any deposit through the system on a voice for a
  quest (the owner's or a delegate's), every delegated cast of that voice on that quest reverts.
  Check: Foundry test.
- **G4. The owner stays master.** The owner deposits and withdraws at any time, positions a
  delegate opened included; a delegate never withdraws; revoking an unused delegation frees the
  voice. Check: Foundry tests.
- **G5. Timed.** A delegated cast passes only from `start + 5 days` to `end` of a quest the admin
  scheduled in `QuestScope`. Check: Foundry tests at both edges.
- **G6. Bounded.** A delegate can only deposit, only on entries of a scheduled quest of the
  collection, only on the vault's default curve (read live), only to the owner's credit, at most
  1 TRUST per cast. Check: one Foundry test per bound.
- **G7. Readable.** Anyone can list, per quest, each voice and who cast it, and the two
  snapshots. Check: the resolution script prints them.
- **G8. Onboarded.** A new wallet goes from first login to a ready voting account (funded,
  approved, self-delegation signed, a delegate offered with members first) through the tutorial
  alone. Check: a fresh testnet wallet completes it without outside help.
- **G9. Explained.** A user guide explains voting, delegation, the delegation window and
  revocation. Check: every rule of ch. 5.2-5.5 that a user meets is in it.

Non-goals:

- Reputation-weighted votes; an activity score (agreement with members); prediction-market
  payouts. The prediction snapshot (ch. 5.6) prepares them.
- Several phases per quest (planned for January).
- An OpenZeppelin Governor (dropped, Q1).
- Gasless voting (paymaster, relayer, session keys). Each wallet pays its own gas.
- Changing the winner formula, the member definition or the ontology.

## 4. Definitions

The domain terms (quest, proposal, scheduled quest, quest admin, session, delegation window,
entry, member, participant, delegate, fallback delegate, participation, voice, voting account,
community prediction, community signal) are defined in [CONTEXT.md](CONTEXT.md). This spec adds
two:

- **Self-delegation**: the delegation from a voting account to its own wallet, signed once at
  onboarding, that lets the wallet vote.
- **Cast flag**: the record, per quest and per voice, that a deposit went through the system;
  once set, no delegate may cast that voice on that quest.

## 5. Design

### 5.1 Onboarding

A first login runs a short tutorial:

1. The app derives the wallet's `HybridDeleGator` (Smart Accounts Kit, as Mission 10 does in
   `src/lib/chain/smart-accounts.ts`), owned by the wallet.
2. The wallet funds it with at least 1 TRUST. The app warns whenever the balance drops below
   1 TRUST and asks for a top-up: a redemption pays the wallet, not the voting account, so
   editing a split drains it (ADR 0020).
3. The wallet sends `MultiVault.approve(votingAccount, BOTH)`, so the voting account can deposit
   and redeem with `receiver = wallet`.
4. The wallet signs the self-delegation (ch. 5.2).
5. The app offers to name a delegate for every quest, the fallback delegate: approved members
   first, then other accounts by participation; any address can be searched (`AccountPicker`).
   The step can be skipped; the delegate can be changed or revoked later (ADR 0047).

Any EOA wallet works: no EIP-7702 upgrade, no wrapped TRUST.

> **Why & What: deposits made in the wallet's name**
>
> **What:** the voting account holds the TRUST; the positions it buys belong to the wallet.
>
> **Why:** a voice is identified by the wallet, whoever casts it. With A to B, B's voting
> process carries A's identity because the shares land on A's wallet. `standings.ts`, the
> membership query and every later reputation claim keep keying on the wallet. Native TRUST in
> a plain EOA cannot be spent by a delegate (the framework executes on the delegator's code),
> which is why the TRUST sits in the voting account.
>
> **Alternatives considered:**
> - *Positions on the smart account:* no approval needed, but the vote would belong to an
>   address no claim names.
> - *EIP-7702 on the wallet:* the TRUST could stay in the EOA, but not every wallet supports it.
>
> **Fallback:** none. Voting on a quest requires a ready voting account; the app sends a
> wallet without one to the setup first (ADR 0014).

### 5.2 Voting

The self-delegation goes from the voting account to its own wallet, with the caveats of ch. 5.3:
it may deposit and withdraw, with no cap and no time limit, so the owner can always change or
withdraw their vote, including what a delegate cast (ADR 0021, 0041). To vote, the wallet calls `redeemDelegations` with one chain per
voice it carries. Its own voice is the chain `[self-delegation]`. A carried voice needs no
signature from the carrier: voice delegations name the recipient's wallet as delegate, so the
wallet redeems them directly (ADR 0030). A's voice reaching C is `[B → C relay, A → B]`. Each
chain executes on its root voting account and deposits to its root wallet.

When a delegate votes, every carried voice still castable is cast in the same transaction, with
the delegate's own split; a delegate cannot leave one out. Where that split totals more than
1 TRUST, each carried voice deposits it scaled down proportionally to 1 TRUST, and the app shows
the scaled amounts before signing. Every delegated deposit uses the vault's default curve, read
live (ADR 0052).

> **Why & What: a self-delegation, not a second signer**
>
> **What:** the wallet stays the only owner; it votes by redeeming a delegation, one popup per
> quest.
>
> **Why:** it needs no bundler (none runs on 13579), no extra key in the browser, and the
> wallet's own vote goes through the same caveats as a delegate's. It does not remove the
> popup: someone must sign, and only the wallet holds a key.
>
> **Alternatives considered:**
> - *A browser key as second signer:* no popup, but one more secret readable by scripts and
>   extensions.
> - *A session delegation to a temporary key:* no popup for a session, risk bounded by the
>   caveats. It can be added later without contract changes.
> - *An Intuition.box executor:* no popup and no gas for the user, but Intuition.box could vote
>   within the caveats.
>
> **Fallback:** a session delegation (above).

### 5.3 Voice delegation

One delegation per voice, as in Mission 10, from the owner's voting account to the delegate's
**wallet** (ADR 0030). Receiving a voice needs no signature. When B delegates to C, B signs one
delegation for its own voice (B's voting account to C's wallet) and, with its wallet, one relay
per voice it carries (B's wallet to C's wallet, the parent's hash as `authority`). Revoking
`A → B` drops A's voice from C's chains and leaves B's. Delegations are managed on a Delegation
page; the fallback delegate is the fifth onboarding step; the vote page tells an owner,
discreetly, that their voice is delegated and, once cast, by whom and how (ADR 0031). A signed
voice delegation or relay is pinned to IPFS and published on the graph as
`(delegation, <delegates to>, delegate)`, where the delegate finds it by GraphQL and verifies it
before use (ADR 0032).

A delegate may only deposit. Once a voice is cast on a quest, by its owner or a delegate, no
delegate may cast it again on that quest; the owner may still change or withdraw it at any time
(ADR 0041, 0042).

| Delegation | Caveats (ADR 0046) |
| --- | --- |
| Self-delegation (voting account to own wallet) | `AllowedTargets` (MultiVault), `AllowedMethods` (`deposit`, `depositBatch`, `redeem`, `redeemBatch`), `QuestScope` |
| Voice delegation (voting account to the delegate's wallet) | `AllowedTargets`, `AllowedMethods` (`deposit`, `depositBatch`), `ValueLte` (1 TRUST per cast), `QuestScope` |
| Relay (wallet to wallet) | `AllowedTargets`, `AllowedMethods` (`deposit`, `depositBatch`), `ValueLte` (1 TRUST per cast) |

The 1 TRUST cap binds delegates only; the owner votes any amount through the self-delegation.
It is enough for a delegate: a voice weighs by the percentages of its split, not its volume
(`standings.ts` normalises each account to 1).

Every caveat of every link runs on a redemption, so the root link's `QuestScope` checks every
cast of the voice, whichever relay carries it. Cycles (A to B to C to A) are not blocked on
chain. The app warns before signing a delegation that would close one.

### 5.4 The session and the delegation window

Each quest keeps its own dates, the `starts_on` and `ends_on` triples the quest admin already
writes. When scheduling a quest, the admin also calls `QuestScope.setSchedule(quest, start, end)`,
with `start` at 00:00 UTC of `starts_on` and `end` at 23:59:59 UTC of `ends_on` (ADR 0043).
Only one wallet holds that role, the co-founder's from `VITE_QUEST_ADMINS`; a schedule can be
rewritten until its quest starts, then it is fixed (ADR 0049).

| Window | Who votes |
| --- | --- |
| `start` to `start + 5 days` | every wallet with its own voice; delegations are refused. This is the community's prediction |
| `start + 5 days` to `end` | owners still, and delegates cast the voices they carry that were not cast yet |
| after `end` | the script snapshots the result; owners may still withdraw |

The 5-day delay is fixed in `QuestScope` at deployment (`DELEGATION_DELAY`). The owner's own
votes are never timed by the chain. The app shows the windows from the on-chain schedule.

### 5.5 The `QuestScope` caveat

Adapted from Mission 10's `GraphDomainScope`. Terms: `abi.encode(wallet, collectionId)` (ADR 0048). The
redeemer supplies, in `args`, the quest atom id and the entry atom id behind each `termId`. An
execution is the owner's when the redeemer is `wallet`, delegated otherwise. Per execution, the
caveat checks:

1. The call is a single MultiVault `deposit`, `depositBatch`, `redeem` or `redeemBatch` whose
   `receiver` is `wallet`. Delegates are further limited to deposits by rule 4.
2. `calculateTripleId(entry, bestOf, quest) == termId`, or its counter-triple (AGAINST).
3. The quest is in the collection: `(quest, best of, collection)` exists.
4. Delegated only: the call is a deposit (`redeem` and `redeemBatch` revert, ADR 0048), every
   curve id of the deposit is the vault's default curve, read live (ADR 0061), and the quest has
   a schedule and `start + DELEGATION_DELAY <= now <= end` (ADR 0043).
5. Delegated only: the voice's cast flag for the quest is not set (ADR 0042).
6. A deposit, owner's or delegated, sets the cast flag, emitting `VoiceCast` the first time.
   Redemptions never clear it.

There is no verifier: any entry of a scheduled quest is votable (ADR 0044). The flag is stored
per `(DelegationManager, quest, wallet)`, so only the framework can write it, as the standard
stateful enforcers do. The schedule is written only by the contract's admin, the quest admin
wallet, transferable with `Ownable2Step` and never renounceable; `setSchedule` emits
`ScheduleSet` and reverts when the quest would have no delegation window, when it overwrites a
schedule whose start has passed (ADR 0049), when the quest id is zero, or when the quest is not
in the collection, `(quest, best of, collection)` read live, with the collection fixed at
deployment (ADR 0061). Revocation stays native (`disableDelegation`): before a delegate cast a voice,
revoking frees it; after, the positions stay on the owner's wallet and the owner edits them as
any other vote. Deposits made directly on the MultiVault, outside the system, do not set the
flag (ADR 0029).

> **Why & What: a cast flag in the caveat, not a Governor or a lock**
>
> **What:** the caveat records that a voice was cast on a quest; after that, no delegate may
> cast it.
>
> **Why:** a voice already counts once by construction, since every deposit lands on the
> owner's wallet. What remains is that a delegate never overrides the owner and never casts
> twice. A Governor refuses a second vote, so the owner could not edit a split; the first-user
> lock (former ADR 0003) gave a delegate the voice against its owner. The flag costs one storage
> write per voice and quest.
>
> **Alternatives considered:**
> - *OpenZeppelin Governor:* raised in the 2026-12-04 meeting for one vote per person; it
>   blocks split edits. Dropped by Jérémy on 2026-12-05.
> - *Check the wallet's positions:* the owner may hold positions bought outside the app.
>
> **Fallback:** the script ignores a second delegated cast, from `RedeemedDelegation` events.

### 5.6 Resolution

`scripts/resolve-quest.ts`, open source, shares its logic with `standings.ts` (ADR 0045):

- **Community prediction**: every wallet's voice, at `start + 5 days`.
- **Result**: members' voices at `end`, with the `standings.ts` formula unchanged: members as
  `useQuestMembers` defines them, each normalised to 1, the top 3 sharing the reward pro rata.
- **Community signal**: every wallet's voice at `end`.
- It writes the snapshots, with their block numbers, to a JSON file, and prints each voice and
  who cast it, from `RedeemedDelegation` events (G7).

Members then meet off-app and the funds are sent. There is no deliberation phase.

**[DRAFT - input wanted: reading positions at a past block needs an archive RPC or an indexer
query by block; otherwise the script runs at the instant itself. Q8]**

### 5.7 Where the code goes

| Piece | Location | Origin |
| --- | --- | --- |
| `QuestScope` caveat, tests, deploy script | `contracts/` (new Foundry workspace) | adapted from Liquid-Voting `contracts/src/enforcers/` |
| Voting account, approval, self-delegation | `apps/quest/app/lib/delegation/` | ported from Liquid-Voting `src/lib/chain/` |
| Voice delegations, relays, revocation | same | ported from Liquid-Voting `src/lib/delegation/` |
| Onboarding tutorial, delegate picker (reuses `AccountPicker`), cycle warning, window indicator | `apps/quest/app/components/vote/` | new |
| `setSchedule` call when the admin schedules a quest | `apps/quest/app/lib/quest/ontology.ts` (`scheduleQuest`), via a service in `lib/delegation/` | seam in existing code |
| Resolution script | `apps/quest/scripts/resolve-quest.ts` | new, logic from `standings.ts` |
| User guide | an app page (`/app/guide`), linked from the tutorial and the vote screen; it reuses or links to explainer.dao.intuition.box for the general mechanics | new |

## 6. Rollout

Development on testnet MultiVault `0x2Ece…AB91`, the indexed one (ADR 0028); production on mainnet `0x6E35…Fe7e`.
Everything is delivered before 2026-12-10; a testable version on 2026-12-09.

| Step | Delivers | Check |
| --- | --- | --- |
| 1 | App on the indexed testnet vault; voting account, approval, self-delegation | a vote through the voting account shows in `standings.ts` under the wallet (G1) |
| 2 | `QuestScope` reworked (scope, schedule, cast flag) with tests, deployed on testnet | G3 to G6 in Foundry; fork test on testnet |
| 3 | Voice delegations, relays, fallback delegate with members first, revocation; `setSchedule` in the admin flow | G2, G4 on testnet |
| 4 | Resolution script and its two snapshots | G7 on a seeded quest |
| 5 | Onboarding tutorial (ch. 5.1) end to end, with a delegation diagram; user guide | G8, G9 |

Test accounts: ten accounts derived from one seed phrase, as Jérémy's setup does.

## 7. Open questions

| # | Question | Owner |
| --- | --- | --- |
| Q1 | ~~Remove the OpenZeppelin Governor?~~ Answered 2026-12-05: no Governor for the MVP | Jérémy |
| Q2 | ~~Verifier triggers~~ Answered 2026-12-05: no verifier (ADR 0044) | user |
| Q3 | ~~Phase durations~~ Answered 2026-12-05: delegations open 5 days after the start (ADR 0043) | user |
| Q4 | ~~Phase atom names~~ Answered 2026-12-05: no phase atoms | user |
| Q5 | ~~Who decides~~ Answered 2026-12-05: members' votes, as `standings.ts` counts them (ADR 0045) | Jérémy |
| Q6 | Name of the predicate that publishes a signed delegation, `(delegation, <delegates to>, delegate)` (ADR 0032)? | Jérémy |
| Q7 | Should members also wait for the delegation window before voting? The chain cannot enforce it (self-delegation, direct vault deposits); the app could only hide the button | Jérémy |
| Q8 | Snapshots at a past block: is an archive RPC or indexer query by block available on 13579 and 1155? | Maxime |

## 8. Benefits and costs

Benefits:

- Votes stay ordinary positions on the voter's wallet, readable by any Intuition tool.
- Any EOA wallet works, with no upgrade and no extra key.
- The owner always has the last word on their vote.
- Chains, revocation, method and value caps are audited framework code; one small new contract.
- One delegation covers every future quest.

Costs:

- Onboarding takes several transactions: approval, funding, signatures.
- One popup per quest per change of split.
- A delegate's cast is final for that quest; only the owner can fix it.
- Scheduling a quest costs the admin one more transaction.
- "Who cast this voice" lives in events, not in positions.
- `QuestScope` holds state and needs an audit-style review before mainnet.

---

*Chapter 2 is verified against the cited code and chain state. Chapters 5 and 6 follow the
2026-12-05 call with Jérémy and the user's answers the same evening. Input is wanted on
chapter 7.*
