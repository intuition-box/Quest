# QuestVoteEnforcer security review

**Scope:** `src/QuestVoteEnforcer.sol`, `src/interfaces/IMultiVault.sol`,
`script/DeployQuestVoteEnforcer.s.sol`
**Date:** 2026-12-06, branch `feat/quest-vote-enforcer` (from `feat/voting-account` `8f67e2f0`)
**Spec:** `spec/plan/quest-delegation.md`; spec ADRs 0002-0005 and 0008
**Toolchain:** solc 0.8.23 (Shanghai bytecode), optimizer 200 runs, `via_ir = false`; Delegation
Framework v1.3.0 (`bfbdf979`, OpenZeppelin 5.0.2 inside it), forge-std 1.11.0
**Reviewed:** 2026-12-06, commit `9f9157c5` (`d3f2cdd0` after the rebase onto `dev` `b6c7fbde`), by the `contract-reviewer` agent (see "Reviewer pass"
at the end: Slither triage, entry points, maturity scorecard, property review, verdict)

`QuestVoteEnforcer` is the caveat every Quest delegation carries: the self-delegation, voice
delegations and relays (see "Shared use across relays"). Its state-changing entry points are `beforeHook`, called
by a `DelegationManager` before each execution, and `setAdmin`, called by the owner. It holds no
funds and transfers no value. It replaces the `QuestScope` MVP of closed PR #16 (schedule
registry, per-wallet cast flag); none of that logic remains.

## Threat model checklist

### Reentrancy

External calls, all on `MULTI_VAULT` (immutable), all `view` or `pure` in the interface and
therefore compiled to `STATICCALL`:

| Call | Where |
| --- | --- |
| `calculateTripleId(s, p, o)` | each entry; the collection triple; each schedule triple |
| `getCounterIdFromTripleId(t)` | each entry whose term id is not the positive triple |
| `isTermCreated(t)` | the collection triple; each schedule atom and triple |
| `getBondingCurveConfig()` | delegated executions: the default curve |
| `calculateAtomId(data)` | each schedule witness |
| `getVaultType(t)` | each schedule triple (after `isTermCreated`, since it reverts on unknown ids) |
| `getShares(admin, t, curve)` | each schedule triple |

The only write (the use flag) comes after every read, and nothing is called after it. A
`STATICCALL` cannot write state, so a hostile vault could not re-enter with effect. The
execution itself runs after `beforeHook` returns; a redemption (owner path only) pays the
owner's wallet, which could re-enter `redeemDelegations`, but flags only go from false to true,
so a nested execution sees the same or stricter state. `setAdmin` makes no external call. No
`nonReentrant`: clean pass.

### Access control

| Function | Who | Enforcement |
| --- | --- | --- |
| `beforeHook` | anyone | writes only under `msg.sender`: a caller other than the canonical `DelegationManager` writes flags in its own namespace, which nobody reads (unit test `test_Delegate_FlagsAreNamespacedByManager`) |
| `setAdmin` | the owner | `onlyOwner` (OpenZeppelin `Ownable2Step`), `OwnableUnauthorizedAccount` |
| `transferOwnership` / `acceptOwnership` | owner, then the pending owner | two steps; a typo cannot lose the role |
| `renounceOwnership` | nobody | overridden to revert `RenounceDisabled()` (spec ADR 0005) |

Owner versus delegate is `_redeemer == terms.wallet`, where `_redeemer` is the
DelegationManager's `msg.sender` and `wallet` is signed by the delegator. The leaf delegate must
be `msg.sender` (or `ANY_DELEGATE`), so the owner path is reachable only by the wallet itself.

### Who can set a delegation's use flag (griefing)

The flag is keyed by `(manager, delegationHash, quest)`. Only a successful `redeemDelegations`
through a chain containing that delegation, by its delegate or a sub-delegate it signed a relay
to, can set it: a stranger cannot name someone else's delegation hash in a valid chain. A
failed execution reverts the whole call, flag included (default exec type only). The `QuestScope`
griefing path (a stranger's voting account setting a victim's per-wallet flag) is gone with the
per-wallet flag.

`QuestVoteEnforcer` still does not bind `terms.wallet` to the delegator: any voting account can
sign terms naming someone else's wallet. The vault refuses a deposit whose receiver has not
approved the depositing account (`MultiVault_SenderNotApproved()`), pinned on 13579 by
`test_Fork_RevertWhen_StrangerVotingAccountNamesAnotherWallet`; to check on 1155 before the
mainnet deployment (spec ADR 0005).

### Integer arithmetic

No `unchecked` block, no division. `parseTimestamp` multiplies by 10 at most 12 times: the
result is below 10^12, far from overflow. `start + DELEGATE_OPENS` and
`block.timestamp + DELEGATE_CLOSES` add a value below 10^12 to a `uint64`, in `uint256`: no
overflow. The closing bound is written `now + CLOSES > end`, without subtraction, so an end
earlier than `DELEGATE_CLOSES` cannot underflow (`test_RevertWhen_EndIsBeforeTheClosingOffset`).

### Input validation

- Terms: exactly 96 bytes (`InvalidTermsLength`), decoded as `(address, bytes32, uint256)`.
- Args: `abi.decode(Args)`; malformed args revert in the decoder. Entry count equals the term
  count (`ArgsLengthMismatch`); the term count is 1 to 32 (`TermCountOutOfRange`).
- Every id is recomputed on chain from the args: entry triples (`NotAQuestEntry`), the
  collection triple (`QuestNotInCollection`); the domain is the collection or the quest
  (`QuestNotInDomain`, ADR 0031, no triple read); the
  timestamp atom (`ScheduleAtomMissing`), the schedule triple (`ScheduleTripleMissing`,
  `ScheduleTripleNotPositive`). The witness admin must be listed (`NotAnAdmin`) and hold shares
  on the default curve (`ScheduleNotHeld`).
- Timestamp text: 1-12 bytes, digits only (`InvalidTimestamp`), fuzzed on round trip, on a
  non-digit at any position and on lengths 13-80.
- Mode: single call type, default exec type (`InvalidExecutionMode`). Target: the MultiVault
  (`InvalidTarget`). Selector: the four vote methods (`InvalidMethod`). Receiver: `wallet`
  (`InvalidReceiver`).
- Delegated: deposit only (`DelegateCannotRedeem`), execution value at most `capPerQuest`
  (`CapExceeded`), every paired curve id is the live default (`CurveNotDefault`,
  `CurveCountMismatch`).
- Constructor: zero vault (`ZeroAddress`), any zero atom id (`ZeroTermId`), more than 16 admins
  (`TooManyAdmins`), a zero or duplicate admin (`ZeroAddress`, `AdminUnchanged`), zero owner
  (`OwnableInvalidOwner`). The offsets are not range-checked in the contract; the deploy script
  fixes them at 3 days / 1 day on every chain (spec ADR 0008).

### Front-running / MEV

- Several sub-delegates of one delegation race on a quest: the first in block order uses it, the
  others revert `DelegationAlreadyUsed` (spec ADR 0004, accepted).
- Anyone can create `(quest, starts_on | ends_on, <time>)` triples at any time. They count only
  when a listed admin holds shares on them, read live; creating a competing triple does nothing.
- Anyone can create `(quest, best of, collection)` or `(quest, best of, <any atom>)`. Neither widens
  a domain (ADR 0031: the domain is compared by id) nor opens a delegated vote: the gate on the
  delegated path is the pair of admin-held schedule triples, so a collection voice reaches exactly
  the quests an admin schedules.
- If a listed admin holds shares on two `starts_on` (or `ends_on`) triples of one quest, the
  redeemer may witness either: the window is the most permissive pair. There is no on-chain
  guard: the enforcer relies on the app (step 3) redeeming the admin's shares from outdated
  schedule triples when a quest is rescheduled (spec ADR 0008).
- `block.timestamp` can drift by seconds; the windows are days (3 days / 1 day on both chains).
- Front-running of carried votes on the same term costs about 1% of shares (spec ADR 0006,
  accepted).

### Signature replay

The enforcer verifies no signature. Each delegation is EIP-712 signed for the
`DelegationManager` domain (chain id + verifying contract) with its own salt; the terms are in
the signed hash and immutable. The args are outside it and fully re-verified on chain.

### Oracles / external data

The MultiVault (immutable) is the only external authority: term ids, existence, vault type,
default curve and admin shares. The admin list is the trusted input:

- **An admin key compromised**: the attacker can create and hold schedule triples with any dates
  on any quest of the collection, opening a delegation window there. Delegates still deposit
  only, only to the owner, only up to their caps, once per quest; owners can withdraw. Removal:
  the owner delists the admin (`setAdmin(admin, false)`), which withdraws every schedule it
  holds from the next vote on (`test_Fork_RevertWhen_ScheduleAdminIsDelisted`).
- **An admin withdraws its shares mid-quest**: the schedule stops counting; delegated votes
  revert `ScheduleNotHeld` until a listed admin holds it again.
- **The owner key compromised**: the attacker can list itself as admin (same as above) and
  delist the real admins (stops delegated voting). No funds are at risk. Ownership cannot be
  renounced.
- **Governance changes the default curve**: delegates must use the new one, and schedules held
  on the old curve stop counting (see "Vault facts relied on").

### DoS via unbounded loops

Loops: entry triples and curve ids, bounded by the term count (at most `MAX_TERMS_PER_CALL =
32`); timestamp digits, bounded by `MAX_TIMESTAMP_DIGITS = 12`; constructor admins, bounded by
`MAX_INITIAL_ADMINS = 16`. `getArgsInfo` (pure) returns the decoded input: its size is the
caller's.

### Upgradeability

None: no proxy, no `delegatecall`, no initializer. Immutables: vault, four atom ids, two
offsets.

### Events

| State change | Event |
| --- | --- |
| `_used[manager][hash][quest]` false to true | `DelegationUsed(manager, hash, quest, wallet, redeemer)` |
| `_admins[admin]` changed | `AdminSet(admin, listed)`; a no-op change reverts, so every event is a change |
| owner, pending owner | OpenZeppelin `OwnershipTransferStarted`, `OwnershipTransferred` |

The flag is written only after the check that it was false. No silent write.

`beforeHook` is public: anyone can call it directly and, with args that pass the live checks, emit
a `DelegationUsed` whose `delegationManager` topic is their own address and whose `wallet`,
`redeemer` and `delegationHash` they chose. Consumers (the resolution script, ADR 0007) must
filter on `delegationManager == DelegationManager 0xdb9B…7dB3` (indexed) and pair each event with
the `RedeemedDelegation` of the same transaction; an unfiltered event proves nothing (finding L-1).

## Gas

Measured on the fork of 13579 (vault 0x2Ece, `forge test -vvvv` traces, 2026-12-06):

| Path | `beforeHook` gas |
| --- | --- |
| Owner, one deposit (self-delegation) | 23,012 |
| Delegated, one deposit, cold vault reads (first hook in the call) | 107,674 |
| Delegated, one deposit, warm vault reads (later hooks in the same call) | 70,663-70,674 |
| Relay chain: relay link + root link | 107,663 + 70,674 |

A whole delegated vote (`redeemDelegations`, one deposit) costs about 399,000 gas; a relay chain
about 516,000; a delegate's own voice plus two carried voices in one call about 1,007,000.
Deployment: 2,019,708 gas, 10,652 bytes (`forge test --gas-report` on the fork, 2026-12-06). `setAdmin`: 26,268 gas.

## Tests

| Suite | Tests | How it runs |
| --- | --- | --- |
| `test/QuestVoteEnforcer.t.sol` | 118 (fuzz at 512 runs each) | `forge test` |
| `test/QuestVoteEnforcer.invariant.t.sol` | 6 invariants (128 runs x 128 calls), `afterInvariant` non-vacuity check, + 1 unit | `forge test` |
| `test/fork/QuestVoteEnforcer.fork.t.sol` | 35 | `INTUITION_TESTNET_RPC=<anvil>`; skipped otherwise |
| `test/fork/DeployQuestVoteEnforcer.fork.t.sol` | 9 | same |
| `test/fork/DelegationManager.fork.t.sol` | 23 | same |

Every revert path of the contract has a dedicated `vm.expectRevert` test. `forge coverage`
(unit and invariant suites, 2026-12-08): `src/QuestVoteEnforcer.sol` 100% lines (130/130),
statements (186/186), branches (41/41), functions (19/19). `forge test` compiles with zero warnings.

The fork suite schedules its quests in the past (start 3 days ago, end 2 days ahead), so the
window is open at the fork's own time; `test_Fork_PastStart_DelegateVotesWithoutWarping` votes
without any time travel, and the edge tests warp around it.

## Properties pinned (timestamp parser and window)

Reviewed against the Trail of Bits property-based-testing skill: each property states a rule
over a whole input domain, none restates the implementation, and constraints sit in the input
generation rather than in `vm.assume`. Each was checked to kill a matching mutant (opening edge
`<` to `<=`, closing edge `>` to `>=`, 13-digit bound, digit range to `0x3a`, digit value off by
one), the source restored afterwards.

| Property | Kind | Test |
| --- | --- | --- |
| A 1-12 digit text, leading zeros included, parses to `vm.parseUint` of it | oracle (independent parser) | `testFuzz_ParseTimestamp_MatchesTheDecimalOracle` |
| The result is below 10^length (at most 10^12 - 1: no overflow) | bound | same |
| `parse(toString(x)) == x` for x up to 10^12 - 1; 0 and 999999999999 pinned | roundtrip | `testFuzz_ParseTimestamp_RoundTripsEveryDecimal`, `test_ParseTimestamp_ReadsTheAppFormat` |
| On arbitrary bytes: accepted exactly when 1-12 digits, with the oracle's value; otherwise exactly `InvalidTimestamp(data)` | totality | `testFuzz_ParseTimestamp_IsTotalOnArbitraryBytes` |
| Each of the 246 non-digit bytes is refused, alone and after a digit | exhaustive | `test_ParseTimestamp_RejectsEachOfThe246NonDigits` |
| A non-digit at any position of a valid text is refused | rejection | `testFuzz_RevertWhen_TimestampHasANonDigit` |
| An all-digit text of 13-80 bytes is refused | length bound | `testFuzz_RevertWhen_TimestampIsLongerThanTheBound` |
| Over fuzzed schedules (empty windows, ends before `DELEGATE_CLOSES`), a delegate is accepted exactly on `[start + OPENS, end - CLOSES]`; a refusal is exactly `OutsideDelegationWindow`, never a panic | spec interval | `testFuzz_Window_AcceptsExactlyTheSpecInterval` |
| Opening and closing seconds accepted, the seconds just outside refused | both edges | `testFuzz_Window_BothEdgesAreInclusive` |
| Between two accepted times every time is accepted | interval shape | `testFuzz_Window_IsAnInterval` |
| Shifting the schedule by `d` shifts the accepted times by `d` | translation (monotonic edges) | `testFuzz_Window_MovesWithTheSchedule` |
| No delegated vote outside the window across random call sequences | invariant | `invariant_NoDelegatedVoteOutsideTheWindow` |

## Vault facts relied on

Probed with `cast call` on 2026-12-06, testnet `0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91` and
mainnet `0x6E35cF57A41fA15eA0EaE9C33e751b01A784Fe7e` (the `starts_on` triple
`0x3c8927e7…6391e`, its counter `0x736969e2…7d7a`, the `starts_on` atom):

| Call | Triple | Counter-triple | Atom | Unknown id |
| --- | --- | --- | --- | --- |
| `getVaultType(bytes32) returns (uint8)` | 1 | 2 | 0 | reverts `0xbdd4a699` |
| `isCounterTriple(bytes32)` | false | true | false | false |
| `isTriple(bytes32)` | true | true | false | false |
| `isTermCreated(bytes32)` | true | true | true | false |

`calculateTripleId(s, p, o)` returns the positive triple id. The enforcer recomputes each
schedule triple id itself (positive by construction), checks `isTermCreated`, then requires
`getVaultType == 1` as defense in depth (after `isTermCreated`, since it reverts on unknown ids).
"Held" means `getShares(admin, tripleId, defaultCurveId) > 0` on the default curve read live:
shares on the counter-triple or another curve do not count. The default curve id is 1 on both
chains.

## Shared use across relays

Delegation Framework v1.3.0 `redeemDelegations` computes each link's hash and calls every caveat
of every link with that link's own hash as `_delegationHash`, the redeemer being `msg.sender`;
chains in one call run one after the other (before-hooks, execution, after-hooks). Every Quest
delegation carries `QuestVoteEnforcer`, so the root link (the owner's voice delegation) always
flags `(manager, rootHash, quest)`, whoever redeems. The first delegated vote on a quest, by the
delegate or any sub-delegate, uses the delegation there; every later one reverts
`DelegationAlreadyUsed` on the root, as ADR 0004 states. Pinned on the fork: delegate then
sub-delegate, sub-delegate then delegate, and two chains of one root in one call. A relay's own
flag is set too and binds nothing more.

**Since the delegation manager (2026-12-08, ADR 0033).** The root link of a chain is now the
manager link, which sets no flag. The shared use moves to the first link the owner's DM signs
(the owner's delegation to a delegate's DM): the delegate and every sub-delegate it relays to run
that link's hook with its hash, so a voice is still used once per quest across its relay subtree
(pinned on the fork by `test_Fork_RevertWhen_TheVoiceIsUsedTwiceOnAQuest`).

## Findings and notes

- **Info: scheduling must stake.** A schedule triple created with exactly the triple cost
  leaves its creator with no shares, so it does not count (pinned by
  `test_Fork_RevertWhen_AdminCreatedTheScheduleWithoutStaking`). The app's `ensureTriples`
  sends the bare cost today; step 3 must deposit FOR on each schedule triple.
- **Info: duplicate schedule triples.** See front-running: the redeemer picks among the
  admin-held schedule triples of a quest; the app's rescheduling must clear the old ones.
- **Info: mainnet receiver approval.** The receiver-approval revert of the vault, which stops a
  stranger's account depositing in someone's name, is checked on 13579 only; check on 1155
  before deploying there.
- **Tooling: `forge build` panics** in this worktree (soldeer `hash_folder` cannot walk the
  symlinked `dependencies/`); `forge test` and `forge coverage` compile and run normally. Not a
  code issue; a normal checkout with a real `dependencies/` folder does not hit it.

## Reviewer pass (2026-12-06, commit `9f9157c5` (`d3f2cdd0` after the rebase onto `dev` `b6c7fbde`))

### Runs

| Command | Result |
| --- | --- |
| `forge test --force` | 101 passed, 0 failed, 2 skipped (the two fork suites without RPC); zero compiler warnings |
| `forge coverage --report summary --report lcov` | `src/QuestVoteEnforcer.sol` 100% lines (115/115), statements (163/163), branches (34/34), functions (17/17). `script/DeployQuestVoteEnforcer.s.sol` 0% offline: it is covered by the deploy fork suite only |
| `INTUITION_TESTNET_RPC=<local anvil fork of 13579> forge test --match-path test/fork/QuestVoteEnforcer.fork.t.sol` | 32 passed (anvil forked at block 9,559,020) |
| same, `test/fork/DeployQuestVoteEnforcer.fork.t.sol` | 9 passed |
| `forge test --gas-report` (fork suite) | deployment 2,019,708 gas / 10,652 bytes; `setAdmin` 26,268 |

Every custom error of the contract and the deploy script has at least one dedicated
`vm.expectRevert` test (counted per selector).

### Slither (0.11.5)

Run from `contracts/`: `forge test --force --build-info --match-test none` (since `forge build`
panics on the symlinked `dependencies/`), then
`slither . --ignore-compile --filter-paths "dependencies|test|script"`. A fork run rewrites
`out/build-info` without the `output` key; rebuild before rerunning Slither. 30 results, no high;
the deploy script alone (`--filter-paths "dependencies|test|src"`) has none.

| Detector | Count | Location | Triage |
| --- | --- | --- | --- |
| `uninitialized-local` (medium) | 2 | `_decodeVote` `receiver_` (L369); `beforeHook` `defaultCurveId_` (L285) | False positive. `receiver_` is assigned on both accepted branches and the third reverts. `defaultCurveId_` is read only on the delegated path, which assigns it at L289; the owner path returns at L295 before `_validateWindow` |
| `unused-return` (medium) | 2 | `getBondingCurveConfig()` registry (L289); `_mode.decode()` selector and payload (L347) | False positive. The registry is not needed; the mode selector and payload are ignored as the framework's own `CaveatEnforcer` modifiers ignore them |
| `calls-loop` (low) | 2 | `_validateEntries` (L401-402) | Accepted. View calls to the immutable vault, at most `MAX_TERMS_PER_CALL = 32` iterations; a reverting vault reverts the vote, which is the intended outcome |
| `timestamp` (low) | 1 | `_validateWindow` (L428) | Accepted. Day-scale windows (ADR 0002); seconds of drift do not matter |
| `solc-version` (info) | 1 | `IMultiVault.sol` `>=0.8.23 <0.9.0` | Accepted. `solidity.md`: only code importing the framework's types is pinned to 0.8.23; the interface compiles with 0.8.23 in this unit |
| `naming-convention` (info) | 22 | `_`-prefixed parameters, `UPPER_CASE` immutables | Accepted. The Delegation Framework's style, which `solidity.md` asks this contract to follow |

### Entry points (entry-point-analyzer)

State-changing, externally callable:

| Entry point | Access | Writes |
| --- | --- | --- |
| `beforeHook` | public, permissionless; meant for the `DelegationManager` | `_used[msg.sender][hash][quest]`, namespaced by caller; `DelegationUsed` |
| `setAdmin` | `onlyOwner` | `_admins`; `AdminSet` |
| `transferOwnership` | `onlyOwner` (Ownable2Step) | `_pendingOwner` |
| `acceptOwnership` | pending owner | `_owner`, `_pendingOwner` |
| `renounceOwnership` | nobody (`pure`, always reverts) | none |
| `beforeAllHook`, `afterHook`, `afterAllHook` | public, inherited no-ops | none |

The contract-only intent of `beforeHook` is not enforced by a check but by the storage key: a
direct caller only writes and emits under its own address (Events, L-1). The deploy script's
`run`/`deploy` run off chain and broadcast one creation.

### Properties (property-based-testing)

- **Parser: strong.** `MatchesTheDecimalOracle` uses an independent oracle (`vm.parseUint`), not
  a restatement; `IsTotalOnArbitraryBytes` pins acceptance and the exact error over arbitrary
  bytes; the 246-byte exhaustive test and the round trip close the domain. No `vm.assume`
  anywhere: constraints sit in `bound`. Nothing tautological or vacuous.
- **Window: real.** `AcceptsExactlyTheSpecInterval` writes the spec interval with the
  subtraction on the other side and guards `end < CLOSES` separately, so it is a spec oracle,
  not the contract's expression; it also pins that a refusal is exactly
  `OutsideDelegationWindow`. `BothEdgesAreInclusive` and `MovesWithTheSchedule` (translation)
  are genuine. `IsAnInterval` is implied by the first and only asserts when both probes land in
  the window (roughly one run in ten); harmless, not vacuous.
- **Invariants: real, one gap.** The six ghosts each count an accepted execution that breaks a
  rule. Non-vacuity is shown by `test_HandlerReachesBothPaths` from `setUp`, not by the campaign
  itself, and the handler swallows every revert (0 reverts reported): finding L-3.

### Token integration

`token-integration-analyzer` does not apply: TRUST is the chain's native currency, sent as
`msg.value`; the enforcer holds, transfers and approves no token, and integrates no ERC-20 or
ERC-721.

### Guidelines (guidelines-advisor, secure-workflow-guide)

Design is minimal: one caveat, no funds, no upgrade path, no assembly of its own (ExecutionLib's
is the framework's), immutables for every parameter, inheritance limited to the framework's
`CaveatEnforcer` and OpenZeppelin `Ownable2Step`. Special features: not upgradeable, no ERC to
conform to, no token. Security properties are written down (threat model, "Properties pinned")
and tested by fuzz, invariants and a fork suite against the real `DelegationManager`. Gaps are
operational: no CI job runs `forge test`, coverage or Slither (there is no `.github/workflows`),
and the owner is a single EOA.

### Code maturity scorecard (Trail of Bits, 0-4)

| Category | Rating | Evidence |
| --- | --- | --- |
| Arithmetic | Satisfactory (3) | No `unchecked`, no division; parser bounded to 12 digits; window written without subtraction; fuzzed edges |
| Auditing | Moderate (2) | `DelegationUsed`, `AdminSet`, OZ ownership events on every write; no monitoring or incident-response plan yet; event consumers must filter the manager (L-1) |
| Authentication / access controls | Satisfactory (3) | `Ownable2Step`, renounce disabled, owner and admin compromise documented and tested (delisting); one EOA owner, no multisig |
| Complexity management | Satisfactory (3) | 452 lines, one check per private function, ADR 0005 order documented in NatSpec |
| Decentralization | Moderate (2) | Immutable contract; but the owner alone curates the admin list and an admin can open any quest's window (bounded by caps, deposit-only, owner keeps the last word); users opt out by `disableDelegation` |
| Documentation | Satisfactory (3) | ADRs 0002, 0004, 0005, 0008, the plan, full NatSpec, this review with vault facts |
| Transaction ordering risks | Satisfactory (3) | Only race is first-use among a delegate and its sub-delegates (accepted, ADR 0004); schedules verified live |
| Low-level manipulation | Strong (4) | No assembly, no low-level call, no `delegatecall`; selector extraction documented |
| Testing and verification | Satisfactory (3) | 100% coverage, oracle and totality fuzzing, 6 invariants, 41 fork tests, manual mutants; no CI, no automated mutation testing |

Roadmap before mainnet (with `audit-prep-assistant`): a CI job for `forge test`, coverage and
Slither; the owner as a multisig (a user decision, needs an ADR); the 1155 receiver-approval
check (ADR 0005); the resolution script's manager filter (L-1).

### Findings of this pass

| ID | Severity | Location | Finding | Recommendation |
| --- | --- | --- | --- | --- |
| L-1 | Low | `src/QuestVoteEnforcer.sol:302` | Any caller of `beforeHook` emits a `DelegationUsed` under its own address with values it chose | No contract change. Resolution script (ADR 0007) filters `delegationManager` on the canonical `DelegationManager` and pairs with `RedeemedDelegation`; add one line to the plan's "Results" section |
| L-2 | Low | `test/mocks/MockMultiVault.sol:183`, `:161-215` | The mock reverts with a `require` string, and its functions have `@notice` without `@param` / `@return` (`solidity.md`: custom errors only, full NatSpec) | Replace the `require` with a custom error (for example the vault's `0xbdd4a699` selector as a named error) and add the missing tags |
| L-3 | Low | `test/QuestVoteEnforcer.invariant.t.sol:159-267` | The invariant campaign never proves it reached the delegated path: the handler swallows reverts and non-vacuity is checked only from `setUp` | Add `afterInvariant()` asserting `handler.delegatedVotes() > 0` and `handler.ownerExecutions() > 0` |
| I-1 | Info | repository | No CI runs the contract suite or Slither | Add before mainnet |
| I-2 | Info | `script/DeployQuestVoteEnforcer.s.sol` | 0% in offline coverage; covered by the 9 deploy fork tests | None |

No critical, high or medium finding. The earlier notes (scheduling must stake, duplicate
schedules, mainnet receiver approval, `forge build` panic) stand.

### Verdict

**PASS.** L-1 to L-3 should be fixed; none blocks the merge.

### Fixes after the reviewer pass (2026-12-06)

| Finding | Fix | Commit |
| --- | --- | --- |
| L-1 | `spec/plan/quest-delegation.md`, "Results": the resolution script keeps only `DelegationUsed` events whose indexed `delegationManager` is the canonical `0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3` and matches each to the `RedeemedDelegation` of the same transaction. No contract change. | `51d4df11` |
| L-2 | `MockMultiVault.getVaultType` reverts with the custom error `MultiVaultCore_TermDoesNotExist(bytes32)`, selector `0xbdd4a699` (`cast sig`), the vault's own error; every mock function has `@param` / `@return`. Pinned by `test_Mock_GetVaultTypeRevertsLikeTheVaultOnAnUnknownId` (unit) and `test_Fork_VaultGetVaultTypeRevertsOnAnUnknownId` (the real vault 0x2Ece reverts with the same data). | `54cb6d11` |
| L-3 | `afterInvariant()` asserts every run accepted at least one delegated vote and one owner execution. It failed first (red) with the old handler; the handler now keeps three warps in four inside the window, delists the admin on one call in eight, redeems on one delegated call in eight and draws values up to 1.5 caps (a third above the cap), and `[invariant] depth` is 128. Green on six fuzz seeds (1-6). Note: Foundry replays a persisted invariant counterexample from `cache/invariant/` first; clear it after changing the handler. | `e22b695f` |

After the fixes: `forge test --force` 102 passed, 2 fork suites skipped, 0 warnings; fork suites
33 and 9 passed on anvil, one file at a time; `src/QuestVoteEnforcer.sol` coverage still 100%
(115/115 lines, 163/163 statements, 34/34 branches, 17/17 functions).

## Domain escape fixed (2026-12-08, spec ADR 0031)

- **High, fixed: a quest-scoped delegation could vote on any quest.** `_validateDomain` accepted a
  domain when `(quest, best of, domain)` existed. Anyone can create that triple: a delegate holding
  a voice scoped to quest Q created `(Y, best of, Q)` and voted with it on quest Y, inside Y's
  window and under the cap. Pointed out by Jeremie (PR #27, `spec/brainstorm/popup-free-delegation.md`),
  reproduced red by `test_RevertWhen_DelegateLinksAnotherQuestUnderTheDomain`. Fix: the domain must
  be the collection (depth 0) or equal the quest (depth 1); every other domain reverts
  `QuestNotInDomain`, whatever triples exist (`test_RevertWhen_DomainIsATopicHoldingTheQuest`
  replaces `test_Owner_DomainHoldingTheQuestPasses`, which pinned the hole as a feature). Deeper
  domains will need hops attested by stake, as Mission 10's `GraphDomainScope` does.
- **Deployed code affected.** `0xc57Aa2D55c7633BbE3A7AA8596754AF122fda16D` on 13579 carries the
  old check; it is replaced by a redeployment and the delegations signed against it are signed
  again. The redeploy is deferred by the user (2026-12-08, ADR 0031) to the delegation-manager
  enforcer change, one migration instead of two; until then the 13579 deployment, holding test
  TRUST only, keeps the escape. Nothing is deployed on 1155.
- **Reviewer pass (contract-reviewer, 2026-12-08): PASS.** L-1 fixed: fork tests
  `test_Fork_RevertWhen_QuestDelegationLinksAnotherQuest` and
  `test_Fork_RevertWhen_RelayLinksAnotherQuestUnderItsNarrowedDomain` create the triple on the
  real vault and expect `QuestNotInDomain`. L-2 (app `buildRelay` accepts a non-quest domain under
  a collection parent) left: the profile's domain menu offers only the collection and the app's
  quests, and the enforcer refuses any other domain. L-3 fixed (a hook test stub of the old rule
  removed). I-1 fixed (ADR 0031 gas wording). I-2 fixed (Front-running section above).


## Manager link and own votes (2026-12-08, spec ADRs 0032-0034)

**Change.** Terms of 128 bytes name a `manager` (the owner's delegation manager, DM). Such a link
is valid only when its delegator is the wallet's voting account, recomputed on chain
(`votingAccountOf`: CREATE2 of the SimpleFactory, salt `0x`, the Smart Accounts Kit's
ERC1967Proxy to the canonical HybridDeleGatorImpl, owner = wallet), else
`ManagerLinkNotFromVotingAccount`. Redeemed by the DM it names, it is an own vote: deposits only,
receiver = wallet, entries of the quest, domain; no window, no cap, no use flag. Redeemed through
a longer chain, it checks a delegated vote (window, default curve, its cap as the owner's total
per execution) and sets no use flag: the links above it set theirs. 96-byte terms behave as before.

**Checklist deltas.** Reentrancy: no new external call (`votingAccountOf` is `pure`). Access
control: the manager link binds `terms.wallet` to the delegator for the first time, so a stranger
cannot root a manager link at someone else's wallet (unit fuzz and
`test_Fork_RevertWhen_AnotherVASignsAManagerLinkForMax`). Events: an own vote and a manager link
write nothing, so emit nothing; the flag write and `DelegationUsed` are unchanged. Input
validation: a 128-byte term with a zero manager reverts `ZeroAddress`; any other length reverts
`InvalidTermsLength`.

**Fork results (`test/fork/DelegationManager.fork.t.sol`, anvil fork of 13579, 2026-12-08).**
Voting accounts and DMs (`MultiSigDeleGator`, threshold 1, signers wallet and browser key) are
deployed by the canonical SimpleFactory at their derived addresses; the live 13579 account
`0x09defE204eD525D3F2F2dce7e78C9EEDE8bbf9b2` of `0xb4667140BD5DEAbf77348CBddB7C5F8340198c0C`
matches `votingAccountOf`. The browser key submits its DM's user operations with zero fees: the
DM pays no prefund and holds nothing. Eight owners delegate to Saulo's DM, Saulo relays each to
Z's DM, Z casts the eight voices in one user operation: 4,890,699 gas. A delegation to a DM not
yet deployed works once its owner sets up. Revocation of one delegation by the browser key, of a
relay by its carrier, and of everything by the wallet (disabling the manager link through the VA)
each stop the chains they should and no others.

**Findings.**

- **Medium (design, open): a stolen browser key controls the DM.** With threshold 1 every signer
  acts alone: the key can `removeSigner(wallet)` or `replaceSigner` (pinned by
  `test_Fork_StolenKeyRemovesTheWallet_WalletStillKillsEverything`). The owner's own TRUST stays
  safe: the wallet disables the manager link through the VA, which the key cannot touch, and every
  chain rooted at the owner's VA stops. What the owner cannot take back is the DM itself: its
  address is derived from the wallet with a fixed salt, so voices other people delegated to that
  DM stay usable by the thief (within their caps, domains and windows) until each delegator
  revokes. Mitigation decided (user, 2026-12-08, ADR 0036): versioned DM salts, the active DM
  named by the wallet's live manager link, and the app warning delegators when a delegate moves.
  Delegators' voices given to the taken-over DM stay usable until each delegator revokes (ADR
  0037): the delegator's browser key follows the delegate to its active DM when the app opens,
  revoking the old delegation (ADR 0038).
- **Low (design): a stolen key spends the budget as own votes.** Own votes have no cap and no
  window: the key can deposit the whole VA budget on entries of collection quests, always for the
  wallet (receiver checked; transfers out and redeems refused, pinned by
  `test_Fork_RevertWhen_OwnVoteSendsTheBudgetElsewhere`). The shares are the wallet's, which can
  withdraw them; the loss is the vault's fees and the misplaced votes. Bounded by the budget the
  user chose (ADR 0033).
- **Info: removing a key voids every delegation it signed.** `MultiSigDeleGator` checks ERC-1271
  against its signers at redemption time, so `removeSigner(key)` invalidates the key's
  delegations and relays at once (`test_Fork_RemovingAKeyVoidsTheDelegationsItSigned`). Useful
  against a copied key, but a key rotation means signing every delegation again with the new key.
  The manager link, signed by the wallet through the VA, survives key changes
  (`test_Fork_ANewKeySignsAfterTheWalletAddsIt`).
- **Info: failed user operations do not revert.** The EntryPoint reports `success = false` in
  `UserOperationEvent` and the reason in `UserOperationRevertReason`; the app must read both to
  surface the revert reason (`test_Fork_FailedUserOpIsReportedNotReverted`).
- **Info: the DM salt is not fixed yet.** The fork suite uses a test-only salt; the services step
  fixes it, and it decides the DM address of every wallet.

## Reviewer pass of the manager link (2026-12-08, commits `3b6f1c96`, `334fb971` against `766d80b5`)

**Reviewer:** contract-reviewer agent. Scope: `src/QuestVoteEnforcer.sol` (the manager link, own
votes, `votingAccountOf`), `test/QuestVoteEnforcer.t.sol` and `test/fork/DelegationManager.fork.t.sol`,
against `spec/plan/delegation-account.md` and ADRs 0031-0034.

### Runs

| Command | Result |
| --- | --- |
| `forge test --force` | 125 passed, 0 failed, 3 skipped (the fork suites without RPC); zero compiler warnings |
| `forge coverage --no-match-path 'test/fork/*'` | `src/QuestVoteEnforcer.sol` 100% lines (130/130), statements (186/186), branches (41/41), functions (19/19) |
| `INTUITION_TESTNET_RPC=<anvil fork of 13579 at :8571>`, each fork suite | `DelegationManager` 23, `QuestVoteEnforcer` 35, `DeployQuestVoteEnforcer` 9: all pass |
| `forge test --gas-report` (unit) | deployment 2,463,443 gas / 12,688 bytes; `beforeHook` min 29,907, median 43,983, max 137,796; `votingAccountOf` 6,287 |
| fork gas | own vote, two redemptions in one test: 776,038; Z casts 8 relayed voices in one user operation: 4,890,699 |
| Slither 0.11.5 (same command as the 2026-12-06 pass) | 33 results, same detectors and triage as that pass (`uninitialized-local` x2, `unused-return` x2, `calls-loop` x2, `timestamp`, `solc-version`, `naming-convention` x25); nothing new from the change. `defaultCurveId_` is still read only on the delegated path |

The pinned `PROXY_CREATION_CODE` (1,008 bytes) is byte-identical to `ERC1967Proxy.bytecode` in the
installed `@metamask/delegation-abis` 0.11.0 (`dist/index.js`), the version `bun.lock` resolves
for `@metamask/smart-accounts-kit` 0.3.0. The app derives voting accounts with
`Implementation.Hybrid`, `deployParams [owner, [], [], []]`, `deploySalt '0x'`
(`apps/quest/app/lib/delegation/voting-account.ts`), which `votingAccountInitCode` reproduces.
The derivation is anchored by two SDK-computed vectors (unit) and the live 13579 account
`0x09de…f9b2` (fork); the fuzz test of `votingAccountInitCode` only re-checks the CREATE2 formula.

### Threat model deltas

- **Reentrancy:** clean. No new external call; `votingAccountOf` is `pure`. The flag write still
  follows every view call.
- **Access control:** clean. A 128-byte link passes only with `_delegator == votingAccountOf(terms.wallet)`;
  the DelegationManager passes each link's own delegator, and the VA's ERC-1271 accepts only its
  owner, the wallet. A browser key signing as the VA fails ERC-1271; signing as its DM fails
  `ManagerLinkNotFromVotingAccount`; another VA naming Max's wallet fails the recomputation (fork
  tests). A third party reaches the own-vote branch only as `_redeemer == terms.manager`, an
  address the wallet signed into the terms; in a longer chain that redeemer is the leaf delegate,
  so only the owner's own DM gets there, and every other link of that chain (96-byte terms, signed
  by a DM) still runs the full delegated checks and sets its flag.
- **Use twice:** clean. With the manager link unflagged, the once-per-quest rule moves from the
  chain's root to the first DM-signed link above it: Saulo and every sub-delegate of Saulo flag
  `toSaulo`, so a voice is still used once per quest across its relay subtree (fork
  `test_Fork_RevertWhen_TheVoiceIsUsedTwiceOnAQuest`). The manager link redeemed alone by anyone
  other than `terms.manager` repeats without a flag (unit
  `test_ManagerLink_DelegatedVotePassesTwiceOnAQuestWithNoFlagNorEvent`); see L-1.
- **Integer arithmetic:** clean. No new arithmetic.
- **Input validation:** clean. Terms are exactly 96 or 128 bytes; a 128-byte term with a zero
  manager reverts `ZeroAddress`. `terms.manager` is not checked against the wallet's DM: the wallet
  signs it, and a wrong one only gives the owner's own account the delegated path.
- **Front-running / MEV:** clean. Own votes have no window and no order dependence; nothing new.
- **Signature replay:** clean. The manager link is an ordinary EIP-712 delegation; its revocation
  (`disableDelegation` from the VA) stops own votes and every chain through it (fork).
- **Oracles:** clean. Own votes read no schedule; delegated votes through the manager link read it
  as before.
- **DoS:** clean. No new loop; `votingAccountOf` hashes a fixed 1.2 kB.
- **Upgradeability:** clean. Not upgradeable. The VA is a UUPS proxy the wallet controls; its
  address, which is all the enforcer recomputes, does not change on upgrade or ownership transfer.
- **Events:** clean. Own votes and manager-link uses write nothing and emit nothing; the
  DelegationManager's `RedeemedDelegation` (redeemer = the DM) is what attribution reads.

### Findings of this pass

- **L-1 (Low) `src/QuestVoteEnforcer.sol:358`: an open or mis-addressed manager link is unflagged.**
  The enforcer cannot see a link's `delegate`. If the wallet ever signs a manager link with
  `delegate = ANY_DELEGATE`, or a delegate other than `terms.manager`, that delegate (or anyone)
  redeems it alone on the delegated path: window and manager cap apply, no flag, so it repeats on
  every quest until the budget is spent, always for the wallet. Fix in the services step: the
  manager link is built in one place with `delegate == terms.manager == the wallet's DM`, pinned by
  a vitest; the app refuses to sign anything else.
- **L-2 (Low) stale documentation of shared use.** The contract `@notice`/`@dev`
  (`src/QuestVoteEnforcer.sol:15-25`) still speaks of "the self-delegation" and says a relay chain
  shares "the root's use"; this file's "Shared use across relays" says the root link always flags.
  With the manager link the root sets no flag and the shared use sits on the first DM-signed link.
  The `Args` NatSpec (`:57-58`) says the witnesses are ignored "on the owner's path" only; they are
  ignored on the own-vote path too. Update the comments and the section.
- **L-3 (Low) the derivation can drift with a dependency bump.** `@metamask/smart-accounts-kit`
  0.3.0 takes `@metamask/delegation-abis` `^0.11.0`; a 0.11.x release with other proxy bytecode
  would move the app's new voting accounts away from `votingAccountOf`, and their manager links
  would revert (fail closed, liveness only). Pin the two SDK vectors of
  `test_VotingAccountOf_MatchesTheSmartAccountsKit` in an app vitest of `voting-account.ts` so a
  bump fails CI.
- **I-1 tests that do not pin their reason.** `test_Fork_RevertWhen_ADMDelegatesWithoutAManagerLink`
  uses a bare `vm.expectRevert()`: an enforcer revert would also pass it (the shares assertion
  holds either way). `test_Fork_RevertWhen_TheVoiceIsUsedTwiceOnAQuest` uses
  `expectPartialRevert`, so it does not prove the revert is on `toSaulo`'s hash. Pin the inner
  reason and the hash.
- **I-2 the invariant suite does not drive manager links.** Its handler calls only the 96-byte
  delegated and owner paths. An invariant "a 128-byte link never sets a flag, and its own-vote
  branch is reached only with `redeemer == manager`" would cover sequences the unit tests do not.
- **I-3 own votes from a longer chain.** The plan says an own vote "is a chain of one link"; the
  enforcer does not count links. A chain whose leaf delegate is the owner's DM gets the own-vote
  treatment on the manager link while its other links keep every delegated check: harmless, but
  the plan's wording is stronger than the code.
- **Open from the implementer's notes:** the Medium (a stolen browser key keeps the DM, whose
  address is fixed by the wallet) is a design point of ADR 0032, not of this contract. It needs the
  user's decision or written acceptance before the DM salt is fixed in the services step.

### Verdict

PASS for `QuestVoteEnforcer` as changed: no Critical, High or Medium in the contract. L-1 to L-3
are to be fixed in the services step (L-2 before the redeploy of step 6); the design Medium above
is the user's to decide before step 4 fixes the DM salt.

## Testnet deployment and stress test (2026-12-08, spec ADR 0035)

**Deployment.** `0x003f63F50Dc1C1d1FF75345AbC68197502b534Af` on 13579, transaction
`0x69e4710684ee3fc4527c6161d1c137a3975864bdf71cb2cff4d7720fa2436338` (block 9657783, 2,488,001
gas), from commit `d7aba0eb`. Read back on chain: `owner()` = `0x0478…0F74`, `isAdmin` true for
`0x0478…0F74` and `0x868f…Daf0`, `MULTI_VAULT()` = `0x2Ece…AB91`, and `votingAccountOf(0xb466…0c0C)`
= `0x09de…f9b2`, the live voting account the app deployed. Verified on Blockscout (`forge verify-contract`, "Pass - Verified"), confirmed by polling
`/api/v2/smart-contracts/0x003f…34Af` independently: `is_verified: true`, `QuestVoteEnforcer`, solc
`v0.8.23+commit.f704f362`.

**Stress test.** The ten OWS test wallets were onboarded on the delegation manager by script: voting
account at its derived address, `approve(VA, 1)`, a budget, a `MultiSigDeleGator` DM (test salt)
with a throwaway browser key added by the wallet's user operation, the key's gas float, and the
manager link signed by the wallet. Roles: Z = account 1, Saulo = account 2, owners = accounts
3-10. Quests are the existing 13579 quests ("Delegation E2E test quest", Y and Z with an open
window; "Implement a feedback" before its window; "Give actionable feedback" after it). Votes and
revocations are real user operations signed and submitted by the browser keys or the wallets with
zero fees; revert paths are `eth_call` redemptions from the redeeming DM, decoded to the exact error.

| Scenario | Result on 13579 |
| --- | --- |
| Own vote by each of the 10 keys on a quest whose window is closed | 10/10 succeed, shares on each wallet (wallet 9 first hit `MultiVault_HasCounterStake` on an entry where it holds AGAINST, then succeeded on another entry) |
| 8 owners to Saulo, Saulo relays each to Z, Z casts the 8 voices in one user operation | succeeds, 4,063,869 gas (transaction `0xe6f40f53…8b79`), 8/8 owners gain shares |
| Saulo, then Z's relay, reuse a voice on the quest it was used on | `DelegationAlreadyUsed` on the owner-to-Saulo hash |
| The same voice on another quest; a second delegation of the same owner on the same quest | both succeed (the manager link sets no flag) |
| Delegated vote before and after the window | `OutsideDelegationWindow` |
| Above the delegation's cap; above the manager link's cap | `CapExceeded` with each cap |
| A quest-scoped delegation on another quest | `QuestNotInDomain` |
| Browser key signs a manager link as the VA; as its DM; another VA names the wallet | `InvalidERC1271Signature`; `ManagerLinkNotFromVotingAccount` (twice) |
| A DM delegates with no manager link under it | reverts (the DM holds nothing) |
| Another DM redeems the manager link | `InvalidDelegate` |
| Own vote to another receiver, a transfer out, a term outside the quest | `InvalidReceiver`, `InvalidTarget`, `NotAQuestEntry` |
| The delegate disables the delegator's delegation | `InvalidDelegator` |
| Browser key revokes one delegation | Saulo and Z's relay get `CannotUseADisabledDelegation`; the owner's own vote still passes |
| A carrier revokes its relay | Z blocked, Saulo keeps the parent |
| Wallet revokes its manager link through the VA | own vote, Saulo and Z all get `CannotUseADisabledDelegation` |
| Wallet removes the key, then adds it back | the key's delegation fails `InvalidERC1271Signature`, then passes again |
| Browser key removes the wallet from its DM (finding above), then restores it | succeeds both ways: confirms the Medium on the real network |

47/47 checks pass once the counter-stake case is read as the vault's rule.

- **Info (app): counter stake.** The vault refuses a FOR deposit from a wallet that holds AGAINST
  on the same triple, and the reverse (`MultiVault_HasCounterStake`); the own-vote and delegated
  planners must skip or explain such entries.

## The delegate's manager link (2026-12-08, spec ADR 0039)

**Change.** Terms of 160 bytes, `abi.encode(wallet, domainId, capPerQuest, manager, delegateLink)`,
name the hash of the delegate's manager link. When it is non-zero, `beforeHook` first asks the
calling DelegationManager `disabledDelegations(delegateLink)` and reverts `DelegateLinkDisabled`
if true, whoever redeems. 96- and 128-byte terms are unchanged.

**Checklist deltas.** Reentrancy: one new external call, a `view` on `msg.sender` (compiled to
`STATICCALL`), before the only write; a caller other than the canonical DelegationManager can only
answer for its own namespace, and its answer gates nothing on the real one
(`test_DelegateLink_IsReadFromTheCallingManager`). Access control: the hash is chosen and signed by
the delegator; only the delegate's wallet, through its voting account, can disable that link, and a
disabled hash cannot be re-enabled by anyone but its delegator (the voting account). Input
validation: `InvalidTermsLength` for every length other than 96, 128 and 160 (159 and 192 pinned).

**Effect, pinned on the fork.** When a delegate's DM is taken over and the delegate's wallet disables
its manager link, every voice naming that link stops at once: the holder of the DM gets
`DelegateLinkDisabled`, and so does the next delegate of a relay below it, while the delegator's own
vote and its other delegations go on. This closes the exposure ADR 0037 describes for delegations
that carry the link; delegations signed with `delegateLink = 0` (delegate not onboarded) keep it
until the follow (ADR 0038) re-signs them.

**Tests.** Unit: decoding, lengths 159 and 192, live and disabled links, a fuzzed redeemer and time,
zero link, the calling manager, a manager link carrying a disabled link. Fork
(`DelegationManager.fork.t.sol`, 27 tests): linked chain votes, takeover then link disabled, the
relay's delegate disabling its link, the follow after the move. `forge test` with the fork RPC: 205
passed. Coverage of `src/QuestVoteEnforcer.sol`: 134/134 lines, 192/192 statements, 44/44 branches,
19/19 functions.

## Reviewer pass of the delegate link (2026-12-08, commit `7d236242` against `c1e23e59`)

**Reviewer:** contract-reviewer agent. Scope: `src/QuestVoteEnforcer.sol` (160-byte terms,
`getTermsInfo`, the `DelegateLinkDisabled` check in `beforeHook`), `test/QuestVoteEnforcer.t.sol`
and `test/fork/DelegationManager.fork.t.sol`, against ADR 0039 with ADRs 0032-0038 and
`spec/plan/delegation-account.md`. Framework read: `DelegationManager.disableDelegation` and
`enableDelegation` (v1.3.0) are both `onlyDeleGator(_delegation.delegator)`.

### Runs

| Command | Result |
| --- | --- |
| `forge test --no-match-path 'test/fork/*'` | 134 passed, 0 failed; no compiler warning |
| `INTUITION_TESTNET_RPC=<anvil fork of 13579 at :8571> forge test` | 205 passed, 0 failed (`DelegationManager` 27, `QuestVoteEnforcer` fork 35, `DeployQuestVoteEnforcer` 9, unit 127, invariant 7) |
| `forge coverage --no-match-path 'test/fork/*'` | `src/QuestVoteEnforcer.sol` 100% lines (134/134), statements (192/192), branches (44/44), functions (19/19) |
| `forge test --gas-report` (unit) | `beforeHook` min 29,885, median 88,599, max 137,853; `getTermsInfo` 804-1,417. The check adds one `STATICCALL` to the already warm caller and one cold `SLOAD` on it, about 2.6k gas per link that names a delegate link (estimate, not isolated by a test); nothing when the link is zero |
| Slither 0.11.5 (command of the 2026-12-06 pass) | 33 results, same detectors and triage as before; nothing on the new call |

### Threat model deltas

- **Reentrancy:** clean. One new external call, `disabledDelegations` on `msg.sender`, declared
  `view` in `IDelegationManager` and compiled to `STATICCALL`: the callee cannot write, so it cannot
  reenter a state change. It runs before the only write (`_used`). A caller without code fails the
  return decoding and reverts its own call.
- **Access control:** clean. Only the delegator of the named link (the delegate's voting account,
  driven by the delegate's wallet through ERC-1271 or a direct call) can disable or re-enable it.
  The delegate's DM cannot make its VA call the DelegationManager: every redemption of the manager
  link runs `_decodeVote`, which allows only the MultiVault as target. A third party cannot disable a
  hash it is not the delegator of (preimage resistance). A delegator naming someone else's link only
  hands that party a stop switch over the delegator's own voice; a carrier naming one on a relay only
  over that relay and what hangs below it, which the carrier can already disable.
- **Non-canonical callers:** clean. `beforeHook` is public; another caller gets its own answer from
  its own `disabledDelegations`, as with the `_used` namespace, and gates nothing the canonical
  DelegationManager redeems (`test_DelegateLink_IsReadFromTheCallingManager`). A fake manager cannot
  execute on a voting account or DM: HybridDeleGator accepts `executeFromExecutor` only from its
  immutable DelegationManager.
- **Integer arithmetic:** clean. No new arithmetic.
- **Input validation:** clean. Terms are exactly 96, 128 or 160 bytes (159 and 192 pinned). The
  128-byte branch now decodes field by field, keeping the address-cleanliness checks of
  `abi.decode` and the `ZeroAddress` on a zero manager. The 160-byte branch decodes the static
  `Terms` struct, whose encoding equals the five-field tuple; a zero manager there means a
  delegation or relay, a non-zero one a manager link with the same `votingAccountOf` check as 128
  bytes (see L-2).
- **Own-vote and manager-link paths:** clean. A 160-byte manager link behaves as a 128-byte one once
  the link check passes: same `ManagerLinkNotFromVotingAccount`, same own-vote branch, no flag. A
  manager link's own delegate is the owner's DM, which has no other manager link to name, so the app
  has no reason to set one; if the wallet does, it can only stop its own DM's votes, and the owner
  still votes from the wallet.
- **Front-running / MEV:** clean. A delegate can disable its link just before a voice is used; that
  is the intended stop and equals refusing to vote. Nothing else depends on order.
- **Signature replay:** clean. `delegateLink` is inside the signed terms, so the delegation hash
  covers it; a new hash means a new signature (the follow, ADR 0038).
- **Oracles:** clean. The DelegationManager's `disabledDelegations` is the only new state read, and
  it is the same state the manager already enforces on every chain.
- **DoS:** clean. No loop; one call per link that names a link. A delegate stopping every voice
  that names its link, relays below included, is the design (ADR 0039), and the follow re-signs.
- **Upgradeability:** clean. Not upgradeable; the DelegationManager is not a proxy.
- **Events:** clean. The check writes nothing; the manager's `DisabledDelegation` and
  `EnabledDelegation` events are what an indexer reads to know a link's state.

### Findings of this pass

- **L-1 (Low) `src/QuestVoteEnforcer.sol:318-323`: stale `beforeHook` NatSpec.** The `@dev` lists the
  checks "in spec ADR 0005 order" without the delegate-link check, and still says "External calls are
  view calls to the immutable MultiVault"; there is now also a view call on `msg.sender`. Add the
  check (after the mode and the terms, before check 1) and the caller read to the `@dev`.
- **L-2 (Low) 160-byte manager links are allowed but only half pinned.** ADR 0039 says 96- and
  128-byte terms keep their meaning; it does not say a manager link may use 160 bytes, while the
  `Terms` NatSpec says "for either". The only unit test of a 160-byte manager link has a disabled
  link and stops at `DelegateLinkDisabled`, so nothing pins that a 160-byte link with
  `manager != 0` from a non-VA delegator reverts `ManagerLinkNotFromVotingAccount`, nor that its own
  vote passes unflagged with a live or zero link (coverage is 100% because the branches are shared
  with 128 bytes). Either add those two tests, or refuse `manager != 0` at 160 bytes; record which in
  the next ADR.
- **I-1 the check fails open on a wrong hash.** The enforcer cannot see that `delegateLink` is the
  delegate's manager link: any hash never disabled, or a typo, silently removes the protection. The
  services step should compute the hash from the delegate's full manager link and check, in a
  vitest, `delegator == votingAccountOf(delegate wallet)`, `delegate == ` the DM this delegation
  names, the caveat's `manager` equal to that DM, and `disabledDelegations(hash) == false` at
  signing time.
- **I-2 a disabled link can be re-enabled.** `enableDelegation` lets the delegate's wallet revive
  its old link, and with it every voice naming it, also at a DM it left after a takeover. Only the
  delegate's wallet can do it; the app's move flow must never call it on a link of a DM it left.
- **I-3 wording.** ADR 0039 says the check "runs before any other check"; in code it follows the
  mode check and the terms decoding, which are input validation. Harmless.
- **I-4 test reasons.** `testFuzz_RevertWhen_DelegateLinkIsDisabled_AnyRedeemer` holds for any time
  because the check precedes the window, which is what it pins. In
  `test_Fork_RevertWhen_TheDelegateDisablesItsManagerLink_VoicesStopAtOnce`, the final
  `assertFalse(_redeemOp(...))` does not pin the reason, but the two pinned `DelegateLinkDisabled`
  reverts before it do.

### Verdict

PASS for `QuestVoteEnforcer` as changed in `7d236242`: no Critical, High or Medium. L-1 and L-2
should be fixed before the 13579 redeploy ADR 0039 calls for; I-1 and I-2 belong to the services
step.

**Fixes after the delegate-link pass (2026-12-08).** Low 1 fixed: `beforeHook`'s `@dev` names the
delegate-link check and the view call on the caller. Low 2 fixed by tests, keeping 160-byte manager
links allowed (ADR 0039's terms carry `manager`): `test_RevertWhen_LinkedManagerLinkIsNotFromTheVotingAccount`
and `test_LinkedManagerLink_OwnVotePassesWithALiveOrZeroLink`. The Info items on a wrong hash and on
`enableDelegation` go to step 4 (plan, step 4 check).

## Testnet redeployment with the delegate link and stress test (2026-12-08, spec ADR 0039)

**Deployment.** `0xEF4bf8cD70729BD1121011D25b58830fD52328C6` on 13579, transaction
`0x1d6dd9eb7ef423675f5c09cc759fba6f3da05564873530083bac028a8267b596` (block 9659862, 2,564,160
gas), from commit `6c10dda4`; read back: owner `0x0478…0F74`, admins `0x0478…0F74` and
`0x868f…Daf0`, `LINKED_TERMS_LENGTH()` = 160. It replaces `0x003f…34Af` in the manifest. Verified on Blockscout
("Pass - Verified"), confirmed by polling `/api/v2/smart-contracts/0xEF4b…28C6`: `is_verified: true`,
solc `v0.8.23+commit.f704f362`.

**Stress test, second run.** The ten OWS wallets re-onboarded on it with DM v1 (salt
`quest.delegation-manager.v1`, ADR 0036) and new manager links; every delegation and relay names
its delegate's manager link. The first run's scenarios (S1-S13) all pass again, wallet 9 voting on
an entry where it holds no AGAINST position. Two new scenarios on the real network:

| Scenario | Result on 13579 |
| --- | --- |
| S14 Saulo's browser key removes Saulo's wallet from its DM; Saulo's wallet disables its manager link | the DM's holder, Z through Saulo's relay, and a real user operation by the thief all hit `DelegateLinkDisabled`; owners keep their own votes |
| S15 Saulo's wallet deploys DM v2 (salt v2), adds a new key, signs a new manager link; owner 4's key revokes the old delegation and signs it to DM v2 naming the new link | Saulo's new key votes owner 4's voice from DM v2, shares on owner 4's wallet |

56/56 checks pass. Z's eight relayed voices in one user operation: 4,072,745 gas.

## Step 4 testnet run (2026-12-08, `apps/quest/scripts/e2e-testnet.ts`)

The step 4 services driven end to end on 13579 against `0xEF4b…28C6`, every call built by
`app/lib/delegation/`, the wallets signing through OWS only, the browser keys throwaway keys
from `createManagerKey`. Parties: A, B, C = wallets 3, 4, 5; D, E, F = wallets 6, 7, 8 (wallet 2,
its DM v1 taken over, and wallet 9, AGAINST on a quest entry, left out). Predicate atoms created
first: `has voting account` `0x91f9…595e` (tx `0x4054fd0c…7497dc`), `has delegation manager`
`0xbc43…7a87` (tx `0x012be3e3…183431`), recorded in `deployments/13579.json`.

**Quests.** By the user's rule the run deposits only on a real quest, named by term id. The
collection's quests on 13579 (indexer, by the manifest's `best of` and collection ids): three
test quests of ours (E2E, Y, Z), two by Jeremie's `0x868f…Daf0`, "Give actionable feedback"
`0x1c60…18f8` (delegation window closed 2026-12-07 23:59:59 UTC) and "Implement a feedback"
`0xc69e…4538` (window 2026-12-12 00:00:00 .. 2026-12-14 23:59:59 UTC), and four unscheduled
proposals with no entry. No real quest has an open window. In the first run below every vote was an
`eth_call` simulation of the DM's redemption on `0xc69e…4538`, entry `0x9fa5…c2de`: nothing was
deposited. The second run casts what the user then approved (see "Second run").

| Step | Outcome on 13579 | Transactions (gas) |
| --- | --- | --- |
| 1 Setup A..F, both popup savers (ADR 0056), fresh key store | pass: 6/6; DMs v1 already deployed by the stress test, so the plan was create key, float, sign `addSigner`, key submits, sign link: 3 popups planned = 3 opened; wallet and key signers, VA approved and funded | float 21,000 each; `addSigner` user op 122,514-122,526 each (A `0x15b094ed…85434b`, B `0x9b88336f…2191aa`, C `0x86218532…72f785`, D `0xed045c55…69af01`, E `0xc82b08ff…ff2c81`, F `0xc1651671…873f76`) |
| 2 Manager links published (wallet as creator), `(wallet, has voting account, VA)` | pass: 6/6; `checkManagerPublication`, `signsForDelegator` and `checkPublicationThroughManager` pass; the indexer's `managerLinkReader` serves each link and `activeManager` picks DM v1 | link atoms 351,097, link triple 526,942, VA atom 328,216, VA triple ~526,940 per wallet (A triple `0xf22a7fbc…a60ddb`) |
| 3 A's own vote through its manager link | blocked (no quest to deposit on): `planOwnVote` = manager, the DM's redemption simulates ok | none |
| 4a A→B delegation, B→C relay (keys sign) | fail in this run, script error: the delegation passes the publisher's checks; the relay was refused `parent-missing` because the run publishes no delegation, which is the publisher's rule. The script now asserts that refusal | none |
| 4b B and C vote A's voice, attribution | blocked: simulation reverts `OutsideDelegationWindow(0xc69e…4538, 1796774400, 1797379199, now)` | none |
| 5 B revokes its relay; B disables its manager link | pass: relay disabled, C's vote `CannotUseADisabledDelegation`; B's link disabled by a wallet-signed HybridDeleGator op, `activeManager` falls back to default, B's vote of A `DelegateLinkDisabled(0x7161…02bc8)` | revoke `0x3a8ed0d1…8082b9` (120,841); disable link `0x83909c76…689a12` (117,241) |
| 6 D loses its key | pass up to the vote: other device's key added, key store cleared, `detectRecovery` no-key, `listManagerKeys` lists both, new key floated, replaceSigner + removeSigner in one wallet-signed op, healthy, old and other keys gone; F's vote under the old signature `InvalidERC1271Signature`; `runResign` keeps the hash with a new signature. F's vote below it: blocked, `OutsideDelegationWindow` (the signature check passed) | addSigner `0x0591561e…16e719` (125,026); float `0xdedd9d07…179918`; recovery `0x08918407…86b8e6` (124,677) |
| 7 B moves to DM v2, A follows | pass up to the vote: v2 `0x4E78…B89A` deployed by the `addSigner` op's initCode, v2 link published, `activeManager` = v2; `planFollow` follows, `runFollow` revokes A→B v1 and re-signs to v2. B v2's vote: blocked, `OutsideDelegationWindow` | initCode + addSigner `0x22517f37…af3428` (370,164); v2 link atoms `0xda28e135…c049e1bfd4`, triple `0xb46d7f20…b53446`; follow revoke `0xbf138a2e…832f7e` (120,865) |

First run: 12 steps pass, 1 failed on the script's own assertion (fixed), 5 blocked by the
delegation window.

### Second run (2026-12-08, user-approved deposits)

The user approved own votes by wallets 3 to 8 on "Implement a feedback" (`0xc69e…4538`, a real
quest of Jeremie's; own votes need no window, ADR 0033), and the delegated scenario on our test
quests, whose windows are open until 2026-12-10 23:59:59 UTC: B's and F's votes on Y
(`0xa825…66d3`, entry A `0xb7f1…95e9`), C's relayed vote on Z (`0x4824…38c8`, entry A
`0x04d8…f165`; one delegation votes once per quest, so C's vote through B's relay of A's
delegation needs another quest than B's), B v2's vote on E2E then Y. Before each deposit the
planners checked counter stakes; no party held the AGAINST side of any entry voted on (indexer
and `getShares`). One vote of `minDeposit` (0.001 tTRUST) each.

| Step | Outcome on 13579 | Transactions (gas) |
| --- | --- | --- |
| 3A-3F Own votes through the DM, FOR on IMPL entry `0x9fa5…c2de` | pass 6/6: `planOwnVote` = manager, simulated, cast by the key; shares on the wallet, the VA's balance down by exactly the vote, none on the VA, `signalCast` = own | A `0xbeab214e641fba186cd0d2d72194256c2e47e27ece96993cfb0bb14de365a240` (378,010); B `0x1d65f158bcaa7a5c44bd4e67fe6e22ff4f9b6f1c68f32db380f18972cfe16963` (378,046); C `0xbdea39ea431385b84270bff7cd373bfdd16810d134df456fbef6f5c1f0db60f6` (378,034); D `0xdb2ce23169138a4d9f9ffc081c893b85daf826a2826b85ae20a1592658a394b1` (378,046); E `0xb46c3a0f7863406d235a6115bd2ec475f4e2ef4b6b6de6e7b22a04233daaa348` (377,986); F `0x95b3376f0ae2697d1241f8882990d17ea503588055e3c271a2c6d3d44016790c` (378,046) |
| 4a A→B delegation (to B's DM v2, the first pair being revoked), B→C relay, both published by their signer's wallet under `delegates to` | pass: delegation passes the publisher's checks; the relay is refused `parent-missing` until its parent is on the graph, then passes | A's delegation atoms `0x0b5a0444…15f474`, triple `0xaffe288b…83d1c0c` (triple id `0x9796…6656`); B's relay atoms `0x2521957a…0090b7`, triple `0x38d7c669…259838` (triple id `0x62d7…aef2`) |
| 4b B votes A's voice on Y; C votes it through B's relay on Z; attribution | pass: shares on A's wallet, none on the delegate's; `signalCast` credits B; `matchDelegatedCasts` credits B on Y and C on Z | B `0x98f6815909fd8d4201bc63bcd369a9794e6b5b022ddcb183c36b9125a79fc7a5` (563,356, 2 links); C `0x31373ccca419e43e490435e81a08cc562bbc268edb92aae58ce8aa39297fcfbd` (725,041, 3 links) |
| 6 F votes D through E's relay below the re-signed delegation, on Y | pass: the relay still holds after the key replacement; shares on D's wallet | `0x5147ca9385cdffa6d22111bc7cfcf556b9f0061edc257dc43c1ccbc00240b1e5` (725,053) |
| 7 B v2 votes A through the followed delegation | the vote landed on E2E (`0x22a42eea5304ceb18c67328aa2a0ca6baa974480bd3f367edeb7bd3546acfa4b`, 563,344, A's shares 9,840,600,000,000,000 → 10,830,600,000,000,000) but the script asserted B held none on the entry, and B holds its own E2E position from the stress test (unchanged by the vote, read at the blocks before and after). The assertion now checks the delegate's shares are unchanged; re-run on Y: pass | `0xa150c087f29fd09e419ca5bd7111b310ad5b89c305bf7fed6ce848f5570250e3` (563,356) |

With the first run's steps 1, 2 and 5 and the second run's 3, 4a, 4b, 6 and 7, every step of the
scenario passes on 13579. The same delegated scenario replays on "Implement a feedback" when its
window opens (2026-12-12 00:00:00 UTC) with `--delegated`; on a single quest C's relayed vote is
then expected to be refused `DelegationAlreadyUsed`, which the script asserts.

## Setup savers on 13579 (2026-12-08, spec ADR 0065)

A fresh wallet set up through `planSetup` with every saver on (`floatFirst`, `deployByInitCode`,
`keyDeploysVotingAccount`, `oneTransfer`), by `apps/quest/scripts/e2e-testnet.ts --setup-fresh=12`
against the enforcer `0xEF4b…28C6`. Wallet: OWS `trust-testing-account12`
`0x23F62e497019A52808BcD932CC69b11b20d993aa` (its own seed, resolved by name), signing through
OWS only; the browser key a throwaway `createManagerKey` key, `0x775B…9E56`. Before the run its
voting account `0x8Bb1F07f872904EFFf1cf893420dE24B37FbeEFe` and DM v1
`0xe64b41fF803a8137dbeF710E4f8AE01f613ef021` had no code.

Planned and run: create key (key), send float and budget (wallet tx), deploy the voting account
(key), forward the budget (key), approve DEPOSIT (wallet tx), sign `addSigner` with initCode
(wallet signature), the key submits it, sign the manager link (wallet signature).
**Popups planned 4, opened 4** (2 wallet transactions, 2 wallet signatures), against 6 with ADR
0056's savers alone.

| Step | Sender (read back with `eth_getTransactionByHash`) | Transaction (gas) |
| --- | --- | --- |
| Float and budget in one transfer | wallet → key | `0x43fb3fdc67cb65310ac47ecf034c52ea234201f9bfa2907faacf2c3781f8cc31` (21,000), block 9664859 |
| Voting account deployed through `SimpleFactory.deploy` | key → `0x69Aa…c77c` | `0xd25d02ebf42698a4df1ed9a9da8e2345d403a962083328555c4dda9e20dcf67a` (186,725), block 9664860 |
| Budget forwarded | key → voting account | `0x90daa37ff203f08a04322797423c37627253c7253f8f8f62d4e8d021665aef3b` (25,933), block 9664862 |
| `approve(VA, DEPOSIT)` | wallet → MultiVault `0x2Ece…AB91` (the manifest's) | `0x186d2ce7cbc66247faee6a73b771106c9423fa8fe9eddd0c3640977515e3284a` (51,291), block 9664864 |
| DM deployed by initCode + `addSigner(key)`, wallet-signed op | key → EntryPoint | `0x6f43c4a03e511a8e28e2f2e712d76ed719e7c0b5acb7ddce7cd536a9be648748` (370,152), block 9664865 |
| Own vote through the manager on Y (`0xa825…66d3`, entry `0xb7f1…95e9`, `minDeposit`) | key → EntryPoint | `0xef95aa8509a9426ed3810f8e93cfa99f816b1ddcf4b5d43cde67cfcc4bab9d52` (417,570), block 9664870 |

Checks, all pass:

- The key-deployed voting account's `owner()` is the wallet `0x23F6…93aa`: the factory deploys
  the same initcode and salt whoever sends it, at the derived address.
- DM v1 deployed, the wallet and the key its signers; DEPOSIT approved; the budget on the
  voting account equals the typed budget; the key keeps a float after paying the deployment, the
  forward and `addSigner`.
- The own vote: `planOwnVote` = manager (the manager link read from the browser's copy, not yet
  published); shares on the wallet; the voting account paid exactly the vote.

The budget sat on the browser key for blocks 9664859 to 9664862 (ADR 0065's accepted tradeoff).

## Scenarios on 13579 (2026-12-08, `apps/quest/scripts/scenarios-testnet.ts`)

The 30 scenarios of `spec/plan/delegation-account-scenarios.md` (A1-E4) ran live on Intuition
testnet 13579, not a fork, through the services of `apps/quest/app/lib/delegation/`. Wallets
2-10 (OWS, HD index = account - 1) signed through OWS; browser keys are throwaway testnet keys
kept outside the repo. Quests: E2E, Y and Z (delegation windows open), IMPL (before the window),
GIVE (after it). Own votes went on IMPL. No schedule triple or quest data was created or moved.
Gas is `gasUsed` from the receipt (callTracer cross-checked); every carried call stayed inside
500k + 1M per chain (ADR 0046). Command:
`bun --env-file=apps/quest/.env scripts/scenarios-testnet.ts [--only=B3,C1] [--dry-run] [--state=<file>]`.

### The two runs step 4 required

| Run | Tx | Gas |
|---|---|---|
| Combined carrier vote (`castCarrierVote`, B3): wallet 8's own line and the voices of wallets 3, 6 and 7, four chains in one user operation, on Z | `0xea205fc4fba050f39f4395e9eb48d2a8da1bd92b28221cd1c20485e1fe6824c3` | 1,814,936 |
| Own vote through the manager (`castOwnVote`, code at or after 0e7fedbf/fb351a64): wallet 3 on IMPL (A1) | `0x2310d91bcc4cc274083fb727fe367715b07ba8de645e0b5c3aa1ab142995e030` | 378,022 |
| Own vote through the manager, wallet 3 again on IMPL (A2) | `0xf1df63fab11e30c9b09ae045dc9342c84f7cbac6ea377b5ad7aed150dd665d7c` | 377,998 |

### Results

All 30 pass. Refusals were read by simulation (`redeemThroughManager` sends nothing on a refusal)
and the decoded reason asserted.

| # | Result | Transactions (gas) | Refusals asserted |
|---|---|---|---|
| A1 | pass | Zet votes `0x4c6efbcc…fae29` (707,941); Saulo revokes the relay `0xbae96fe9…4ca1` (120,889); Saulo votes Y `0x6ea58abf…19fa2` (563,344); Max revokes `0xb2a6638c…a081` (120,853); Max own on IMPL `0x2310d91b…e030` (378,022) | `CannotUseADisabledDelegation` |
| A2 | pass | own on IMPL `0xf1df63fa…5d7c` (377,998) | delegated: `CannotUseADisabledDelegation` |
| A3 | pass | `0xb17a376f…f419` (563,344) | old hash refused |
| B1 | pass | depth 1-5: `0x1d44b375…3dad4` (563,368), `0x6f546247…b0d23` (707,965), `0x6e2f000a…20a79` (852,561), `0x952bb01b…81acb` (997,283), `0x577d0d81…765a6` (1,142,019); two depth-5 chains in one op on Y `0x1499e77b968bae3638effc393dea7ae7f95c4db89c75c01915b7ae9b193f7117` (2,034,429) | |
| B2 | pass | `0x63ffde42…588c` (580,372), `0x0d4edd5a…170e` (563,344), `0x1ea6fa96…aedf` (563,344) | each again: `DelegationAlreadyUsed` |
| B3 | pass | `0xea205fc4…24c3` (1,814,936) | |
| B4 | pass | both paths in one op `0x61b47ab7…3549` (1,029,997) | each path again: `DelegationAlreadyUsed` |
| B5 | pass | cycle redeemed `0xbc22e1c9…6db0` (680,940); `findCycle` flags it | |
| B6 | pass | E2E `0x501e748949f8d5005d63074824aff7ec68dca80de3f2afb86dc0eee769a8659a` (563,380); Z `0xa960175288ffb12b18a9523aa6183e6460c922805e5638ce6d47865ac869d74f` (563,368) | again on each: `DelegationAlreadyUsed` |
| C1 | pass | `0xcf29dc2b…51d5` (563,380) | `DelegationAlreadyUsed` |
| C2 | pass | `0xae173887…2b6f` (563,356) | relay below: `DelegationAlreadyUsed` |
| C3 | pass | at the cap `0x9a3ab894…cfa4` (563,308); relay at its lower cap `0xdd797ba3…5e29` (707,893) | `CapExceeded(cap + 1, cap)` |
| C4 | pass | in domain `0xbd289542…9a67829` (563,382) | `QuestNotInDomain(Z, Y)` (scoped, narrowed, forged widening) |
| C5 | pass | inside on Y `0x6fe561c0…6e4d` (563,344); own on IMPL `0x3ed035cc…d768` (360,898); own on GIVE `0xe6be97b3…75d6aa` (375,621) | `OutsideDelegationWindow` on IMPL (before) and GIVE (after) |
| C6 | pass | before expiry `0x6ca46605…acaa6` (585,977) | after: `TimestampEnforcer:expired-delegation`, relay below too |
| C7 | pass | withdraw `0xaea4f29c…45b3` (94,122); wallet fallback `0x8634b309…b241` (205,122); empty `0x91bfeff3…8181` (77,034); restore `0x3f2989dc…6c7a` (25,933) | more than the budget: `budget-low`, nothing sent |
| C8 | pass | `0x620af67c…f9f3` (563,380) | `MultiVault_HasCounterStake` (simulated, nothing landed) |
| C9 | pass | none | `DelegateCannotRedeem` (delegated and own) |
| D1 | pass | revoke `0x85ee37dc…bd00` (120,865); above it votes `0x9ff3f94a…12f7` (707,965) | below it: `CannotUseADisabledDelegation` |
| D2 | pass | wallet 9 link published (triple `0xf163110c…dd7b`); disable `0x9879ccd0…7e56` (116,833); wallet votes `0x4209afe9…ad4b` (205,134) | chains through it and its DM's own vote: `CannotUseADisabledDelegation` |
| D3 | pass | none | `DelegateLinkDisabled` |
| D4 | pass | zero-link vote `0x774dc00a…d3b8` (560,076); follow revokes `0xc5d64bc6…5b50` (120,481); linked vote `0x0d436f66…ddc5` (563,380) | |
| D5 | pass | recovery `0xd6759a94…934e` (121,769); relay below votes `0x352a41a8…51d7` (707,917) | |
| D6 | pass | recovery `0x381e476e…c1fc2` (121,805); Saulo re-signed votes `0x08f1a9e6…6b05` (563,416) | Pirate: `InvalidERC1271Signature` |
| D7 | pass | takeover `0x4e98ff53…b26b` (84,755); disable v2 link `0xc1efe5eb…0563` (116,857); deploy v3 `0xbd470ff7…61f6` (251,517); addSigner `0xfac9b8d2…bc` (139,590); follow `0x710ce90f…7ce5` (120,853); v3 vote `0x38d925ef…c4c4` (563,392) | thief on wallet 2's own: `CannotUseADisabledDelegation`; on wallet 8's voice: `DelegateLinkDisabled` |
| D8 | pass | second link published (triple `0xbf313208…c5506`); disabled `0xa318d23b…a44d` (117,229) | `activeManager` ambiguous, setup blocked, follow acts on nothing |
| E1 | pass | none | `InvalidERC1271Signature`, `ManagerLinkNotFromVotingAccount`; non-canonical terms revert without a reason |
| E2 | pass | delegate votes `0xbdf1e205…8d46` (563,344); owner withdraws `0xea3de30c…3957` (179,174) | the voting account cannot redeem |
| E3 | pass | four publications (atoms + triple each), triples `0xa5fafd6c…`, `0x7e8aed6d…`, `0xab5038ad…`, `0x9340fba7…` | reader: misnamed refused, orphan relay `parent-missing`, void row `bad-signature` |
| E4 | pass | `0xaf05a4e8…7e22` (756,685) | attribution across v1/v2/v3, an unknown DM, own and delegated in one tx |

Full hashes are in the run's report, `scenarios-testnet` state file `*.report.json`.

### Notes

- C5: the exact first and last second of the window cannot be hit on a live chain, so the
  exact-second boundaries are not proven on 13579; before, inside and after the window are.
- B6 failed on the first pass with HTTP 429 "Bandwidth limit exceeded" from the RPC on
  `eth_sendRawTransaction`, before anything was sent. Environmental, not a finding; the rerun
  passed (hashes above).
- No finding: every refusal carried the reason the spec names.

### Final state (step Z, read only)

| Wallet | Active manager | Notes |
|---|---|---|
| 2 | linked v3 | v1 and v2 taken over (wallet and key no longer signers), v2 link disabled (D7) |
| 3 | linked v1 | budget restored after C7 |
| 4 | linked v2 | v1 and v2 both signed by wallet and key |
| 5, 8 | linked v1 | |
| 6, 7 | linked v1 | new keys after D5/D6; the old ones removed |
| 9 | default v1 | its last link disabled (D2) |
| 10 | linked v1 | its second link (v2) disabled (D8) |

Counter stakes were checked before every vote; C8's opposite-side vote was refused in simulation, so nothing landed.

## Remaining checks on 13579 (2026-12-08, PR #35, `apps/quest/scripts/scenarios-testnet.ts` R1-R5)

What the earlier runs had not proven live, run on Intuition testnet 13579 (not a fork) from
branch `feat/dm-live` (code of `feat/delegation-manager` `7a7548d6`), against the enforcer
`0xEF4b…28C6` and the manifest's MultiVault `0x2Ece…AB91`. Wallets 3-8 (OWS, HD index =
account - 1) and wallet 13 (`trust-testing-account13`, its own seed, resolved by name) signed
through OWS only; browser keys are throwaway testnet keys kept outside the repo. No schedule
triple or quest definition was created or moved (the votes deposited on quest entries). The R steps ask the app's publisher routes first, as
the hooks do, against the app built from `7a7548d6` and served locally on 13579 without
`QUEST_PUBLISHER_WALLET`. Command:
`bun --env-file=apps/quest/.env scripts/scenarios-testnet.ts --state=<file> --only=R1,…,R5 --app=http://localhost:<port>`.

| # | Check | Transactions (gas) | Result |
|---|---|---|---|
| R1 | PR #21 finding 2 (ADR 0069): wallet 3 withdraws its MultiVault approval of its voting account; Saulo (wallet 4) carries fresh delegations of wallets 3, 5 and 6 on Z | `approve(VA, NONE)` `0x29bbe3e7014c23df9a9d4becc0473287d59259f3769f8b79eb5a97d02919c260` (29,333); vote `0x9aa01d222095f4c9f8f54a375a6e0f8e3db83fb8d1720fb15eeead070180015d` (935,022; call 813,302 of 2,500,000); `approve(VA, DEPOSIT)` again `0x9f8488848e232da047c08b1651506ecb6de657d1f4c0e3602cdc9d2eeab2b853` (51,291) | pass: the approval read `none` from the `ApprovalTypeUpdated` logs; wallet 3's voice alone simulated `MultiVault_SenderNotApproved`, nothing sent; `planDelegateVote` left wallet 3 out as `not-approved` and cast wallets 5 and 6 in one operation; wallet 3's shares and budget unchanged; the resolution credits Saulo with wallets 5 and 6 only; after the re-approval the approval reads `deposit` and wallet 3's voice simulates ok |
| R2 | ADR 0073: a fresh setup (wallet 13 `0xdeb3…E135`, VA `0x393b…8953`, DM v1 `0x9506…4142`) with the manager link signed at `capPerQuest = maxUint256`, then an own vote through it on IMPL | float and budget `0xd5e5323b065f3e673624af0ebce4bd9d9cf70883ef09e03203f6063d736c12c5` (21,000); VA deployed by the key `0x27edd4f590ad6830de36a9207792aaaca800c959744cac7df910d6b9dd317ff4` (186,725); budget forwarded `0x8d96e35a184f96d482bf51f91b07606b46237696910791778e1762080024df43` (25,933); approve DEPOSIT `0x6d191bae582b4c780a84efef67ebcfeba79374ccc4a69b8b32dce1a2f7f30491` (51,291); DM by initCode + `addSigner` `0xecdf55c1428759df4ebb8d93434aca864f1be9dae15c15ce8b81205993748c2b` (370,152); link published, atoms `0xbf467a5d334441f0460c6b9434f9251e1ae01e7ac6764c913433c55c65cd73e0` (574,131), triple `0x06be217a7897877102c6115308342e2801d4698697510dc5746095c4fd692ea9` (526,942), `(wallet, has voting account, VA)` `0x6a6513825e3bd6730ae67a5775df0232b57323d89cb9fbfa043005b2c88da36a` (328,216) and `0x100bca171b9e7dff0a556c3ac24a1253ea7080da18e602b421cc820cdb2809a6` (526,942); own vote `0x98260a31bbded296df8dde1ee8607d8e7226b81777509f1ec3b1242373396847` (378,370) | pass: the link's terms decode to `capPerQuest = 2^256 - 1`; `activeManager` reads wallet 13 linked through it; the enforcer accepted the own vote (shares on the wallet, paid by the VA, `signalCast` own) |
| R3 | Step 5 save resume (PR #21 finding 5, `save-resume.ts`): wallet 13 saves wallet 5 at 100 % of a total of 6 votes, then edits to wallets 8 and 7 at 50 % each; the save stops after the revocation and the first signature, then resumes | first save: atoms `0x8c8eff02e12ec8b0bd3e05ce8b91af48a787045660b490a8aa488308250e9000` (351,097), triple `0xf49dc534dffa278d6b2f0004a8f1f65709c4c0f0f7ce6316f92efb448a66bbf5` (526,942); revoke wallet 5's `0xc3cfa1a21d860ee7bc4ff8857e57a6c00e91f5d43869e0b73eeb5e14b7bc61d2` (120,865); wallet 8's published `0x0aec350d561bb89e49708108eca8071fab47c24285b0dffc8facb4cb2bb24083` (351,097), `0x9cb481dd81a325fecfb4cdd5a296bbc78546d022318b61c4d6ef29727d64eafd` (526,942); stop; resume, wallet 7's published `0xc08ce1527b537cf4ce1c4ce08aa8b7c553bd7e15ba5f952152d07ccdca958c00` (351,097), `0xbb241423528237d626e285daa0eb0a16254e94aee08751bb63364f190e824a93` (526,942) | pass: the edit planned 1 revocation and 2 signatures; after the stop, read again from the indexer, `adoptSigned` gave wallet 8's row the delegation the save signed (`0xf911…c3ee`) and wallet 7's none; `planSave` on the adopted rows left exactly one signature (wallet 7), no revocation, no relay; the resume signed only that one; final read: wallets 8 and 7 at 3 votes each, wallet 5's `0x60c2…dac5` disabled |
| R4 | A delegated vote under the uncapped link: wallet 8 votes wallet 13's voice on Y | `0xd4c5cfe6fa4b82770c7522baefd59fdda5fb94ccbbde641205d01b5cadc62462` (580,804; call 484,111 of 1,500,000) | pass: shares on wallet 13, its VA paid the vote, the carrier's positions unchanged; the resolution credits wallet 8 |
| R5 | Recovery from the tick list (ADR 0057) fed by `listSignedByThroughManager`: wallet 13 loses its key, ticks only wallet 8's delegation | new key floated `0x83922b1c036330ed508cedf7bd64909925eed56dfaf16cee42e62a965cad2bab` (21,000); key replaced, wallet-signed `0x55384d87c033fa6a5f6d1fbe8196e58f9d2f19ba105ed338cda98bdf15ca7c42` (111,749); re-signed delegation republished, atoms `0xe9c25272e922a86023022364429b9de183b0183d0549dbffffccf034d3091bc8` (351,097), triple `0x8d2235480d08f69c1a212ff2a09329d4d5915e7cfb2d7947e3a6dbdcc2e1d562` (526,942); wallet 8 votes on Z through it `0xcd4a8ff85f622ccb5654351ea67b58b6349a7a0196d633824c93fa563f434e9a` (580,792) | pass: the list (filtered by the DM, as `resignCandidates` does) holds the three delegations wallet 13 signed; `planResign` over all of them skips wallet 5's as `disabled`; the ticked one re-signed, same hash, new signature; the reader serves it usable to wallet 8 and it votes; the unticked one to wallet 7 fails `verifyManagerChain` with `bad-signature`, the reader finds it unusable and its redemption simulates `InvalidERC1271Signature`, nothing sent |

### The publisher fallback (`askPublisher`, payload v2)

The 13579 manifest names a publisher (`0x0bCA…A234`) but the local server ran without
`QUEST_PUBLISHER_WALLET`, the configuration of today's deployments. Each of the five
publications (the manager link in R2, three delegations in R3, the re-signed one in R5) first
asked `/resources/publish-delegation` with the version-2 payload and the wallet cookie, as the
hooks do: the route answered 503 ("The Quest publisher is not configured on this server."),
`askPublisher` returned `unavailable`, and the wallet published (atoms, then triple, hashes
above). The revocation in R3 asked `/resources/unpublish-delegations`, which answered 503
(`askUnpublish` is fire-and-forget: the 503 is read from the server log). The server log holds
one more 503 on `/resources/publish-delegation`, before the runs: a manual `curl` probe of the
route with the wallet cookie and an empty payload. The
publisher's own publishing path (a configured OWS publisher wallet) was not run: wallet 11 is
reserved for it and does not exist.

### The app on 13579

`bun run build` passed on a `git archive` export of `7a7548d6` with the workspace's
`node_modules` copied in (`VITE_DEPLOY_ENV=development`, the testnet network). Served with
`remix-serve` locally, `curl` returned 200 (after the redirects of `/` → `/app` and
`/app/quest/<id>` → `…/overview`) on `/app`, the quest Y pages (overview, vote, details,
activity), `/app/profile`, `/app/delegations`, `/app/schedule` (with and without `?quest=`),
`/app/members`, `/app/activity`, `/app/proposals` and `/app/vote-list`, without and with the
wallet cookie of wallets 3 and 13. The server log shows no error for these routes (a probe of
`/app/docs`, a route not in this commit, returned 404 and logged the router's no-match error). `curl` reads
the server render only: the hooks that run in the browser after hydration were not exercised by
this check. The server was stopped after the run.

### Not proven on 13579

- The Quest publisher publishing with its own wallet (no publisher wallet exists yet).
- The routes' client-side rendering and hooks in a browser (server render only, above).
