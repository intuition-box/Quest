# QuestVoteEnforcer security review

**Scope:** `src/QuestVoteEnforcer.sol`, `src/interfaces/IMultiVault.sol`,
`script/DeployQuestVoteEnforcer.s.sol`
**Date:** 2026-12-06, branch `feat/quest-vote-enforcer` (from `feat/voting-account` `8f67e2f0`)
**Spec:** `spec/plan/quest-delegation.md`; spec ADRs 0002-0005 and 0008-0014
**Toolchain:** solc 0.8.23 (Shanghai bytecode), optimizer 200 runs, `via_ir = false`; Delegation
Framework v1.3.0 (`bfbdf979`, OpenZeppelin 5.0.2 inside it), forge-std 1.11.0

`QuestVoteEnforcer` is the caveat every Quest delegation carries: the self-delegation, voice
delegations and relays (spec ADR 0012). Its state-changing entry points are `beforeHook`, called
by a `DelegationManager` before each execution, and `setAdmin`, called by the owner. It holds no
funds and transfers no value. It replaces the `QuestScope` MVP of closed PR #16 (schedule
registry, per-wallet cast flag); none of that logic remains.

## Threat model checklist

### Reentrancy

External calls, all on `MULTI_VAULT` (immutable), all `view` or `pure` in the interface and
therefore compiled to `STATICCALL`:

| Call | Where |
| --- | --- |
| `calculateTripleId(s, p, o)` | each entry; the collection triple; the domain triple; each schedule triple |
| `getCounterIdFromTripleId(t)` | each entry whose term id is not the positive triple |
| `isTermCreated(t)` | collection and domain triples; each schedule atom and triple |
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
  collection triple (`QuestNotInCollection`), the domain triple (`QuestNotInDomain`), the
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
  pins them on 1155.

### Front-running / MEV

- Several sub-delegates of one delegation race on a quest: the first in block order uses it, the
  others revert `DelegationAlreadyUsed` (spec ADR 0004, accepted).
- Anyone can create `(quest, starts_on | ends_on, <time>)` triples at any time. They count only
  when a listed admin holds shares on them, read live; creating a competing triple does nothing.
- If a listed admin holds shares on two `starts_on` (or `ends_on`) triples of one quest, the
  redeemer may witness either: the window is the most permissive pair. A rescheduling admin must
  redeem its shares on the outdated triple. To state in the scheduling step (step 3).
- `block.timestamp` can drift by seconds; the windows are minutes (testnet) to days (mainnet).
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
  on the old curve stop counting (spec ADR 0011).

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
Deployment: 2,019,684 gas, 10,652 bytes.

## Tests

| Suite | Tests | How it runs |
| --- | --- | --- |
| `test/QuestVoteEnforcer.t.sol` | 87 (8 fuzz, 512 runs each) | `forge test` |
| `test/QuestVoteEnforcer.invariant.t.sol` | 6 invariants (128 runs x 32 calls) + 1 unit | `forge test` |
| `test/fork/QuestVoteEnforcer.fork.t.sol` | 31 | `INTUITION_TESTNET_RPC=<anvil>`, one file at a time; skipped otherwise |
| `test/fork/DeployQuestVoteEnforcer.fork.t.sol` | 10 | same |

Every revert path of the contract has a dedicated `vm.expectRevert` test. `forge coverage`
(unit and invariant suites): `src/QuestVoteEnforcer.sol` 100% lines (115/115), statements
(163/163), branches (34/34), functions (17/17). `forge test` compiles with zero warnings.

## Findings and notes

- **Info: scheduling must stake.** A schedule triple created with exactly the triple cost
  leaves its creator with no shares, so it does not count (pinned by
  `test_Fork_RevertWhen_AdminCreatedTheScheduleWithoutStaking`). The app's `ensureTriples`
  sends the bare cost today; step 3 must deposit FOR on each schedule triple.
- **Info: duplicate schedule triples.** See front-running: the redeemer picks among the
  admin-held schedule triples of a quest.
- **Info: mainnet receiver approval.** The receiver-approval revert of the vault, which stops a
  stranger's account depositing in someone's name, is checked on 13579 only; check on 1155
  before deploying there.
- **Tooling: `forge build` panics** in this worktree (soldeer `hash_folder` cannot walk the
  symlinked `dependencies/`); `forge test` and `forge coverage` compile and run normally. Not a
  code issue; a normal checkout with a real `dependencies/` folder does not hit it.
