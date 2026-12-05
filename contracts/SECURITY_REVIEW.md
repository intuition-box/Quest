# QuestScope security review

**Scope:** `src/QuestScope.sol`, `src/interfaces/IMultiVault.sol`, `script/DeployQuestScope.s.sol`
**Date:** 2026-12-05, branch `feat/quest-scope-mvp` (from `feat/mvp-design` `b33e75b5`)
**Spec:** `spec-liquid-voting.md` ch. 5.3-5.5; ADRs 0041-0044, 0046, 0048, 0049, 0060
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
| `isTermCreated(t)` | the collection triple |

The only write (the cast flag) comes after every read, and nothing is called after it. A
`STATICCALL` cannot write state, so a hostile vault could not re-enter with effect. The
execution itself (vault deposit or redemption, from the voting account) runs after `beforeHook`
returns; a redemption pays the owner's wallet, which could re-enter `redeemDelegations`, but the
flag is already written and only ever goes from false to true, so a nested execution sees the
same or stricter state. `setSchedule` makes no external call. No `nonReentrant`: clean pass.

### Access control

| Function | Who | Enforcement |
| --- | --- | --- |
| `beforeHook` | anyone | writes only under `msg.sender`: a caller other than the canonical `DelegationManager` writes flags in its own namespace, which nobody reads |
| `setSchedule` | the admin | `onlyOwner` (OpenZeppelin `Ownable2Step`), custom error `OwnableUnauthorizedAccount` |
| `transferOwnership` / `acceptOwnership` | admin, then the pending admin | two steps; a typo in the new address cannot lose the role |
| `renounceOwnership` | the admin | inherited unchanged: renouncing freezes the schedules already written and makes every new quest undelegable; existing votes and flags are unaffected (open question in the task report) |

The schedule is not namespaced by manager: it is written by the admin alone. Owner versus
delegate is `_redeemer == terms.wallet`, where `_redeemer` is the DelegationManager's
`msg.sender` (the account that redeemed) and `wallet` is signed by the delegator.

### Who can set a voice's flag (griefing)

The flag is set by any deposit through a chain whose root carries `QuestScope` with the voice's
`wallet`. Such a root is signed by that wallet's voting account: either the self-delegation (only
the wallet redeems it, or a sub-delegate the wallet signed) or a voice delegation to a delegate
the owner chose. Nobody else can produce a chain whose root names the voice. A delegate who
casts sets the flag, which is the intended rule (ADR 0042); the owner is never refused by it and
can withdraw what the delegate cast (fork test `test_Fork_G4_OwnerWithdrawsWhatADelegateCast`).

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
  start (`ScheduleLocked`). A zero `questId` or a quest outside the collection can be scheduled;
  a delegated cast on it still fails the collection check.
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
fact can name a past start (open question in the task report).

### DoS via unbounded loops

One loop, over the term ids, bounded by `MAX_TERMS_PER_CALL = 32`. No view returns a dynamic
array.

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
| `beforeHook` | 27,354 | 35,216 | 150,923 (32-term batch) |
| `setSchedule` | 24,659 | 48,884 | 49,016 |

Fork of 13579 (block 9,537,405, vault `0x2Ece…AB91`): deployment 1,253,316 gas (6,113 bytes);
`setSchedule` 48,920; `castFlag` 2,856; `schedule` 2,625. Whole redemptions, test gas including
assertions: owner vote through the self-delegation 442,321; delegate cast through a voice
delegation 508,118; relay cast A to B to C 642,811; three voices in one transaction 1,274,368.

## Tests

| Suite | Count | What |
| --- | --- | --- |
| `test/QuestScope.t.sol` | 68 (58 unit, 10 fuzz at 512 runs) | every revert path with its encoded error; window edges; schedule lock; flag keys; admin transfer |
| `test/QuestScope.invariant.t.sol` | 5 invariants (128 runs x 32 calls) + 1 reachability test | flag never clears; a delegate never redeems; no delegated cast over a flag or outside the window; no schedule rewrite after start |
| `test/fork/QuestScope.fork.t.sol` | 24 | the real DelegationManager, HybridDeleGator voting accounts, AllowedTargets, AllowedMethods, ValueLte on 13579: G1-G6 end to end |

Coverage (`forge coverage --report lcov`, all suites): `src/QuestScope.sol` 100% lines (72/72),
statements (101/101), branches (23/23), functions (11/11).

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
4. **Curve id.** The caveat does not constrain the curve id of a deposit; the receiver is still
   the owner and the term an entry of the quest.
