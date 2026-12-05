# QuestScope security review

**Scope:** `src/QuestScope.sol`, `src/interfaces/IMultiVault.sol`, `script/DeployQuestScope.s.sol`
**Date:** 2026-12-05, branch `feat/quest-scope`
**Spec:** `spec-liquid-voting.md` ch. 5.3-5.6; ADRs 0003, 0006, 0008, 0015-0017, 0020-0027
**Toolchain:** solc 0.8.23 (Shanghai bytecode), optimizer 200 runs, `via_ir = false`; Delegation
Framework v1.3.0 (`bfbdf979`), forge-std 1.11.0
**Reviewed:** 2026-12-05
**Commit:** uncommitted (worktree on `feat/quest-scope`, base `bdf4488f`)
**Reviewer:** contract-reviewer agent (see "Contract-reviewer pass" at the end)

`QuestScope` is a caveat enforcer. Its state-changing entry points are `beforeHook` and
`afterHook`, called by a `DelegationManager` once per link of each chain being redeemed, before
and after the execution. It holds no funds and transfers no value. Since ADR 0025 and 0026 it
also keeps the spending bounds of delegates: a share count per term (what a delegate may
redeem) and a net amount per quest (what a delegate may deposit). The 1 TRUST cap is no longer
the framework's audited `NativeTokenTransferAmountEnforcer` but this code.

The checklist below describes the current code (ADR 0025, 0026, 0027). The sections after the
gas table record the earlier passes as they were.

## Threat model checklist

### Reentrancy

External calls, all on `MULTI_VAULT` (immutable, set at deployment), all `view` in the
interface and therefore compiled to `STATICCALL`:

| Call | Where |
| --- | --- |
| `getBondingCurveConfig()` | `beforeHook`, `currentPhase` |
| `calculateTripleId(s, p, o)` | quest, each entry, each phase triple |
| `getCounterIdFromTripleId(t)` | each entry whose term id is not the positive triple |
| `getShares(verifier, t, curve)` | quest, each entry, each phase triple |
| `getShares(wallet, t, curve)` | delegated redemption (cap, before the call), delegated deposit (snapshot before, diff after), owner redemption (cap after) |

`wallet.balance` is read (`BALANCE`, no call) at the first `beforeHook` and the last
`afterHook` of a delegated redemption. A `STATICCALL` cannot write state, so a hostile vault
could not re-enter the caveat with effect. No `nonReentrant`: the caveat makes no
state-changing external call.

**Reentrancy through the execution (ADR 0025, 0026; corrected after finding 22).** The
caveat's own state is split across the execution: opened in the first `beforeHook`, settled in
the last `afterHook`. The `DelegationManager` has no reentrancy guard, and foreign code runs in
that window at two kinds of points:

- **Any enforcer on a link the redeemer's side signed** (its leaf, a relay it signed), in every
  hook of that link: `beforeAllHook`, `beforeHook`, `afterHook`, `afterAllHook`. Such an
  enforcer, or a redeemer that is a contract, can call `redeemDelegations` again. This is the
  path of finding 22.
- **The wallet's code, if the wallet is a contract**, on a redemption payout (ADR 0020). An EOA
  runs none.

What a nested execution can do now:

- Another execution on the same wallet, opened from a `beforeHook` or `afterHook` window, meets
  the open execution with another hash and reverts `ExecutionMismatch`
  (`test_RevertWhen_AnotherExecutionStartsBetweenHooks`). Snapshots never cross.
- The identical execution (same redeemer, same calldata) would join the open record and skip
  checks 7 and 8. Since the fix, the first `afterHook` marks the record as settling and a join
  after that reverts `NestedExecution`. Every `beforeHook` of a chain runs before its first
  `afterHook`, so no legitimate join comes that late. A nesting started from a `beforeHook`
  window completes (its `afterHook`s set the flag) before the outer chain's remaining
  `beforeHook`s, which always include the owner-signed root's QuestScope; that join reverts and
  the transaction with it. A nesting started from an `afterHook` window meets the flag at once.
  A nesting started from `beforeAllHook` or `afterAllHook` finds no record open and is checked in
  full like any execution; so does one started from a caveat placed before `QuestScope` on the
  first link (no record open yet) or after it in `afterHook` order (record already deleted):
  both executions are counted and the budget holds (reviewer's attack tests, fix round 1).
  A nesting started from the redemption payout (a contract wallet's `receive`) would join before
  any `afterHook`, so the flag alone does not cover it; the MultiVault's own reentrancy guard
  refuses the nested `redeem`/`deposit` (`ReentrancyGuardReentrantCall`, `0x3ee5aeb5`, on the
  13579 fork), which closes it. QuestScope relies on that guard (finding 26). Pinned by `test_RevertWhen_IdenticalExecutionNestsBetweenBeforeHooks`,
  `test_RevertWhen_IdenticalExecutionStartsWhileSettling`, the fork tests
  `test_Fork_RevertWhen_RedeemerReentersWithTheSameDeposit`, `…WithTheSameRedemption`,
  `test_Fork_RevertWhen_RelayEnforcerReenters`, and the invariant `invariant_NoNestedExecution`.
  The fix rests on one property of the app's signing: the owner's root link carries QuestScope
  and no caveat after it that calls out (the app signs AllowedTargets, AllowedMethods,
  QuestScope, in that order).
- An owner execution (redeemer = wallet) never opens or joins the record; an owner redemption
  only lowers counts (idempotent cap).
- The wallet's balance during a payout: the measured payout is the balance change. A
  wallet-contract can skew it only for its own voice (spend: less credited back, floored; receive:
  more). An enforcer on the redeemer's link could send TRUST to the wallet during the window and
  so lower the net by what it gives the owner: a gift to the owner that widens the delegate's
  budget by exactly that gift, never by the owner's own TRUST. Pinned by
  `test_Net_WalletBalanceDropReturnsNothing` and `test_Net_FloorsAtZero`.
- The delegate's own gas: bought from `tx.origin` before execution starts and refunded after
  it ends, so it never moves any balance between the hooks. When the redeemer is the wallet,
  the execution is the owner's and nothing is measured.

Checks-effects: in `beforeHook` every check, then the lock write, then the counter writes of
the first link, then each link's budget comparison; all external calls before them are view.
Clean pass.

### Access control

- `beforeHook` and `afterHook` are permissionless by design, like every framework enforcer.
  Every write is namespaced by `msg.sender`: the lock, both counters, the open execution and
  the snapshots. A direct caller can only open, close or count in its own namespace. A caller that is not
  the canonical `DelegationManager` writes only in its own namespace; the resolution script and
  the app read the lock under `0xdb9B…dB3` (`lockHolder(manager, quest, wallet)`).
  Test: `test_Lock_IsKeyedPerManagerQuestAndWallet`.
- No owner, no admin, no pause, nothing upgradeable, nothing renounceable. Deliberate: a bug fix
  means a new caveat and re-signed delegations (ADR 0003).
- `_redeemer` comes from the `DelegationManager` (`msg.sender` of `redeemDelegations`), which
  has already checked that it is the leaf delegate and that every signature and authority link
  holds. `QuestScope` trusts the canonical manager for that, as all framework enforcers do.

### Lock griefing (who can take a voice)

The lock is written before the execution, but in the same transaction: if the execution
reverts, the lock reverts with it (`test_Lock_NotTakenWhenAnotherCheckFails`, and the fork tests
where the framework reverts). To take wallet W's voice, an attacker must make an execution that
deposits or redeems with `receiver = W` succeed. The MultiVault refuses `receiver != sender`
unless W approved the sender (`approve`, spec ch. 5.1), and W approves only its own voting
account. So only a chain rooted at W's voting account, which W signed, can take W's voice.
A third party signing terms that name W as `wallet` gains nothing: its execution cannot credit W.

Reviewer note: "W approves only its own voting account" is an assumption QuestScope cannot
check. Any other sender W has approved on the MultiVault (another dApp, or a previous voting
account that was replaced without `approve(old, NONE)`) can root a chain for W's voice and take
W's lock. Likewise a delegation whose `delegate` is `ANY_DELEGATE` (`0x…a11`) lets any account
redeem in phase 2 and take the lock. Both are app-side rules (findings 9, 10).

### Integer arithmetic

No `unchecked` block, no division (so no rounding in the caveat). Arithmetic on the counters:

| Expression | Why it cannot misbehave |
| --- | --- |
| `net + value` (delegated deposit) | checked; a sum of TRUST amounts, far from 2^256 |
| `net > paid ? net - paid : 0` | saturating: the net floors at zero, a gain never widens the budget (`test_Net_FloorsAtZero`) |
| `balance > before ? balance - before : 0` | saturating: a balance drop credits nothing back (`test_Net_WalletBalanceDropReturnsNothing`) |
| `count - shares` (delegated redemption) | guarded by `shares > count` → `RedemptionExceedsDelegatedShares` just before |
| `count + held - before` (delegated deposit) | only when `held > before`; checked addition |
| `getShares + 1` (snapshot sentinel) | checked; a share balance of 2^256 - 1 reverts, never wraps |
| `--links` | only after the hash matched, which implies `links >= 1` |

Sign and fees: the net counts the deposit's gross value in and the payout net of exit fees
out, so fees consume budget: after deposit 0.8, redemption returning 0.495 and deposit 0.6, the
net is 0.905, not 0.9 (`test_Budget_DelegateReadjustsWithinOneTrust`, fork
`test_Fork_DelegateReadjustsWithinTheNetBudget` ≈ 0.9). Conservative for the owner: a delegate
never moves more than 1 TRUST of fresh TRUST net, and readjusting costs budget only by the
fees paid. Clean pass.

### Input validation

| Input | Trust | Validation |
| --- | --- | --- |
| `_terms` | signed by the delegator | exact length 128 (`InvalidTermsLength`), ABI-decoded; `budget = 0` means no cap (finding 17) |
| `_args` | redeemer, untrusted | ABI-decoded; quest and entries only feed `calculateTripleId`, whose result must equal the executed term id (or its counter) and carry the verifier's position |
| `_mode` | redeemer | single call type, default exec type only |
| `_executionCalldata` | redeemer | target = vault, selector one of four, receiver = terms wallet, 1..32 term ids, curve ids and amounts arrays of the same length (`BatchLengthMismatch`); a redemption's shares are the amounts bounded by the count |
| constructor | deployer | vault non-zero; five term ids non-zero; three phase atoms distinct |

Malformed calldata or args revert in the ABI decoder (empty revert data; tests
`test_RevertWhen_VoteCalldataIsTruncated`, `test_RevertWhen_ArgsAreMalformed`). Not checked by
design (ADR 0016): `minShares`, `minAssets`, and the curve id of the vote (finding 4; the count
is kept per curve, so another curve opens no extra room).

The deploy script checks the chain id, the vault's code and that each of the five term ids is
created on the vault, and reads every value from the environment (a missing one stops it).

### Front-running / MEV

- Order decides the lock holder (first redeemer wins, spec ch. 5.5). Nothing else depends on
  order. A delegate who sees the owner's pending vote in phase 2 can front-run it and take the
  voice; this is the accepted cost of ADR 0003 and is why phase 1 is owner-only.
- Anyone can create triples between signing and redemption. Activation, validation and phase
  are the verifier's positions, read live; triple existence never counts
  (`test_RevertWhen_QuestIsBackedByAnotherAccount`).
- `_args` cannot redirect a vote: ids are recomputed on chain (`test_RevertWhen_ArgsNameAnotherQuest`,
  fuzz `testFuzz_RevertWhen_TermIsNotTheEntryTriple`).

### Signature replay

`QuestScope` verifies no signature. Delegations are EIP-712 signed under the
`DelegationManager` domain (chain id + verifying contract) with a per-delegation `salt`; the
fork tests use one salt per delegation. Terms are inside the signed hash, args outside it,
which is why args carry only witnesses the caveat re-verifies.

### Oracles / external data: the verifier

The verifier's positions are the only authority `QuestScope` trusts (ADR 0006, 0008).

- **Verifier key compromised:** the attacker can activate any quest, validate any entry and
  move any quest's phase (open phase 2 early so delegates take locks before owners vote, or
  close voting). It cannot redirect TRUST: deposits still credit the owner's wallet, capped at
  1 TRUST net per voice delegation and quest by `QuestScope`'s budget (ADR 0026; the
  self-delegation is uncapped, ADR 0021, but only its own wallet redeems it), and a delegate
  redeems only what delegated deposits added (ADR 0025, 0027). A rogue verifier can open many
  quests, each with a fresh budget: the exposure per voice delegation is 1 TRUST per quest the
  verifier activates, all of it still on the owner's wallet. Mitigation: a new verifier
  means new terms, so new signatures; the verifier address is in every delegation's terms.
- **Position withdrawn mid-quest:** quest deactivated → `QuestNotActive`; entry unvalidated →
  `EntryNotValidated` (existing positions stay, new moves refused, including redemptions:
  an owner cannot pull TRUST out of an unvalidated entry through the delegation, only directly
  from the wallet); phase position withdrawn → `NoActivePhase`. Two phase positions →
  `AmbiguousPhase`, the quest is frozen until the verifier fixes it.
- **Verifier approvals (reviewer note):** shares are non-transferable and a deposit with
  `receiver = verifier` needs the verifier's MultiVault approval. If the verifier ever calls
  `approve(X, DEPOSIT|BOTH)`, X can mint verifier shares on any triple: activate quests,
  validate entries, or put a quest into `AmbiguousPhase`. Operational rule: the verifier never
  approves anyone (finding 11).
- **Phase boundary window (reviewer note):** the verifier moves the phase in two transactions
  (redeem old, deposit new). In between the quest is `NoActivePhase` (or `AmbiguousPhase` if it
  deposits first). This is harmless but visible to users; the window should stay short.
- **Curve change:** the default curve is read live each call; positions on the old default
  curve no longer count (`test_RevertWhen_VerifierStakeIsOnAnotherCurve`). A governance curve
  change mid-quest freezes voting until the verifier re-deposits on the new default curve.

### DoS via unbounded loops

Five loops (entry validation, debit, snapshot, credit, owner cap), each over the execution's
term ids, bounded by `MAX_TERMS_PER_CALL = 32` (`TermCountOutOfRange`; tests at 0, 32, 33+). Phase reading is three fixed reads. No view
returns a dynamic array beyond `getArgsInfo`, a pure decoder of caller input.

### Upgradeability

Nothing upgradeable: no proxy, no `delegatecall`, no `selfdestruct`. The voting accounts are
ERC-1967 proxies of the framework's `HybridDeleGator`; that is framework code, out of scope.

### Events

| Write | Event |
| --- | --- |
| `_lockHolders` | `VoiceLocked` (`test_Lock_FirstRedeemerTakesItAndEmits`) |
| `_delegatedShares` (`_setShares`) | `DelegatedSharesSet` (`test_Count_*` with `expectEmit`) |
| `_delegatedNet` (`_setNet`) | `DelegatedNetSet` (`test_Count_DelegatedDepositAddsTheSharesItMinted`, `test_Count_DelegateRedeemsWithinTheCount`) |
| `_openExecutions`, `_shareSnapshots` | none: bookkeeping between the hooks of one execution, written by the first `beforeHook` and deleted by the last `afterHook` of the same transaction; nothing of it survives the transaction (finding 19) |

Immutables are set in the constructor.

## Findings and notes

| # | Severity | Item | Status |
| --- | --- | --- | --- |
| 1 | Info | The lock survived into phase 3: a member whose voice a delegate took in phase 2 could not deliberate on it. | Decided: ADR 0023 (accepted), separate deliberation lock (`test_Deliberation_*`, `test_Fork_OwnerDeliberatesOnAVoiceADelegateLocked`) |
| 2 | Info | Redemptions through a delegation pay the owner's wallet, not the voting account (`test_Fork_G4_HolderEditsUntilPhase2Ends`). The receiver check is what guarantees it. | Decided: ADR 0020 (accepted) |
| 3 | Info | The 1 TRUST cap is cumulative per delegation hash and redemptions do not restore it (`test_Fork_VoiceDelegationCapIsCumulativeAcrossEdits`). Affects the caveat set, not `QuestScope`. | Decided: ADR 0021 (accepted): the self-delegation carries no cap (`test_Fork_SelfDelegationSpendsMoreThanOneTrust`); then superseded by ADR 0026 (accepted): the cap is `QuestScope`'s net budget per quest (`test_Budget_*`, `test_Fork_DelegateReadjustsWithinTheNetBudget`) |
| 4 | Info | The vote's curve id is not constrained. | Reported |
| 5 | Info | A voting account revokes with no bundler by having its wallet submit the user operation to `EntryPoint.handleOps` (`_revoke` in the fork suite). | Verified on fork |
| 6 | **Medium** | `QuestScope.sol:259-265`: redemptions are unbounded in amount and are not limited to shares deposited through the system. A phase-2 holder can `redeem`/`redeemBatch` every share the owner's wallet holds on any validated entry of the quest, FOR or AGAINST, on any curve. That includes stakes the wallet made directly in the app (`lib/intuition/multivault.ts`, nomination stake). `value = 0`, so the 1 TRUST cap does not apply, and the lock can be taken without spending any TRUST. The TRUST returns to the wallet (ADR 0020), but the owner pays exit fees and loses positions they never delegated. This exceeds the letter of G6 ("at most 1 TRUST"). | Closed by ADR 0024, then by ADR 0025, 0026 and 0027 (accepted): a delegate redeems only the shares delegated deposits added on the voice, quest, term and curve, capped to the wallet's shares (`RedemptionExceedsDelegatedShares`; `test_RevertWhen_DelegateRedeemsTheOwnersOwnShares`, `test_RevertWhen_DelegateRedeemsAfterADirectSale`, `test_RevertWhen_DelegateRedeemsSharesTheOwnerRestaked`, `test_Fork_G6_RevertWhen_DelegateRedeemsBeyondTheCount`); a zero-share redemption passes the count but the vault refuses it (`MultiVault_DepositOrRedeemZeroShares`, `test_Fork_RevertWhen_DelegateTakesAFreeVoiceWithAZeroRedemption`), so a delegate cannot take a free voice's lock without moving TRUST; deposits are bounded by the 1 TRUST net budget per quest (ADR 0026) |
| 7 | Low | `QuestScope.sol:138-141`: the constructor does not reject `_phasePredicateId == _bestOfId`, or a phase atom equal to `_bestOfId`/`_phasePredicateId`. If the predicate equals `best of`, a phase triple `(quest, best of, phase)` has the same shape as the activation triple, and a phase atom equal to the collection would make activation and phase one position. This is a guard against a mistaken deployment environment. | Fixed: `DuplicateTermId`, `test_RevertWhen_ConstructorIdsOverlap` |
| 8 | Low | `script/DeployQuestScope.s.sol:147-181`: no NatSpec on `run`, `_requireTerm` or the three errors (solidity.md). `_requireTerm` uses `isTermCreated`, which accepts a triple id for an atom parameter; the vault has `isAtom(bytes32)`. The script writes no per-chain JSON manifest (security.md, deployment posture). It has 0% coverage (not public surface, but untested). | NatSpec added; `isAtom` check (`NotAnAtom`) added and re-run on the anvil fork; manifest moved to the testnet deployment task (needs the user's go); script coverage is its anvil run |
| 9 | Low (app) | Lock squatting through any other MultiVault approval of the wallet (see "Lock griefing" note). Onboarding must check for and revoke stale approvals, e.g. of a replaced voting account. | Open, app side |
| 10 | Info (app) | `ANY_DELEGATE` delegations let anyone redeem in phase 2 and take the lock; `QuestScope` cannot see the delegate. The app must never sign one. | Open, app side |
| 11 | Info (ops) | The verifier must never `approve` any sender on the MultiVault (see the verifier section). | Open, ops |
| 12 | Info | `beforeHook` is callable by anyone and then emits `VoiceLocked` with `delegationManager = caller`. The resolution script and the app must filter on topic1 = canonical `DelegationManager` `0xdb9B…dB3`, or they will read spoofed locks. | Open, script side |
| 13 | Info | A `broadcast/DeployQuestScope.s.sol/13579/` record exists (QuestScope `0x74aa…eb36`, block 9,537,407). There is no code at that address on the live 13579 (checked with `cast code` on 2026-12-05), so it is a local fork rehearsal. `broadcast/` is git-ignored; do not record that address in a manifest. | Noted |
| 14 | Info | `QuestScope` cannot see the jury: in phase 3 any owner passes check 5 and takes its own deliberation lock, jury or not (ADR 0017, Q5 open). Harmless to the result: the script counts jury voices only at the end of phase 3, and the community signal is read at the end of phase 2. | Noted, script side |
| 15 | Info | The deliberation lock can only ever hold the owner, so it never refuses anyone; it costs one cold write (~20k gas) on each owner's first phase-3 move and serves as the `VoiceLocked(..., Deliberation, owner)` record. Accepted cost of ADR 0023. | Noted |
| 16 | **High** (spec) | `QuestScope.sol:228` and the fork suite implement ADR 0024 (delegates never redeem), which ADR 0025 (accepted) supersedes in part; spec G4, G6, ch. 5.3 and ch. 5.5 check 7 now require counted delegate redemptions. Stricter than the spec, not exploitable, but G4/G6 lack their checks as written. See "Contract-reviewer pass after ADR 0024". | Closed: ADR 0025, 0026 and 0027 implemented (see "After ADR 0025, 0026 and 0027") |
| 17 | Info (app) | A `budget` of 0 in `QuestScope`'s terms sets no cap (ADR 0016). A voice delegation or relay signed with 0 lets its delegates spend the voting account's TRUST without limit, within the other checks. The app must sign `1e18` on every voice delegation and relay, `0` only on self-delegations and leaves. | Open, app side |
| 18 | Info | Fees count against the budget: the net counts gross deposits in and payouts net of exit fees out, so each readjustment spends the fees from the budget (net 0.905 after 0.8 in, 0.495 back, 0.6 in). Conservative. | Noted (ADR 0026 consequence) |
| 19 | Info | `_openExecutions` and `_shareSnapshots` are written without an event. They are intra-transaction bookkeeping, deleted by the last `afterHook` of the same execution; no value survives the transaction. Deliberate exception to "an event on every state change". Solc 0.8.23 has no `tstore` (compiler change needs an ADR, solidity.md). | Recorded: ADR 0018 (Proposed) |
| 20 | Info | Corrected after finding 22: two kinds of foreign code run between the hooks, the wallet's (if a contract, on a redemption payout) and any enforcer on a link the redeemer's side signed. The wallet can skew the measured payout of its own voice; an enforcer can only send TRUST to the wallet, which widens the delegate's budget by exactly what it gave the owner. A nested delegated execution on the same wallet reverts (`ExecutionMismatch` if different, `NestedExecution` if identical). | Noted |
| 21 | Info (gas) | A delegated execution writes three fresh slots for the open execution (hash, links, balance) and one per deposited term for the snapshot, all cleared in the transaction (EIP-3529 refunds in part). Packing `links` and `walletBalance` into one slot would save about 20k gas on the first link; not done (casts, and the refund recovers most of it). | Noted |
| 22 | **Critical** | `QuestScope.sol:551-554` (`_openDelegated`, join branch): a redeemer that is a contract, and also an enforcer on a link it signs itself, re-enters `redeemDelegations` from its own `beforeHook` with the identical `(redeemer, executionCalldata)`. The nested execution joins the open record instead of opening its own, so it skips the net increase (check 8) and the share debit (check 7), then runs in full. Reproduced on the 13579 fork with the real `DelegationManager` and `HybridDeleGator`: 4.5 TRUST deposited from A's voting account under a 1 TRUST budget (net recorded 0.9); the owner's own portal shares redeemed by the delegate (0.494 owned, 0.099 delegated, 0.198 left). Refutes the "counts once per execution" claim and finding 20's "only the owner's code runs" premise. | Closed: a `settling` flag set by the first `afterHook`; a join after it reverts `NestedExecution` (see "After the contract-reviewer pass on ADR 0025-0027"). The PoC is ported as three fork regressions, each failing without the fix |
| 23 | **Medium** | `QuestScope.sol:608-621` (`_debitShares`) / ADR 0027: a direct sale on the vault followed by a direct restake (both outside `QuestScope`, e.g. the Intuition portal) leaves the count intact and the wallet's shares at or above it; the cap in `_debitShares` then lets a delegate redeem up to the old count out of the owner's restaked shares. ADR 0027 claims the rule "holds in every order of moves"; this order breaks it. Bounded by the count (what delegations deposited); TRUST returns to the wallet, the owner pays exit fees and loses the position. | Accepted: ADR 0029 (user decision). Documented by `test_DirectVaultMovesAreOutsideQuestScope_RestakeKeepsTheCount`. The app-side notice to the owner (where the voice went, by whom) is rollout step 3, not this task |
| 24 | Low | `test/QuestScope.invariant.t.sol`: the handler swallows every revert (`Reverts 0` in the run table hides how many calls were accepted), never makes a direct vault move and never nests an execution. Its `count <= wallet shares` invariant is false on chain after a direct sale; it holds only because the handler cannot sell. The two paths behind findings 22 and 23 are outside the model. | Closed: the handler no longer swallows reverts (refused calls show in the metrics table: about 90 delegated and 560 owner executions accepted per campaign), adds `directMove` (direct sale or restake) and `nest`; the shares invariant is restated (see below); finding 22 regressions are fork tests |
| 25 | Info (app) | The finding 22 fix needs the owner-signed root link to carry `QuestScope` and no caveat after it that calls out: the root's `QuestScope.beforeHook` is the join that refuses a nesting started on a redeemer-signed link. The app signs AllowedTargets, AllowedMethods, QuestScope, in that order; it must never sign a voice delegation without `QuestScope` or with a foreign enforcer after it. | Open, app side |
| 26 | Info | A nesting from the redemption payout (contract wallet `receive`) joins before any `afterHook`, so `settling` does not refuse it; the MultiVault's reentrancy guard does (`0x3ee5aeb5`, reviewer's fork attack test). External invariant: a vault without that guard would reopen finding 22 for contract wallets. | Noted |
| 27 | Low | `test/QuestScope.invariant.t.sol`: accepted calls show only in the metrics table (about 88 delegated, 620 owner per campaign, rerun 2026-12-05); no ghost counts them and no `afterInvariant` asserts they are nonzero, so a change that made every delegate call revert would pass silently. | Closed with a deviation: ghosts `acceptedDelegatedDeposits` and `acceptedDelegatedRedemptions` in the handler. `afterInvariant` runs per run, not per campaign, and "both above 0 in every run" is false by design (a run where the owner votes first, or none reaches phase 2, has no delegated move), so it asserts instead that delegated moves were accepted exactly when a delegate holds the voting lock; `test_Handler_AcceptsDelegatedDepositsAndRedemptions` pins that both delegated paths accept; the metrics table shows campaign totals |
| 28 | Low | `foundry.toml:6-8` still says the vault "uses TSTORE/TLOAD, so the test EVM must run Cancun"; ADR 0015 now says `0x2Ece` needs no Cancun opcode (the fork suite passes with `FOUNDRY_EVM_VERSION=shanghai`, re-checked). `IMultiVault.sol:7-9` cites `0xF76d` as the probe source; every one of its 16 selectors is in the `0x2Ece` implementation `0x7b32…2f94` bytecode (reviewer check). | Closed: `foundry.toml` now states the real reason (the chain runs Cancun; not needed on `0x2Ece`, ADR 0015); `IMultiVault` NatSpec cites `0x2Ece` / ADR 0028 |

## Gas (fork of 13579, block 9,537,405, vault 0x2Ece…AB91 per ADR 0028; finding 22 fix)

Execution gas from `forge test -vvvv` traces, before EIP-3529 refunds (the open execution and
the snapshots are deleted in the same transaction, which refunds part of their writes).

| Measure | Gas |
| --- | --- |
| Deployment | 2,227,597 (10,895 bytes) |
| Owner's own vote, 1 link, deposit: `redeemDelegations` / QuestScope (before + after) | 396,645 / 75,390 (70,611 + 4,779) |
| First delegated deposit, B for A, 2 links: `redeemDelegations` | 555,607 |
| same, QuestScope: first link `beforeHook` (lock, net, snapshot, open execution) | 149,897 |
| same, QuestScope: second link `beforeHook` / `afterHook` (root; leaf settles the count) | 26,400 / 6,082, 37,427 |
| Delegated redemption under the count, 2 links: `redeemDelegations` | 363,447 |
| same, QuestScope: `beforeHook` (cap, debit, balance) + second link + `afterHook` x2 (net) | 91,520 + 26,067 + 6,132 + 10,191 |
| Delegated deposit on a second term, 2 links: `redeemDelegations` | 443,994 |
| C for A through B, 3 links, deposit / redemption: `redeemDelegations` | 668,754 / 474,661 |
| Owner redemption, `afterHook` with the ADR 0027 cap (nothing delegated) | 7,597 |
| `beforeHook`, unit, owner, 32-term batch (mock vault) | 218,694 |

The `settling` flag shares a slot with the link count (`uint128 links; bool settling`), so the
fix adds a warm write in the first `afterHook` (about 400 gas: the root's `afterHook` went from
5,707 to 6,082 on the deposit). The vault change moved the other figures (0x2Ece's own costs).

## Tests

- Unit (`test/QuestScope.t.sol`, mock vault that mints one share per wei and pays 99% on
  redemption): 81 tests, every custom error with `vm.expectRevert`, fuzz on terms length,
  target, selector, receiver, term id, redeemer, batch size, redeemed shares against the count,
  and two deposits against the budget (512 runs). The full DelegationManager order is simulated
  (`_vote`: every `beforeHook`, the call, every `afterHook`), on 1-, 2- and 3-link chains, and
  nested between hooks (finding 22). `test_DirectVaultMovesAreOutsideQuestScope_RestakeKeepsTheCount`
  documents finding 23 as it behaves.
- Invariant (`test/QuestScope.invariant.t.sol`, 128 runs x 32 depth, real deposits and
  redemptions through the mock; actions `setPhase`, `voteAsOwner`, `voteAsDelegate`,
  `directMove`, `nest`): the lock holder is the first accepted redeemer per stage, the
  deliberation lock is the owner's; per term, count + shares delegates redeemed <= shares
  delegated deposits minted, and an accepted delegated redemption leaves the count within the
  wallet's shares; the net never exceeds the budget after an accepted delegated deposit; no
  nested identical execution goes through. Refused calls revert, so the metrics table shows
  the accepted ones (about 90 delegated, 560 owner per campaign). With the finding 22 fix
  removed, three of the four invariants fail.
- Fork (`test/fork/QuestScope.fork.t.sol`, vault 0x2Ece per ADR 0028): 27 tests on the real
  vault, `DelegationManager`, enforcers and `HybridDeleGator`; G3, G4, G5 (both cases), G6 (one
  test per bound, the redemption bound "beyond the count"), ADR 0025-0027 on a 2- and 3-link
  chain and on two executions in one `redeemDelegations`, finding 22 re-entry from a leaf
  (deposit, redemption) and from a relay (`test/fork/Reenterer.sol`).
- Coverage of `src/QuestScope.sol`: see the last section.

## Contract-reviewer pass (2026-12-05)

Re-run in the worktree with forge 1.7.1 (`forge build --force`: no warnings; artifact metadata
confirms solc 0.8.23, `evmVersion` shanghai, optimizer 200).

- `forge test -j 1`: 65 passed, 0 failed. That is 48 unit, 1 invariant (128 runs x 32 depth,
  4,096 calls) and 16 fork tests at block 9,537,405.
- `forge coverage --report lcov`: `src/QuestScope.sol` 100% lines (90/90), statements
  (126/126), branches (25/25), functions (13/13). `script/DeployQuestScope.s.sol` 0% (finding 8).
- `forge test --gas-report`: deployment 1,277,044 gas (6,375 bytes). `beforeHook` min 27,516,
  median 32,290, max 237,298 (32-term batch, mock vault). `currentPhase` max 29,463.
- Spec ch. 3 goals that name a Foundry test: G4 (`test_RevertWhen_SecondRedeemerUsesAHeldVoice`,
  `test_Lock_HolderEditsTheSplit`, `test_Fork_G4_HolderEditsUntilPhase2Ends`). G5, both cases
  (`test_Fork_G5_*`). G6, one test per bound: validated entry, active quest, owner's credit,
  1 TRUST (`test_Fork_G6_*`). G3 has fork test `test_Fork_G3_FirstVoterHoldsTheVoice`. All present.
- Solidity rules: layout order, custom errors, NatSpec on the public surface of `QuestScope`
  and `IMultiVault`, one event per storage write, no dead or commented-out code: pass. The
  script lacks NatSpec (finding 8).

The known open questions at review time (lock into phase 3, Q-a, Q-b, Q-c, vote curve id) are handled as the
ADRs describe; Q-a and Q-b are since decided by ADR 0020 and 0021. Finding 6 is next to Q-a but distinct: Q-a is where redeemed TRUST goes, finding
6 is how much a delegate may redeem and from which positions.

### Verdict

**FAIL.** There is no Critical or High finding. The block is finding 6 (Medium): fix it, or
accept it explicitly in an ADR, which also amends G6's wording. Findings 7 and 8 should be fixed
before the testnet deployment. Findings 9-12 go to the app, ops and resolution-script tasks.

### After the review (task B, 2026-12-05)

Findings 7 and 8 addressed (see the table). `forge test -j 1`: 66 passed (49 unit, 1 invariant,
16 fork). `src/QuestScope.sol` coverage: 100% lines (94/94), statements (140/140), branches
(26/26), functions (13/13). Finding 6 stays open: choosing between owner-only redemptions and
accepting unbounded redemptions changes what a delegate may do (spec ch. 5.3, G6), so it goes to
the user. The verdict stays FAIL until it is decided.

### After ADR 0020 and 0021 (2026-12-05)

The fork suite builds the self-delegation without `NativeTokenTransferAmountEnforcer`; voice
delegations and relays keep the 1 TRUST cap. G6's 1 TRUST test exercises the cap of `A -> B`.
New fork test `test_Fork_SelfDelegationSpendsMoreThanOneTrust` (2.1 TRUST spent through one
self-delegation); `test_Fork_QbPremise_*` became `test_Fork_VoiceDelegationCapIsCumulativeAcrossEdits`.
No `QuestScope` change. `forge test -j 1`: 67 passed (49 unit, 1 invariant, 17 fork); coverage
of `src/QuestScope.sol` unchanged at 100%. Finding 6 remains open.

### After ADR 0022 and 0023 (2026-12-05)

- **State change.** The lock is now keyed by `(msg.sender, quest, wallet, stage)`, `stage` being
  `Voting` (phases 1-2) or `Deliberation` (phase 3, ADR 0023). Still one storage write per
  first use of a stage, after every external call (checks-effects unchanged).
- **Events.** That write is paired with `VoiceLocked(delegationManager, questId, wallet, stage,
  holder)`; `stage` is unindexed data. `VoiceHeldByAnother` carries the stage. The
  resolution-script note (finding 12) still holds: topic1 is still the calling manager, so the
  script filters topic1 on `0xdb9B…dB3` and then reads `stage` from the data.
- **Access.** Only the owner passes check 5 in phase 3, so the deliberation lock is always the
  owner's (invariant `invariant_HolderIsTheFirstAcceptedRedeemer` now checks both stages and
  that the deliberation holder is the owner or unset). The voting lock keeps its phase-2 holder;
  if the verifier moved a quest back to phase 2, that holder alone could move the voice
  (`test_Deliberation_DoesNotFreeTheVotingLock`).
- **G5 wording.** A voted voice is frozen until the end of phase 2, then its owner deliberates
  (`test_Fork_G5_VotedVoiceFrozenAfterRevocation`, `test_Fork_OwnerDeliberatesOnAVoiceADelegateLocked`).
- **ADR 0022.** The fork suite's per-voice leaves already match it: carrier's voting account to
  carrier's wallet, voice owner's wallet in the `QuestScope` terms, parent hash as `authority`,
  no spending cap.
- **Gas** (fork): deployment 1,351,603 (6,812 bytes); `beforeHook` one link, first use 70,016;
  first link of a chain 52,972; following links 23,905; first deliberation move 51,007.
- `forge test -j 1`: 70 passed (51 unit, 1 invariant, 18 fork); `src/QuestScope.sol` coverage
  100% lines (94/94), statements (140/140), branches (26/26), functions (13/13). Finding 6
  remains open.

## Contract-reviewer pass after ADR 0020-0023 (2026-12-05)

Re-run in the worktree (base `bdf4488f`, uncommitted), forge with solc 0.8.23, `forge build
--force`: no warnings.

- `forge test -j 1`: 70 passed, 0 failed (51 unit, 1 invariant with 2 handler functions over
  both stages, 18 fork at the pinned block).
- `forge coverage`: `src/QuestScope.sol` 100% lines (94/94), statements (140/140), branches
  (26/26), functions (13/13). `script/DeployQuestScope.s.sol` 0% (not public surface; exercised
  by its anvil-fork run, finding 8).
- `forge test --gas-report`: deployment 1,351,615 gas (6,812 bytes). `beforeHook` min 27,516,
  median 60,254, max 237,298 (32-term batch, mock vault). `currentPhase` max 29,463.
  `lockHolder` 3,083.

Threat model on the stage key and events:

- **Reentrancy:** unchanged. Every external call is a `STATICCALL` to the immutable vault and
  precedes the single write `_lockHolders[msg.sender][quest][wallet][stage]`. Clean.
- **Access control:** the stage is derived from the live phase (`Deliberation` iff phase 3),
  never from caller input; `msg.sender` still namespaces the write. Phase 3 admits only
  `_redeemer == terms.wallet`, so a delegate can never write the deliberation lock (unit
  `test_RevertWhen_Phase3RedeemerIsADelegate`, `test_Deliberation_*`; invariant asserts the
  deliberation holder is the owner or unset). Clean.
- **Integer arithmetic:** no new arithmetic; the enum key is bounds-checked by the ABI decoder
  on `lockHolder` (a stage value above 1 reverts). Clean.
- **Input validation:** no new input; `Stage` is internal. Clean.
- **Front-running / MEV:** the phase-2 race for the voting lock is unchanged (ADR 0003); phase 3
  has no race since only the owner can take its lock. Clean.
- **Signature replay:** no signed payload added. ADR 0022 leaves in the fork suite carry the
  voice owner's wallet in the terms, the parent hash as `authority` and a distinct salt. Clean.
- **Oracle (verifier):** a verifier moving a quest from phase 3 back to phase 2 hands the voice
  back to its phase-2 holder, not the owner (`test_Deliberation_DoesNotFreeTheVotingLock`);
  this is within the existing "verifier key compromised" note. Clean.
- **DoS:** no new loop. Clean.
- **Upgradeability:** none. Clean.
- **Events:** the one write is paired with `VoiceLocked(delegationManager, questId, wallet,
  stage, holder)` (three indexed, `stage` in data); `VoiceHeldByAnother` carries the stage.
  Emission tested for both stages, absence of a second event tested for both. Clean.

Solidity rules: layout, NatSpec on the public surface (including `Stage`, `lockHolder`, the
event's new parameter), custom errors only, no dead code: pass. Spec ch. 3 Foundry checks (G3,
G4, G5 both cases, G6 per bound) all present and green. ADR 0017 (Proposed) text matches the
code; the spec ch. 5.5 lock paragraph matches ADR 0023.

New items: findings 14 and 15, both Info, no action on the contract.

### Verdict

**FAIL**, on finding 6 alone. It is Medium and deliberately open pending the user's decision
(restrict redemptions, or accept them in an ADR that amends G6). No other contract-side finding
is open: 7 and 8 are fixed, 1-3 decided, 4, 5, 13-15 informational. Findings 9-12 remain open
on the app, ops and resolution-script side and do not block this contract. Once finding 6 is
fixed or accepted in writing, this review becomes PASS with no further contract change needed.

### After ADR 0024 (2026-12-05): finding 6 closed

- **Rule.** `beforeHook` refuses `redeem` and `redeemBatch` unless the redeemer is the terms'
  `wallet` (`DelegateCannotRedeem(redeemer, wallet)`), in every phase, after the phase check and
  before the lock, so a refused delegate takes no lock. A delegate can no longer touch a position
  the owner took, and taking a voice costs it at least one deposit (`minDeposit`), counted
  against the 1 TRUST cap.
- **Two layers.** Voice delegations and relays allow `deposit` and `depositBatch` only
  (AllowedMethods); self-delegations, per-voice leaves included, allow all four. Hooks run leaf
  to root, so on a chain the leaf's `QuestScope` refuses a delegate's redemption first; the
  voice delegation's AllowedMethods refuses it too (`test_Fork_G6_RevertWhen_DelegateRedeems`
  checks both). `test_Fork_RevertWhen_DelegateRedeemsUnderWideMethods` shows `QuestScope` alone
  holds when a voice delegation was signed with redeem allowed.
- **G4.** A delegate holder edits by adding (`test_Lock_DelegateHolderEditsTheSplitByAdding`,
  `test_Fork_G4_DelegateHolderEditsByAddingUntilPhase2Ends`); the owner edits both ways
  (`test_Lock_OwnerEditsTheSplitBothWays`, `test_Fork_G4_OwnerEditsBothWays`,
  `test_OwnerRedeemsInEveryPhase`). The invariant now also checks that no non-owner redemption
  is ever accepted.
- **G6 bounds on the fork:** validated entry, active quest, owner's credit, 1 TRUST, never redeem:
  one test each (`test_Fork_G6_*`).
- `forge test -j 1`: 77 passed (55 unit, 1 invariant, 21 fork). `src/QuestScope.sol` coverage
  100% lines (96/96), statements (144/144), branches (27/27), functions (13/13). With finding 6
  closed, no finding of Medium or higher remains open; a fresh `contract-reviewer` pass is due.

## Contract-reviewer pass after ADR 0024 (2026-12-05)

Re-run in the worktree (base `bdf4488f`, uncommitted). `forge build --force`: solc 0.8.23, no
warnings.

- `forge test -j 1`: 77 passed, 0 failed (55 unit, 1 invariant, 21 fork at the pinned block).
- `forge coverage`: `src/QuestScope.sol` 100% lines (96/96), statements (144/144), branches
  (27/27), functions (13/13). `script/DeployQuestScope.s.sol` 0% (not public surface, finding 8).
- `forge test --gas-report`: deployment 1,380,411 gas (6,945 bytes). `beforeHook` min 27,516,
  median about 60,460, max about 237,000 (32-term batch, mock vault). `currentPhase` max 29,463.
  `lockHolder` 3,083.

Threat model on `DelegateCannotRedeem` (`beforeHook` line 228):

- **Reentrancy:** no new external call; `isRedemption_` comes from the selector already decoded
  in `_validateExecution`. The single write stays last. Clean.
- **Access control / ordering:** phase check (line 225) then redemption check (line 228) then
  the lock (line 230). In phases 1 and 3 a non-owner already fails `RedeemerNotOwner`; in phase
  2 a non-owner redemption fails `DelegateCannotRedeem` before `_lock`, so it takes no lock
  (`test_RevertWhen_DelegateRedeems` asserts the lock stays unset). `_redeemer` is the
  `msg.sender` of `redeemDelegations`, not spoofable. Clean.
- **Bypasses:** `redeem` and `redeemBatch` are both flagged by selector; every other selector
  fails `InvalidMethod`. Batch call type is refused (`InvalidExecutionMode`), so one execution
  cannot mix a deposit and a redemption. Several chains in one `redeemDelegations` are checked
  one execution at a time (v1.3.0 runs before, execute, after per batch item). `_args` carries
  only atom ids and cannot change the selector or the redeemer. Each link checks its own terms;
  a relay signed with another `wallet` fails `InvalidReceiver` against the root's terms. A chain
  that cycles back to the owner (A to B to A) redeems with `redeemer == wallet` on A's own
  voting account, which is the owner's right. Clean.
- **Integer arithmetic, DoS, upgradeability, signature replay, oracle:** unchanged. Clean.
- **Input validation:** unchanged; the redemption flag is derived, not supplied. Clean.
- **Front-running / MEV:** a delegate can no longer unwind the owner's positions, so the phase-2
  race only decides who adds. Clean.
- **Events:** no new state; the new path only reverts. Clean.

Solidity rules: custom error with NatSpec, layout, no dead code: pass. Nit: the `beforeHook`
`@dev` lists checks as "5 ... 7 ... 6", which matches execution order but not the spec
numbering; acceptable.

Finding 6 is closed under ADR 0024: tested at unit, invariant (`delegateRedemptions == 0`) and
fork level, including a voice delegation signed with redeem allowed.

### Finding 16 - High (spec conformance) - the contract implements a superseded rule

ADR 0025 (Accepted, 2026-12-05, on the main checkout) supersedes ADR 0024 in part: a delegate
may redeem up to the shares that delegated deposits added per `(manager, quest, wallet, term,
curve)`. The current spec follows it: G4 ("a delegate holder withdraws only what delegations
deposited"), G6 ("never redeem more than delegations deposited"), ch. 5.3 (voice delegations
allow all four methods) and ch. 5.5 check 7. `QuestScope` refuses every delegate redemption,
and the fork suite builds voice delegations with deposit methods only. The code is stricter
than the spec, so it is not exploitable, but G4 and G6 as written have no passing Foundry check
and the delegation encoding in the fork suite contradicts ch. 5.3. Blocks merge until either
ADR 0025 is implemented (and re-reviewed) or the user reverts to ADR 0024 in a new ADR and the
spec is restored.

Notes for an ADR 0025 implementation (to be checked at its review):

- `beforeHook` and `afterHook` run on every link carrying `QuestScope`; a delta added per link
  would count a two-hop chain's deposit two or three times. Count once per execution (one link,
  or a snapshot keyed so later links skip).
- The count is not reduced when the owner redeems delegated shares through the self-delegation;
  after the owner re-stakes on their own, a delegate could redeem up to the stale count from the
  owner's own shares. The ADR's vault-balance bound does not cover that. Decide whether owner
  redemptions decrement the count (floored at zero) or cap it at the wallet's live shares.
- The new storage write in `afterHook` needs its event, and the owner/delegate split of the count
  must be fuzzed and covered by an invariant (count never exceeds delegated deposits minus
  delegated redemptions).

### Verdict

**FAIL** on finding 16 alone (spec conformance, High). Security of the code as written: clean,
finding 6 closed. Findings 9-12 remain open on the app, ops and resolution-script side and do not
block the contract; 1-3 decided; 4, 5, 13-15 informational; 7 and 8 fixed.

## After ADR 0025, 0026 and 0027 (2026-12-05): findings 6 and 16 closed

What changed in `src/QuestScope.sol`:

- Terms gain `uint256 budget` (128 bytes). `DelegateCannotRedeem` is gone; new errors
  `RedemptionExceedsDelegatedShares`, `BudgetExceeded`, `ExecutionMismatch`,
  `BatchLengthMismatch`; new events `DelegatedSharesSet`, `DelegatedNetSet`; new views
  `delegatedShares`, `delegatedNet`; `afterHook` implemented.
- The calldata decoder reads curve ids and redeemed shares (ADR 0016).
- Counting rule (ADR 0017): once per execution, through an open execution keyed by
  `(DelegationManager, wallet)` and identified by `keccak256(redeemer, executionCalldata)`;
  first link moves what is known before the call, last link settles what the call revealed.
  The rule does not depend on knowing which link is the root.
- ADR 0027: a delegated redemption first caps the count to the wallet's current shares; an
  owner redemption caps it to the shares left after the call.

Caveat set (fork suite, spec ch. 5.3): every link carries `AllowedTargetsEnforcer` (vault),
`AllowedMethodsEnforcer` (the four methods) and `QuestScope` (budget `1e18` on voice delegations
and relays, `0` on self-delegations and leaves). No `NativeTokenTransferAmountEnforcer`.

Hazards asked for, and where they are pinned:

| Hazard | Pin |
| --- | --- |
| Double counting on a 3-link chain | `test_Chain_ThreeLinksCountOnce`, `test_Fork_ChainOfThreeLinksCountsOnce` |
| Two executions on one voice in one `redeemDelegations` | `test_TwoExecutionsOnOneVoiceCountEach`, `test_Fork_TwoExecutionsOnOneVoiceInOneTransaction`; `test_Fork_TwoVoicesInOneTransaction` (A's voice counted once, B's own never) |
| Crossed snapshots | `test_RevertWhen_AnotherExecutionStartsBetweenHooks`, `test_RevertWhen_AfterHookRunsWithoutBeforeHook` |
| A term repeated in one batch | `test_Count_RepeatedTermInABatch` |
| The tightest budget in a chain | `test_Budget_EveryLinkBudgetApplies` |
| Owner's own moves never count | `test_Budget_OwnerMovesNeverCount` |
| Fresh budget per quest | `test_Budget_NewQuestStartsFresh` |

Open question carried from the brief (decided since): do the owner's redemptions lower the
share count? Decided by ADR 0027 (accepted): yes, to the shares left; the former scenario (owner
redeems the delegated shares, restakes, delegate redeems the new shares) is now refused
(`test_RevertWhen_DelegateRedeemsSharesTheOwnerRestaked`, fork twin).

Re-run below: "Contract-reviewer pass after ADR 0025-0027".

## Contract-reviewer pass after ADR 0025-0027 (2026-12-05)

**Reviewed:** 2026-12-05
**Commit:** uncommitted (branch `feat/quest-scope`, base `bdf4488f`)
**Reviewer:** contract-reviewer agent
**Inputs:** `src/QuestScope.sol`, unit, invariant and fork suites, deploy script; spec ch. 3
(G3-G6), 5.3, 5.5; ADRs 0020-0027; DelegationManager v1.3.0 `redeemDelegations` as vendored in
`dependencies/delegation-framework-1.3.0/src/DelegationManager.sol`.

### Runs

- `forge build --force`: 82 files, solc 0.8.23, no warning.
- `forge test -j 1`: 105 passed (78 unit, 3 invariant, 24 fork), 0 failed, no warning.
- `forge coverage`: `src/QuestScope.sol` 100% lines (185/185), statements (248/248), branches
  (47/47), functions (24/24). Script 0% (not public surface).
- `forge test --gas-report` (all suites): deployment 2,168,361 gas (10,621 bytes); `beforeHook`
  min 27,537 / median 67,614 / max 282,056; `afterHook` min 32,131 / median 43,444 / max
  102,849. The fork trace table above stays valid.

### Framework facts the review relies on

`redeemDelegations` runs each batch entry fully (every `beforeHook` leaf to root, the
execution, every `afterHook` root to leaf) before the next entry; it has no reentrancy guard.
`EXECTYPE_DEFAULT` execution reverts on failure, and any hook revert reverts the transaction, so
no path leaves an open record or a snapshot behind in the canonical manager's namespace. Direct
callers of the hooks write only under their own `msg.sender`.

### Threat model

- **Reentrancy: FAIL (finding 22).** Foreign code runs inside a delegated execution's window
  not only on a redemption payout (the wallet's code) but in every caveat of every link the
  redeemer signs itself: its leaf and, on a 3-link chain, its relay. A redeemer contract `X`
  listed as an enforcer after `QuestScope` on its own leaf re-enters `redeemDelegations` with
  the same permission context and execution. The inner hash equals the outer one, so every
  inner `beforeHook` joins and every inner `afterHook` leaves without reaching zero: the inner
  move runs uncounted, N re-entries multiply it by N+1. PoC on the 13579 fork with the real
  manager and voting accounts: `/tmp/claude-1000/s/870739817552/scratchpad/poc/test/fork/Reentry.poc.t.sol`
  (`test_PoC_BudgetBypassByReentry`: 4.5 TRUST deposited under a 1 TRUST budget, net 0.9;
  `test_PoC_RedeemOwnersOwnSharesByReentry`: owner's portal shares 0.494, delegated 0.099,
  0.198 left). Fix direction: refuse a join once the open execution has started settling (a
  flag set by the first `afterHook`): a legitimate chain runs every `beforeHook` before any
  `afterHook`, a nested execution must run its `afterHook`s before the outer chain's remaining
  `beforeHook`s, so it reverts as soon as `QuestScope` sits on a link below the re-entry point
  (the owner-signed root always carries it). Port the PoC as fork regression tests (deposit,
  redemption, re-entry from a relay of a 3-link chain).
- **Access control:** permissionless hooks, state keyed by `msg.sender`. Clean (finding 12
  still applies to events).
- **Integer arithmetic:** no `unchecked`; `snapshot_ - 1` only when nonzero; `--open_.links`
  only after a matching hash (deleted with the record, so never at zero); saturating net and
  payout; `count_ - amounts[i]` after its bound check; no division. Clean.
- **Input validation:** terms length, mode, target, selector, receiver, 1-32 terms, array
  lengths, args length, ids recomputed. The move's `curveId` stays free (finding 4); counts are
  keyed by curve, no cross-curve leak. Clean.
- **Front-running / MEV:** the phase-2 lock race is unchanged; a zero move cannot take a free
  voice (vault refuses zero shares, fork-pinned). Clean apart from 22.
- **Signature replay:** no new signed payload; `budget` is in the signed terms. Clean.
- **Oracle (verifier):** unchanged.
- **DoS via loops / slot griefing:** loops bounded by 32. An open record cannot outlive its
  transaction; a foreign execution on the wallet in the window reverts only its own
  transaction; the owner path never reads the record. Clean.
- **Upgradeability:** none. Clean.
- **Events:** lock, count and net writes each emit. `_openExecutions` and `_shareSnapshots` are
  silent (finding 19): acceptable as intra-transaction bookkeeping, but it is an exception to
  solidity.md and belongs in an ADR, not only in this table.

### Author claims, tested

| Claim | Result |
| --- | --- |
| Counts once per execution, 1-3 links, several voices per call | False under re-entry (22); true in the non-nested order (unit and fork pins) |
| Snapshots never cross | True between distinct executions; a nested same-hash execution shares them (22) |
| Tightest budget applies | True: each nonzero-budget link compares the shared net; a 0-budget link skips only its own comparison |
| Net floors at 0 | True |
| Fees count against the budget | True: gross value in, net payout out |
| Gas cannot skew the measurement | True: gas is bought before and refunded after the transaction |
| Only a contract wallet can skew its own measurement (20) | Premise false: the redeemer's own caveats also run in the window (22). Its only measurement skew, sending its own TRUST to the wallet, buys budget at par, so the skew itself is harmless |
| Bookkeeping slots carry no events (19) | Acceptable; record it in an ADR |

Closed paths (apart from 22): a 0-budget link to dodge the budget; a term repeated in a batch;
a 0-share redemption to take the lock; two voices or two executions of one wallet in one call;
a revert mid-chain; a redeemer posing as the owner. A direct sale is caught; a direct sale plus
restake is not (23).

### Verdict

**FAIL.** Finding 22 (Critical) blocks merge and deployment. Finding 23 (Medium) needs a fix
or a new ADR that corrects ADR 0027's "every order" claim and accepts the gap in writing.
Finding 24 (Low) lands with the fix for 22. Items 9-12 and 17 stay open on the app, ops and
script side.


## After the contract-reviewer pass on ADR 0025-0027 (2026-12-05): finding 22 closed

- **Finding 22 (Critical), closed.** `OpenExecution` gains `bool settling`, packed with
  `uint128 links`. `_closeDelegated` sets it on the first `afterHook`; the join branch of
  `_openDelegated` reverts `NestedExecution(wallet)` when it is set. Why every nesting order is
  closed: see "Reentrancy through the execution". Tests first: the two unit tests and the three
  fork regressions (ported from the reviewer's PoC, `test/fork/Reenterer.sol`) fail with the
  `NestedExecution` line removed and pass with it; so does `invariant_NoNestedExecution`.
- **Finding 20, corrected**: its premise ("only the owner's code runs in the window") was false.
- **Finding 24 (invariant suite), closed**: see "Tests".
- **ADR 0028**: the fork suite runs on vault `0x2Ece…AB91` (implementation `0x7b32…2f94`,
  default curve 1, `getAtomCost` 1e15 + 1e6, read with `cast` at block 9,537,405); `best of` and
  the collection atom exist there. `.env.example` names it. The deploy script has no address
  default: it reads `MULTIVAULT_ADDRESS` from the environment.
- **ADR 0018** records finding 19's event exception.
- Coverage of `src/QuestScope.sol`: 100% lines (187/187), statements (250/250), branches
  (48/48), functions (24/24). `forge build --force`: no warnings; `forge lint`: clean.

### Finding 23: options for the user (not fixed)

The scenario: a delegate deposits (count N); the owner sells N directly on the vault, then
restakes directly; QuestScope sees neither move, the wallet's shares are back at or above N, so
the cap leaves the count at N and the delegate may redeem up to N of the owner's restaked
shares (`test_DirectVaultMovesAreOutsideQuestScope_RestakeKeepsTheCount`). Bounds today: phase 2 only,
the voting-lock holder only, at most what delegations deposited, the TRUST paid to the wallet.

1. **Accept, in a new ADR that corrects ADR 0027** ("in every order of moves through
   QuestScope; a direct sale followed by a direct restake on the vault is outside its sight").
   Cost: none on chain; the app can warn an owner whose voice a delegate holds before a portal
   sale. Recommended.
2. **Low-water mark** (partial): store, per (manager, quest, wallet, term, curve), the wallet's
   shares as last seen by QuestScope; at a delegated redemption, lower the count by any drop
   since then before the existing cap (a drop is assumed to consume delegated shares first).
   It catches a direct sale not fully restaked, and a sale between two QuestScope moves; it
   cannot see a sale offset by an equal or larger restake, which is exactly finding 23's order.
   Cost: one more slot per term, written on every QuestScope move on the term, the owner's
   included (about 20k gas the first time, 3-5k after), one more read per redemption.
3. **Structural separation** (closes it): delegated deposits land where the owner's portal
   cannot reach (a dedicated receiver per voice, or a curve reserved for delegated deposits).
   A separate receiver breaks ADR 0001/0020 and G1 (positions on the wallet); a reserved curve
   only narrows it, since the owner can still restake on that curve directly. Spec change.

Nothing on chain lets QuestScope observe a direct vault move between two of its own calls; any
contract-side measure only narrows the window.

## Contract-reviewer pass after fix round 1 (2026-12-05)

**Reviewed:** 2026-12-05
**Commit:** uncommitted (branch `feat/quest-scope`, base `bdf4488f`)
**Reviewer:** contract-reviewer agent

### Runs

- `forge build --force`: 83 files, solc 0.8.23, no warning.
- `forge test -j 1`: 112 passed (81 unit, 4 invariant, 27 fork), 0 failed.
- `forge coverage`: `src/QuestScope.sol` 100% lines (187/187), statements (250/250), branches
  (48/48), functions (24/24). Script 0% (not public surface).
- `forge test --gas-report`: deployment 2,227,621 gas (10,895 bytes); `beforeHook` min 27,537 /
  median 72,761 / max 282,056; `afterHook` min 32,131 / median 42,379 / max 103,333. Fork trace
  figures in the gas table re-checked (149,897; 26,400; 6,082; 37,427).

### Finding 22, re-attacked

On a scratch copy of `contracts/` (fork of 13579 at block 9,537,405, vault `0x2Ece…AB91`):

| Attack | Result |
| --- | --- |
| Original PoC (`test_PoC_BudgetBypassByReentry`, `…RedeemOwnersOwnSharesByReentry`) | Reverts `NestedExecution(walletA)`: no bypass |
| Nest from the first link's `beforeHook`, enforcer before `QuestScope` | No record open; both executions counted (net 0.8 for 2 x 0.4); depth 2 reverts `BudgetExceeded(…, 1.2e18, 1e18)` |
| Nest from an `afterHook`, enforcer after `QuestScope` on the leaf | `NestedExecution` (the root's `afterHook` already set the flag) |
| Nest from an `afterHook`, enforcer before `QuestScope` | Record already deleted; counted in full; budget holds |
| Nest with another execution hash on the same wallet, from `beforeHook` and `afterHook` | `ExecutionMismatch` |
| Nest through the redemption payout (wallet etched with a `receive` that re-enters) | Vault's `ReentrancyGuardReentrantCall`; the owner's shares are untouched (finding 26) |
| Stale flag: a refused nesting, then two legitimate deposits and a redemption | All pass; the record never outlives a transaction |
| Mutation: the `NestedExecution` line removed | 2 unit, 3 fork and 3 of 4 invariant tests fail |

Legitimate 1-, 2- and 3-link chains, two voices and two executions of one voice in one
`redeemDelegations` pass (`test_Fork_Phase1_*`, `…ChainOfTwoHopsVotesForTheRoot`,
`…ChainOfThreeLinksCountsOnce`, `…TwoVoicesInOneTransaction`,
`…TwoExecutionsOnOneVoiceInOneTransaction`).

### Threat model on the change (`settling`, `NestedExecution`)

- **Reentrancy:** closed for nesting from any hook (see the table) under finding 25's signing
  rule; closed for the payout window by the vault's guard (finding 26).
- **Access control:** unchanged; the flag is keyed by `(msg.sender, wallet)`. Clean.
- **Integer arithmetic:** `uint128 links` packed with `bool settling`; `--links` only after a hash
  match on a live record. Clean.
- **Input validation:** no new input. Clean.
- **Front-running / MEV:** unchanged. Clean.
- **Signature replay:** no signed payload added. Clean.
- **Oracle (verifier):** unchanged.
- **DoS:** no loop added; the flag is deleted with the record, so it cannot block a wallet beyond
  the attacker's own transaction. Clean.
- **Upgradeability:** none. Clean.
- **Events:** the flag is bookkeeping, covered by ADR 0018. Clean.

### Items asked

1. Finding 22: closed (above).
2. Reentrancy section and finding 20: corrected; completed here for the payout window and the
   enforcer-before-`QuestScope` order.
3. Invariant handler: `directMove` (sale and restake) and `nest` present; the count invariant is
   restated (`count + redeemed <= minted`, and within the shares after an accepted delegated
   redemption). Accepted calls are visible only in the metrics table (finding 27).
4. ADR 0018 records the event exception, settling flag included.
5. Retarget to `0x2Ece`: fork suite, `.env.example` and ADR 0015 point at it; the deploy script
   has no address default; implementation `0x7b32…2f94` and default curve 1 re-read with `cast`.
   Two stale comments (finding 28).

### Verdict

**PASS** on fix round 1: no Critical or High finding open. Finding 23 (Medium) is the only open
contract-security item and still needs the user's written decision before merge. Findings 27 and
28 (Low) should be fixed; 25 and 26 are recorded constraints.

