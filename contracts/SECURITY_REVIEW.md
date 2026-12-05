# QuestScope security review

**Scope:** `src/QuestScope.sol`, `src/interfaces/IMultiVault.sol`, `script/DeployQuestScope.s.sol`
**Date:** 2026-12-05, branch `feat/quest-scope-mvp` (from `feat/mvp-design` `b33e75b5`)
**Spec:** `spec-liquid-voting.md` ch. 5.3-5.5; ADRs 0041-0044, 0046, 0048, 0049, 0060, 0061
**Toolchain:** solc 0.8.23 (Shanghai bytecode), optimizer 200 runs, `via_ir = false`; Delegation
Framework v1.3.0 (`bfbdf979`, OpenZeppelin 5.0.2 inside it), forge-std 1.11.0

`QuestScope` is a caveat enforcer on the root link of each voice's chain (the self-delegation or
a voice delegation; ADR 0046). Its state-changing entry points are `beforeHook`, called by a
`DelegationManager` before each execution, and `setSchedule`, called by the admin. It holds no
funds and transfers no value. The previous design (phases, verifier, lock, counters, budget,
execution bookkeeping, PR #13) and its review rounds are in git history; none of that code
remains.

## Threat model checklist

### Reentrancy

External calls, all on `MULTI_VAULT` (immutable), all `view` in the interface and therefore
compiled to `STATICCALL`:

| Call | Where |
| --- | --- |
| `calculateTripleId(s, p, o)` | each entry; the collection triple |
| `getCounterIdFromTripleId(t)` | each entry whose term id is not the positive triple |
| `isTermCreated(t)` | the collection triple (`beforeHook` with `terms.collectionId`; `setSchedule` with `COLLECTION_ID`) |
| `getBondingCurveConfig()` | delegated executions: the default curve (ADR 0061) |

The only write (the cast flag) comes after every read, and nothing is called after it. A
`STATICCALL` cannot write state, so a hostile vault could not re-enter with effect. The
execution itself (vault deposit or redemption, from the voting account) runs after `beforeHook`
returns; a redemption pays the owner's wallet, which could re-enter `redeemDelegations`, but the
flag is already written and only ever goes from false to true, so a nested execution sees the
same or stricter state. `setSchedule` makes two view calls (`calculateTripleId`, `isTermCreated`)
before its write. No `nonReentrant`: clean pass.

### Access control

| Function | Who | Enforcement |
| --- | --- | --- |
| `beforeHook` | anyone | writes only under `msg.sender`: a caller other than the canonical `DelegationManager` writes flags in its own namespace, which nobody reads |
| `setSchedule` | the admin | `onlyOwner` (OpenZeppelin `Ownable2Step`), custom error `OwnableUnauthorizedAccount` |
| `transferOwnership` / `acceptOwnership` | admin, then the pending admin | two steps; a typo in the new address cannot lose the role |
| `renounceOwnership` | nobody | overridden to revert `RenounceDisabled()` (ADR 0061): the role can only be transferred |

The schedule is not namespaced by manager: it is written by the admin alone. Owner versus
delegate is `_redeemer == terms.wallet`, where `_redeemer` is the DelegationManager's
`msg.sender` (the account that redeemed) and `wallet` is signed by the delegator.

### Who can set a voice's flag (griefing)

The flag is set by any deposit through a chain whose root carries `QuestScope` with the voice's
`wallet`. `QuestScope` does not bind `terms.wallet` to the delegator: any voting account can sign
a delegation whose terms name someone else's wallet. What stops a third party from setting a
victim's flag is the vault: a deposit whose receiver has not approved the depositing voting
account reverts `MultiVault_SenderNotApproved()`, and since the caveat allows only the default
(reverting) exec type, that revert rolls the flag back. Pinned on 13579 by the fork test
`test_Fork_RevertWhen_StrangerVotingAccountNamesAnotherWallet`; the same vault behaviour must be
checked on 1155 before the mainnet deployment. A wallet approves only its own voting account
(spec ch. 5.1), so the roots that can set its flag are its self-delegation (redeemed by the
wallet, or a sub-delegate it signed) and its voice delegations. A delegate who casts sets the
flag, which is the intended rule (ADR 0042); the owner is never refused by it and can withdraw
what the delegate cast (fork test `test_Fork_G4_OwnerWithdrawsWhatADelegateCast`).

### Integer arithmetic

No `unchecked` block. `start + DELEGATION_DELAY` is computed in `uint256` from two `uint64`
values: it cannot overflow. No division, no multiplication. Timestamps are stored as `uint64`
(ADR 0060): valid until year 2^64 s.

### Input validation

- Terms: exactly 64 bytes (`InvalidTermsLength`), decoded as `(address, bytes32)`.
- Args: decoded as `(bytes32, bytes32[])`; malformed args revert in `abi.decode`. Their length
  must equal the term count (`ArgsLengthMismatch`); the count is 1 to 32 (`TermCountOutOfRange`).
- Every term id is recomputed from the redeemer's entry and quest ids with `calculateTripleId`
  (`NotAQuestEntry`); the quest must be in the signed collection (`QuestNotInCollection`). The
  args are never trusted beyond what is recomputed.
- Mode: single call type, default exec type (`InvalidExecutionMode`). Target: the MultiVault
  (`InvalidTarget`). Selector: the four vote methods (`InvalidMethod`); calldata under four bytes
  reads as a zero-padded selector and is refused. Receiver: `wallet` (`InvalidReceiver`).
- `setSchedule`: `end > start + DELEGATION_DELAY` (`EmptyDelegationWindow`), not after the stored
  start (`ScheduleLocked`), non-zero quest id (`ZeroQuestId`), quest in `COLLECTION_ID`
  (`QuestNotInCollection`, read live). A start already past is accepted (ADR 0061, Q1).
- Delegated deposits: the curve id paired with each term id is the vault's default, read live
  (`CurveNotDefault`, ADR 0061). Owner executions may use any curve.
- Constructor: zero vault, zero `best of`, zero delay and zero admin are refused (ADR 0060).

### Front-running / MEV

- Several delegates carrying the same voice race: the first cast in the block order sets the
  flag, the others revert (ADR 0042, accepted).
- An owner deposit front-running a delegate's cast refuses the delegate: the owner stays master,
  intended.
- The admin's `setSchedule` before the start can move the window; after the start it cannot
  (ADR 0049). A delegate's cast at `start + DELEGATION_DELAY` exactly passes; validators can move
  `block.timestamp` by seconds, irrelevant at the day scale of the window (lint suppressions in
  the source say so).
- Anyone can create entries `(entry, best of, quest)` at any time; any entry of a scheduled
  quest is votable (ADR 0044). A delegate may vote a spam entry; the owner can withdraw it.

### Signature replay

`QuestScope` verifies no signature. Each delegation is EIP-712 signed for the
`DelegationManager` domain (chain id + verifying contract) with its own salt; the terms
(`wallet`, `collectionId`) are inside the signed hash and immutable. The args are outside it and
fully re-verified on chain.

### Oracles / external data

The only external authority is the MultiVault (immutable): triple ids and the existence of
`(quest, best of, collection)`. There is no verifier. The admin key is the other trusted input:
if it is compromised, the attacker can schedule quests that have not started (opening a
delegation window on any quest of the collection that has no schedule or whose start is still
ahead) and nothing else: no funds, no flags, no started schedule. A schedule written after the
fact can name a past start, opening the window at once (accepted, ADR 0061). The admin role
cannot be renounced.

### DoS via unbounded loops

Two loops, over the term ids (entries; delegated curve ids), both bounded by the term count,
at most `MAX_TERMS_PER_CALL = 32`. The only function returning a
dynamic array is `getArgsInfo` (pure), which returns the decoded input: its size is the caller's.

### Upgradeability

None: no proxy, no `delegatecall`, no initializer. Immutables: vault, `best of`, delay.

### Events

| State change | Event |
| --- | --- |
| `_schedules[questId]` written | `ScheduleSet(questId, start, end)` |
| `_castFlags[manager][quest][wallet]` false to true | `VoiceCast(manager, questId, wallet, redeemer)` |
| owner, pending owner | OpenZeppelin `OwnershipTransferStarted`, `OwnershipTransferred` |

The flag is written only when it was false, so `VoiceCast` is emitted exactly once per write.
No silent write.

## Gas

Unit suite against the mock vault (`forge test --mc QuestScopeTest --gas-report`):

| Function | Min | Median | Max |
| --- | --- | --- | --- |
| `beforeHook` | 27,354 | 35,653 | 153,602 (32-term batch) |
| `setSchedule` | 24,272 | 55,216 | 55,360 |

Fork of 13579 (block 9,537,405, vault `0x2Ece…AB91`): deployment 1,474,568 gas (7,245 bytes,
after ADR 0061); before ADR 0061, `setSchedule` 48,920; `castFlag` 2,856; `schedule` 2,625. Whole redemptions, test gas including
assertions: owner vote through the self-delegation 442,321; delegate cast through a voice
delegation 508,118; relay cast A to B to C 642,811; three voices in one transaction 1,274,368.

## Tests

| Suite | Count | What |
| --- | --- | --- |
| `test/QuestScope.t.sol` | 82 (69 unit, 13 fuzz at 512 runs) | every revert path with its encoded error; window edges; schedule lock and collection; flag keys; admin transfer and renounce; default curve |
| `test/QuestScope.invariant.t.sol` | 5 invariants (128 runs x 32 calls) + 1 reachability test | flag never clears; a delegate never redeems; no delegated cast over a flag or outside the window; no schedule rewrite after start |
| `test/fork/QuestScope.fork.t.sol` | 27 | the real DelegationManager, HybridDeleGator voting accounts, AllowedTargets, AllowedMethods, ValueLte on 13579: G1-G6 end to end; a stranger's voting account naming another wallet is refused by the vault; a delegate on curve 2 is refused, the owner passes |
| `test/script/DeployQuestScope.t.sol` | 5 | the deploy script's chain, code and atom guards, and the deployed parameters, on the 13579 fork |

Coverage (`forge coverage --report lcov`, all suites): `src/QuestScope.sol` 100% lines (86/86),
statements (117/117), branches (27/27), functions (13/13). `script/DeployQuestScope.s.sol`: every
branch of `deploy` (3/3); `run()`, which only reads the environment, is not run by tests.

Enforcer addresses: Delegation Framework v1.3.0 `documents/Deployments.md` (AllowedTargets
`0x7F20…4EeB`, AllowedMethods `0x2c21…42B5`, ValueLte `0x92Bf…6A8F`), code present at the fork
block (`cast code --block 9537405`, 2026-12-05). ValueLte reverts with
`ValueLteEnforcer:value-too-high`, pinned by the fork suite.

## Findings and notes

1. **Out-of-app sub-delegations.** A wallet can sign, outside the app, a sub-delegation of its
   self-delegation with no method restriction. `QuestScope` on the root still refuses any
   delegated redemption (ADR 0048; fork test
   `test_Fork_RevertWhen_DelegateRedeemsThroughASubDelegatedSelfDelegation`). A delegated
   deposit through it is bounded by the window and the flag, but carries no `ValueLte` cap: that
   cap lives in the delegations the app builds. Accepted: the owner chose to sign it.
2. **QuestScope on a relay.** If a relay also carried `QuestScope`, the first link's hook would
   set the flag and the second would refuse the same execution. The app must not put it on
   relays (ADR 0046); a wrong chain fails closed.
3. **Deposits outside the system.** A direct vault deposit by the owner sets no flag (ADR 0029).
4. **Curve id.** Since ADR 0061 a delegated deposit must use the vault's default curve; the
   owner's own deposits may use any curve.
5. **Collection.** `setSchedule` checks `COLLECTION_ID`; `beforeHook` checks the signed
   `terms.collectionId` and does not compare it to `COLLECTION_ID` (ADR 0061). A delegated cast
   needs a schedule, so it also needs a quest of `COLLECTION_ID`.

---

# Security review — QuestScope (MVP caveat), contract-reviewer pass

**Reviewed:** 2026-12-05
**Commit:** `bf1bd12a` (change `b33e75b5..bf1bd12a`)
**Reviewer:** contract-reviewer agent

## Threat model

- **Reentrancy:** clean. The only external calls are `view` calls (STATICCALL) to the immutable vault; the one write (flag) follows them. The DelegationManager v1.3.0 runs beforeHook, execute and afterHook per chain, and the flag is written in `beforeHook`, so a second chain on the same voice in the same `redeemDelegations` sees it.
- **Access control:** `setSchedule` is `onlyOwner` (Ownable2Step), tested. `beforeHook` is open but writes only under `msg.sender`. Owner or delegate is decided by `_redeemer == terms.wallet`, and `_redeemer` is the manager's `msg.sender` (DelegationManager.sol l. 246). **Correction to "Who can set a voice's flag" above:** any account's voting account can sign a delegation whose `QuestScope` terms name someone else's wallet; `QuestScope` does not bind `terms.wallet` to `_delegator`. What stops a third party from setting a victim's flag is the vault: `deposit` to another receiver without approval reverts `MultiVault_SenderNotApproved()` (0xd76f6ff8; `eth_call` on 13579 vault `0x2Ece…AB91`, block 9,537,405, 2026-12-05), and the mode check (default exec type) makes that revert roll back the flag. No test pins this (finding M-1). `renounceOwnership` is inherited (question Q2).
- **Integer arithmetic:** clean. No `unchecked`; window bounds are computed in `uint256` from `uint64` values; no division.
- **Input validation:** terms have an exact length; args are length-matched and every id is recomputed; mode, target, selector, receiver and count are checked. Malformed `_args` revert in `abi.decode` with no test and no fuzzing (L-1). `setSchedule` accepts a start already past (Q1).
- **Front-running / MEV:** order decides only which delegate casts first (ADR 0042, accepted). The owner can front-run a delegate, which is intended. `_args` are never trusted. Anyone can add a quest to the collection or an entry to a quest, but delegated casts also need an admin schedule.
- **Signature replay:** N/A in the caveat. Terms are inside the EIP-712 delegation hash; salts are per delegation (fork fixtures use distinct salts).
- **Oracles:** the vault (immutable) and the admin key. A compromised admin can open a delegation window at once on any unstarted or unscheduled quest, including one with a past start (Q1). The loss per delegated voice is bounded by ValueLte (1 TRUST per cast), the deposit-only rule and the receiver check: the funds land as positions on the owner's wallet.
- **DoS:** one loop, bounded by `MAX_TERMS_PER_CALL = 32` (worst `beforeHook` 150,923 gas on the mock).
- **Upgradeability:** none, clean.
- **Events:** `ScheduleSet` on every schedule write; `VoiceCast` on every flag write (false to true only); ownership changes emit OZ events. No silent write.

## Test coverage

`forge test`: 98 passed, 0 failed (68 unit incl. 10 fuzz at 512 runs, 5 invariants at 128x32 + 1 reachability test, 24 fork on 13579 @ 9,537,405); compiler: no warnings.
`forge coverage --report summary --report lcov`: `src/QuestScope.sol` 100% lines (72/72), statements (101/101), branches (23/23), functions (11/11). `script/DeployQuestScope.s.sol` 0% (L-2).
Every QuestScope custom error has a selector-encoded revert test. Goals: G3 (unit, invariant, fork), G4 (owner any time, delegate never redeems incl. out-of-app sub-delegation, revocation frees an unused voice: fork), G5 (both edges, unit and fork, plus fuzz), G6 (deposit only, entry, collection, schedule, 1 TRUST cap via ValueLte in the fork). The receiver bound is pinned only with the owner as redeemer (L-3).

## Gas

`forge test --gas-report` (all suites): deployment 1,253,340 gas / 6,113 bytes; `beforeHook` min 27,354, median 41,690, max 150,923; `castFlag` 2,856; `acceptOwnership` 28,310.

## Findings

- **M-1 (Medium) `SECURITY_REVIEW.md` "Who can set a voice's flag"; `src/QuestScope.sol:214-229`.** The griefing argument says nobody else can produce a chain whose root names the voice. That is false: any delegator can name any `wallet` in the terms. The guard is the vault's receiver approval, an external invariant that is neither stated nor tested. If a vault (another version, mainnet 1155 unverified here) accepted unapproved deposits to a receiver, an attacker could gift dust from its own voting account to each victim on each scheduled quest during the window and set every victim's flag, so that no delegate could ever cast those voices (G3 turned into a DoS on delegation). Recommendation: correct the paragraph. Add a fork test: attacker voting account, delegation with terms `(walletA, COLLECTION)`, deposit to `walletA` in the window, which reverts `MultiVault_SenderNotApproved` and leaves `castFlag(walletA)` false. Check the same on 1155 before the mainnet deployment. Alternatively, accept this in writing.
- **L-1 (Low) `src/QuestScope.sol:245-247`.** `_args` is redeemer-supplied untrusted bytes, but no test feeds malformed args and none fuzzes them (solidity.md: fuzz unbounded inputs; every revert path tested). Add a test with truncated or garbage args (`vm.expectRevert()`) and a fuzz on `_args`.
- **L-2 (Low) `script/DeployQuestScope.s.sol:63-66`.** 0% coverage: the `WrongChain`, `NoCodeAt` and `NotAnAtom` guards are untested. The script writes no per-chain JSON manifest (security.md, deployment posture). Add a script test on the fork, or record that both belong to the deployment task.
- **L-3 (Low) `test/QuestScope.t.sol:370-389`.** G6 says one Foundry test per bound for a delegate. The receiver bound is exercised only with `redeemer == wallet`. Add a delegated variant (in the window, receiver = delegate, expect `InvalidReceiver`).
- **I-1 (Info) `test/mocks/MockMultiVault.sol:13-23`.** Three public functions have no NatSpec (solidity.md).
- **I-2 (Info) `script/DeployQuestScope.s.sol:43-50`.** The constant is declared before the custom errors (solidity.md layout).
- **I-3 (Info) `SECURITY_REVIEW.md` "DoS" above.** "No view returns a dynamic array": `getArgsInfo` (pure) returns `bytes32[]`, bounded by its input.

## Verdict

FAIL. No critical or high finding; M-1 must be fixed (doc correction plus fork test) or accepted in writing, and L-1 to L-3 should be fixed.

## After the contract-reviewer pass (2026-12-05)

- **M-1 fixed.** "Who can set a voice's flag" is corrected: the guard against a stranger naming
  another wallet is the vault's receiver approval, not the signature. Fork test
  `test_Fork_RevertWhen_StrangerVotingAccountNamesAnotherWallet` pins it on 13579
  (`MultiVault_SenderNotApproved()`, `0xd76f6ff8`, flag left unset). Still to do before the
  mainnet deployment: the same check on 1155 (deployment task).
- **L-1 fixed.** `test_RevertWhen_ArgsAreMalformed`, `testFuzz_RevertWhen_ArgsAreGarbage`,
  `testFuzz_RevertWhen_ArgsNameAnotherQuestOrEntry`.
- **L-2 fixed in part.** The script's checks moved into `deploy(...)`, called by `run()` with the
  environment; `test/script/DeployQuestScope.t.sol` covers `WrongChain`, `NoCodeAt`, `NotAnAtom`
  and the deployed parameters. The per-chain manifest and the Blockscout verification belong to
  the deployment task (the app-side manifest is Task B's): not written here.
- **L-3 fixed.** `test_RevertWhen_DelegateNamesAnotherReceiver`.
- **I-1, I-2, I-3 fixed.** NatSpec on the mock; script layout (errors before the constant); the
  DoS note names `getArgsInfo`.
- **Q1-Q5** are reported to the user as open questions; no code change.

## Re-review of `bf1bd12a..de8b5090` (contract-reviewer, 2026-12-05)

`forge test`: 107 passed, 0 failed (72 unit, 6 invariant, 25 fork, 4 script); compiler: no warnings.
Coverage: `src/QuestScope.sol` 100% lines (72/72), statements (101/101), branches (23/23), functions (11/11);
`script/DeployQuestScope.s.sol` branches 3/3, with only the env-reading `run()` left uncovered.

- M-1: closed. The paragraph is corrected, and the fork test drives a stranger's voting account with terms naming `walletA` through the real DelegationManager. It expects `MultiVault_SenderNotApproved()` and checks the flag stays unset. The 1155 check is carried to the deployment task.
- L-1: closed. One residual (Info): `testFuzz_RevertWhen_ArgsAreGarbage` excludes only the canonical encoding. `abi.decode` accepts trailing bytes and non-canonical offsets, so a fuzzed input that decodes to `(quest, [entryA])` would pass the hook and fail the test. This is very unlikely at 512 runs and would never be a false pass.
- L-2: closed for this branch. The guards are tested; the manifest and Blockscout verification are deferred to the deployment task by the task brief.
- L-3, I-1, I-2, I-3: closed.

Verdict: PASS.

## ADR 0061 (2026-12-05): answers to Q1-Q4

- Q1: past starts stay allowed; documented above and pinned by
  `test_SetSchedule_FirstWriteMayStartInThePast`.
- Q2: `renounceOwnership` reverts `RenounceDisabled()` (`test_RevertWhen_AdminRenounces`).
- Q3: `COLLECTION_ID` immutable; `setSchedule` refuses `ZeroQuestId` and `QuestNotInCollection`
  (two unit tests); constructor refuses a zero collection; the deploy script reads and checks
  `COLLECTION_TERM_ID` (script test `test_RevertWhen_DeployCollectionIsNotAnAtom`).
- Q4: delegated deposits on the default curve only, read live (`CurveNotDefault`; unit tests on
  `deposit`, `depositBatch`, a fuzz on the curve id, a live change of the default; fork tests on
  curve 2 for a delegate, refused, and the owner, accepted).

## Review of `fb6fdab7..daffb347`, ADR 0061 (contract-reviewer, 2026-12-05)

`forge test`: 120 passed, 0 failed (82 unit incl. 13 fuzz, 6 invariant, 27 fork, 5 script); compiler: no warnings.
Coverage: `src/QuestScope.sol` 100% lines (86/86), statements (117/117), branches (27/27), functions (13/13); `script/DeployQuestScope.s.sol` branches 4/4.
Gas (all suites): `beforeHook` min 27,518, median 41,177, max 153,602; `setSchedule` (mock) max 63,273; `renounceOwnership` 230.

Threat model on the delta:
- Reentrancy: clean. The new calls (`getBondingCurveConfig`; `calculateTripleId` and `isTermCreated` in `setSchedule`) are view calls to the immutable vault, made before the writes.
- Access control: clean. `renounceOwnership` is `pure` and always reverts; the two-step transfer is unchanged.
- Arithmetic: clean.
- Input validation: sound, except the short curve array (L-2).
- MEV: unchanged. Anyone can still put a quest into the collection, so a compromised admin key can still schedule any quest it creates; ADR 0061 accepts that windows may open at once.
- Oracles: the default curve is read live, so delegated casts follow a governance change.
- DoS: the new loop is bounded by the term count (at most 32).
- Upgradeability: none.
- Events: no new state, and `setSchedule` still emits.

Findings:
- **M-1 (Medium) `spec-liquid-voting.md` ch. 5.5 (and G6, ch. 3).** ADR 0061 changes what `QuestScope` checks, but the spec is not updated, and the ADR states "Spec ... (unchanged)". The changes are: a delegated-only default-curve check; `setSchedule` refusing a zero id and quests outside `COLLECTION_ID`; a constructor collection; an admin role that cannot be renounced. workflow.md requires the spec update in the same change. Ch. 5.5 lists the per-execution checks and the `setSchedule` refusals exhaustively, so it now describes a different contract from the one deployed, and the app (Task B) works from that spec. Fix: update ch. 5.5 (rule 4: default curve for delegates; the `setSchedule` refusals; renounce disabled; the collection fixed at deployment) and G6 ("on the default curve"), then correct the ADR's References line.
- **L-1 (Low) `docs/adr/0061-*.md` header.** There is no `Supersedes`/amends line. ADR 0061 replaces parts of ADR 0060 (constructor checks and signature; "`renounceOwnership` is inherited unchanged") and extends the `setSchedule` refusals of ADR 0043/0049. Accepted ADRs are never edited, so the new ADR must name what it supersedes.
- **L-2 (Low) `src/QuestScope.sol` `_validateCurves`.** A delegated `depositBatch` whose `curveIds` is shorter than `termIds` reverts with a raw `Panic(0x32)`. That breaks the custom-errors rule, and no test covers it, so it is an untested revert path. The vault would also refuse such a batch, so this is not a security hole. Fix: compare lengths and revert with a custom error (e.g. `CurveCountMismatch(curves, terms)`), and add a test for it.

Verdict: FAIL on M-1 (a spec/code mismatch), which needs a spec edit, not a code fix. L-1 and L-2 should be fixed. The Solidity logic itself is sound.

## After the ADR 0061 review (2026-12-05)

- **L-2 fixed.** A delegated batch with fewer curve ids than term ids reverts
  `CurveCountMismatch(curves, termIds)` (`test_RevertWhen_DelegateBatchHasFewerCurvesThanTerms`).
  `forge test`: 121 passed (83 unit). Coverage of `src/QuestScope.sol`: 100% lines (87/87),
  statements (119/119), branches (28/28), functions (13/13).
- **M-1 and L-1 not fixed here.** The spec edit (ch. 5.5, G6) and the ADR 0061 amends line
  are outside this task's allowed edits (no spec change, no edit of an accepted ADR); they are
  reported to the orchestrator for the user's decision.

## Re-review at `2447f85f` (delta `72ba4cd8..2447f85f`, plus `4e26c5b0`; contract-reviewer, 2026-12-05)

`forge test`: 121 passed, 0 failed (83 unit, 6 invariant, 27 fork, 5 script); compiler: no warnings.
Coverage: `src/QuestScope.sol` 100% lines (87/87), statements (119/119), branches (28/28), functions (13/13).

- M-1: closed. Spec ch. 5.5 rule 4, the `setSchedule` paragraph and G6 now match the contract; ADR 0061's References line names the update.
- L-1: closed by the `Amends` line. The ADR was edited after it was marked Accepted; the coordinator authorised this because the ADR is unmerged and was written in this task. The user should confirm that exception to the "accepted ADRs are never edited" rule.
- L-2: closed. `CurveCountMismatch(curves, termIds)` is checked before the vault read, and `test_RevertWhen_DelegateBatchHasFewerCurvesThanTerms` pins it with its encoded error.
- The args-fuzz Info note: closed. The fuzz now skips any input that `getArgsInfo` decodes to the valid pair.

Verdict: PASS.
