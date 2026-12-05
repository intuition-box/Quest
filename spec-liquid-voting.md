# spec: liquid voting for the Intuition.box Quest

**Adds liquid delegation, a community signal and a jury deliberation to the weekly quest vote, with every vote kept as positions on the voter's own wallet.**

|              |                                                                                           |
| ------------ | ----------------------------------------------------------------------------------------- |
| **Status**   | Draft, request for comments                                                               |
| **Owner**    | Maxime (implementation), Jérémy (ontology and product decisions)                          |
| **Scope**    | Liquid democracy on the weekly quest vote: voting accounts, delegation, phases, resolution |
| **Out**      | Reputation-weighted votes, jury membership rules, a UI redesign, gasless voting           |
| **Related**  | [CONTEXT.md](CONTEXT.md) (glossary), `plan-quest-rework.md`, `plan-quest-ontology.md`, the Mission 10 code (`intuition-box/Liquid-Voting`) |
| **Audience** | Jérémy and whoever builds or reviews the Quest app                                        |

---

## 1. Summary

The Quest app already counts one voice per account: an account's stakes on a quest's entries
weigh 1 in total, whatever the amounts (`apps/quest/app/lib/quest/standings.ts`). It lacks
delegation, a vote that runs in phases, and a jury that decides after the community has
spoken.

We propose:

1. **A voting account per wallet.** At first login the app creates a `HybridDeleGator` owned by
   the wallet. The wallet funds it with TRUST and approves it on the MultiVault, so every
   deposit it makes lands on the **wallet's** positions. Identity stays on the wallet.
2. **Voting through one self-delegation.** The voting account signs one delegation to its own
   wallet. The wallet then votes by sending `redeemDelegations` itself: one wallet popup per
   quest, no bundler, no extra key.
3. **Liquid delegation as in Mission 10.** Voting account to voting account, one delegation per
   voice, chains A to B to C, revocable, capped at 1 TRUST net per quest. Every user names a fallback
   delegate at first login.
4. **One new caveat, `QuestScope`.** It restricts a delegation to validated entries of active
   quests, credited to the voice's owner, in the right phase. It also holds the per-quest lock
   that gives each voice to the first account that uses it. This replaces the OpenZeppelin
   Governor (Q1).
5. **Three phases per quest**: direct votes, then delegates, then the jury deliberates. A
   script reads the community signal at the end of phase 2 and the result at the end of
   phase 3.

## 2. What exists today

Facts this design rests on. Quest at `f0990daf`; chain state read between 2026-12-04 and
2026-12-05.

| Fact | Source |
| --- | --- |
| Quests and entries are `best of` claims: `(entry, best of, quest)`, `(quest, best of, Intuition.box Quest)` | `apps/quest/app/consts/general.ts` |
| Staking FOR or AGAINST an entry's `best of` triple is the vote | `README.md`, `plan-quest-ontology.md` |
| An account's stakes on a quest are normalised to 1 (AGAINST subtracts); the top 3 entries share the reward pro rata | `apps/quest/app/lib/quest/standings.ts` |
| Members are `(account, is member of, intuition.box)` claims backed by a FOR stake from a `VITE_QUEST_ADMINS` wallet; 13 such claims on the testnet indexer, 2 on mainnet | `apps/quest/app/lib/quest/members.ts`, GraphQL query 2026-12-05 |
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
| Mission 10 signs one delegation per voice; a relay carries its parent's hash as `authority`, so revoking a voice leaves the others standing | Liquid-Voting `src/lib/actions/delegating.ts:73-81` |

## 3. Goals and non-goals

Goals, each with the check that shows it is met:

- **G1. Vote in one popup.** A wallet sets its whole split on a quest in one transaction.
  Check: one `redeemDelegations` moves every FOR and AGAINST stake of the split.
- **G2. Chains.** A to B to C: C votes with C's, B's and A's voices in one transaction. Check:
  testnet run; each voice lands on its owner's wallet.
- **G3. A voice counts once.** Check: after A, B and C all try to vote A's voice, only the first
  succeeds; the community signal counts A once.
- **G4. Only the first voter edits a voice.** Check: Foundry test; the second redeemer reverts,
  the first can still change the split until the end of phase 2; a delegate holder withdraws
  only what delegations deposited on that voice (ADR 0025).
- **G5. Revocation.** A voice nobody has voted yet is freed by revoking; a voted voice stays
  frozen until the end of phase 2 (ADR 0023). Check: Foundry tests for both cases.
- **G6. Bounded.** A delegate can only move TRUST to validated entries of an active quest, only
  to the owner's credit, at most 1 TRUST net per quest, and never redeem more than delegations
  deposited on the voice. Check: one Foundry test per bound.
- **G7. Readable.** Anyone can list, per quest, each voice and who cast it. Check: the resolution
  script prints it.
- **G8. Onboarded.** A new wallet goes from first login to a ready voting account (funded,
  approved, self-delegation signed, fallback delegate named) through the tutorial alone.
  Check: a fresh testnet wallet completes it without outside help.
- **G9. Explained.** A user guide explains voting, delegation, phases, the lock and revocation.
  Check: every rule of ch. 5.2-5.5 that a user meets is in it.

Non-goals:

- Reputation-weighted votes.
- Who belongs to the jury (on hold; a configured list stands in, ch. 5.7).
- Gasless voting (paymaster, relayer, session keys). Each wallet pays its own gas.
- Changing the winner formula or the ontology.

## 4. Definitions

The domain terms (quest, proposal, active quest, verifier, session, entry, member,
participant, delegate, fallback delegate, participation, voice, voting account, deliberation,
community signal) are defined in [CONTEXT.md](CONTEXT.md). This spec adds two:

- **Self-delegation**: the delegation from a voting account to its own wallet, signed once at
  onboarding, that lets the wallet vote.
- **Lock**: the record, per quest and per voice, of the account that used the voice first.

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
5. The wallet names a fallback delegate, suggested from participation (number of quests voted).
   It covers every quest, can be replaced, never removed.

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

The self-delegation goes from the voting account to its own wallet, with the caveats of any
voice delegation (ch. 5.3) except the spending cap: the wallet votes with its own TRUST, and
the framework's cap counts over the delegation's whole life (ADR 0021). To vote, the wallet calls `redeemDelegations` with one chain per
voice it carries. Its own voice is the chain `[self-delegation]`. A carried voice needs no
signature from the carrier: voice delegations name the recipient's wallet as delegate, so the
wallet redeems them directly (ADR 0030). A's voice reaching C is `[B → C relay, A → B]`. Each
chain executes on its root voting account and deposits to its root wallet.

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
page; the fallback delegate is the fifth onboarding step; the vote page tells an owner, discreetly,
that their voice is delegated and, once cast, by whom and how (ADR 0031). A signed voice delegation or relay is
pinned to IPFS and published on the graph as `(delegation, <delegates to>, delegate)`, where the
delegate finds it by GraphQL and verifies it before use (ADR 0032).

| Caveat | Terms | Effect |
| --- | --- | --- |
| `AllowedTargetsEnforcer` | MultiVault | only the vault can be called |
| `AllowedMethodsEnforcer` | `deposit`, `depositBatch`, `redeem`, `redeemBatch` | only vote moves; a delegate's withdrawals are bounded by `QuestScope` (ADR 0025) |
| `NativeTokenTransferAmountEnforcer` | none | not used: the spending cap is a net budget per quest kept by `QuestScope` (ADR 0026) |
| `QuestScope` (ch. 5.5) | the owner's wallet, the collection, the verifier, the net budget per quest (1 TRUST on voice delegations, none on self-delegations) | which claims, to whose credit, when, by whom first, and how much |

Cycles (A to B to C to A) are not blocked on chain. The app warns before signing a delegation
that would close one.

### 5.4 Phases

Each quest carries its own dates, the `starts_on` and `ends_on` triples the app already writes;
durations vary per quest. The current phase is not read from those dates: the verifier marks
it with a position on `(quest, <phase predicate>, <phase>)`, one pinned atom per phase, and
moves that position at each boundary (ch. 5.6, ADR 0008).

| Phase | Who may move a voice |
| --- | --- |
| 1. Direct votes | only the voice's owner (redeemer = owner's wallet) |
| 2. Delegates | the owner or any delegate in a chain to it, first come |
| 3. Deliberation | only jury members, on their own voice, no delegation |

**[DRAFT - input wanted: the default durations; whether an owner who did not vote in phase 1 may
still vote in phase 2 (this spec assumes yes, first come); Q3]**

### 5.5 The `QuestScope` caveat

Adapted from Mission 10's `GraphDomainScope`. The redeemer supplies, in `args`, the entry and
quest atom ids behind each `termId`. Per deposit or redemption, the caveat checks:

1. The call is a MultiVault deposit or redemption whose `receiver` is the wallet in the terms.
2. `calculateTripleId(entry, bestOf, quest) == termId`, or its counter-triple (AGAINST).
3. The quest is active: `(quest, best of, collection)` exists and the verifier holds a position
   on it.
4. The entry is validated: the verifier holds a position on `(entry, best of, quest)`.
5. The current phase allows this redeemer (ch. 5.4). The phase is the phase triple the
   verifier holds shares on; none means the quest takes no vote, more than one is refused.
6. The lock: if no account holds this voice on this quest, the redeemer takes it; otherwise the
   redeemer must be the holder.
7. A redemption by anyone but the owner's wallet passes only up to the shares that delegated
   deposits added on that voice, quest and term; the owner's own positions are never reachable
   by a delegate (ADR 0025). An owner's redemption lowers that count to the shares left on the
   wallet (ADR 0027). A direct sale then restake on the vault, outside `QuestScope`, is outside
   its sight; the app shows the owner where a delegate placed their voice (ADR 0029).
8. The net budget: per voice and quest, what delegates deposited minus what their redemptions
   returned to the owner's wallet stays within the budget in the terms (ADR 0026).

The lock is stored per `(DelegationManager, quest, wallet)`, so only the framework can write it,
as the standard stateful enforcers do. It is never released during the voting phases (1 and
2). Deliberation (phase 3) starts from a fresh lock: each jury member moves their own voice,
whoever cast it in phase 2 (ADR 0023). Revocation stays
native (`disableDelegation`): before anyone voted a voice, revoking frees it; after, the
holder's chain is dead and the lock blocks everyone else, so the voice is frozen until the
end of phase 2.

> **Why & What: the lock in the caveat, not in a Governor**
>
> **What:** the caveat records who used a voice first; only that account may change it.
>
> **Why:** a voice already counts once by construction, since every deposit lands on the
> owner's wallet. What remains is who decides the split. A Governor cannot answer it: it refuses
> a second vote (`GovernorAlreadyCastVote`), so nobody could edit a split, and it sees only the
> voting account executing, never who redeemed. The caveat sees the redeemer. The cost is
> state: one cold storage write on first use, and the order of transactions decides the
> holder.
>
> **Alternatives considered:**
> - *OpenZeppelin Governor:* raised in the 2026-12-04 meeting for one vote per person; it
>   blocks split edits.
> - *Resolve in the script only:* no contract state, but a second voter's TRUST mixes into the
>   owner's positions and the script must untangle it deposit by deposit.
>
> **Fallback:** the script-only rule, from `RedeemedDelegation` events.

### 5.6 The verifier

An account funded by Intuition.box. It activates a quest by taking a position on
`(quest, best of, Intuition.box Quest)`; from then on the quest's dates are official. It
validates an entry by taking a position on `(entry, best of, quest)`; only validated entries
are votable. It sets the current phase by holding a position on one phase triple of the quest
and moving it at each boundary (ch. 5.4). **[DRAFT - input wanted: manual or automatic
triggers; Q2]**

### 5.7 Resolution and deliberation

`scripts/resolve-quest.ts`, open source, shares its logic with `standings.ts`:

- **Community signal**: every voice, members and participants alike, read at the block of the
  end of phase 2.
- **Result**: the jury's voices at the end of phase 3. The top 3 share the reward pro rata.
- It counts only movements made through the system (`RedeemedDelegation` and MultiVault
  events). A wallet selling its shares directly gets its TRUST back but does not change its
  voice.
- It prints each voice and who cast it (G7).

The jury is a list of wallets in the app's configuration until membership is defined; the
code reading it is replaced then. Participants may vote on their own entry.

**[DRAFT - input wanted: reading positions at a past block needs an archive RPC or an
indexer query by block; to be checked]**

### 5.8 Where the code goes

| Piece | Location | Origin |
| --- | --- | --- |
| `QuestScope` caveat, tests, deploy script | `contracts/` (new Foundry workspace) | adapted from Liquid-Voting `contracts/src/enforcers/` |
| Voting account, approval, self-delegation | `apps/quest/app/lib/delegation/` | ported from Liquid-Voting `src/lib/chain/` |
| Voice delegations, relays, revocation | same | ported from Liquid-Voting `src/lib/delegation/` |
| Onboarding tutorial, delegate picker, cycle warning | `apps/quest/app/components/vote/` | new |
| Resolution script | `apps/quest/scripts/resolve-quest.ts` | new, logic from `standings.ts` |
| User guide | an app page (`/app/guide`), linked from the tutorial and the vote screen; it reuses or links to explainer.dao.intuition.box for the general mechanics | new |

## 6. Rollout

Development on testnet MultiVault `0x2Ece…AB91`, the indexed one (ADR 0028); production on mainnet `0x6E35…Fe7e`.
Everything is delivered before 2026-12-10.

| Step | Delivers | Check |
| --- | --- | --- |
| 1 | App on the indexed testnet vault; voting account, approval, self-delegation | a vote through the voting account shows in `standings.ts` under the wallet (G1) |
| 2 | `QuestScope` with tests, deployed on testnet | G3 to G6 in Foundry; fork test on testnet |
| 3 | Voice delegations, relays, fallback delegate, revocation | G2, G5 on testnet |
| 4 | Phases and verifier actions | a seeded quest runs through phases 1 to 3 on testnet |
| 5 | Resolution script | G7 on the seeded quest |
| 6 | Onboarding tutorial (ch. 5.1) polished end to end; user guide | G8, G9 |

## 7. Open questions

| # | Question | Owner |
| --- | --- | --- |
| Q1 | Remove the OpenZeppelin Governor in favour of the caveat lock (ch. 5.5)? | Jérémy |
| Q2 | Verifier triggers: manual or automatic, for activating quests and validating entries? | Jérémy |
| Q3 | Default phase and deliberation durations; may an owner vote in phase 2? | Jérémy |
| Q4 | Names of the phase predicate and of the three phase atoms (ch. 5.4, ADR 0008)? | Jérémy |
| Q5 | Phase 3: who may vote, and does `QuestScope` enforce it (it holds no jury list) or only the script count jury voices? | Jérémy |
| Q6 | Name of the predicate that publishes a signed delegation, `(delegation, <delegates to>, delegate)` (ADR 0032)? | Jérémy |

## 8. Benefits and costs

Benefits:

- Votes stay ordinary positions on the voter's wallet, readable by any Intuition tool.
- Any EOA wallet works, with no upgrade and no extra key.
- Chains, revocation and spending caps are audited framework code; one new contract.
- One delegation covers every future quest.

Costs:

- Onboarding takes several transactions: approval, funding, signatures.
- One popup per quest per change of split.
- A delegate can keep up to 1 TRUST net per quest of the delegator's balance deposited, and a delegate who votes first
  keeps the voice for the quest, even against the owner's wish.
- "Who cast this voice" lives in events, not in positions.
- `QuestScope` holds state and needs an audit-style review before mainnet.

---

*Chapter 2 is verified against the cited code and chain state. Chapters 5 and 6 are a
proposal. Input is wanted on chapter 7.*
