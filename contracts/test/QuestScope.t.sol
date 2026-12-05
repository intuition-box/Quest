// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {Test, Vm} from "forge-std/Test.sol";
import {
    ModeLib,
    ModeCode,
    ModePayload,
    CALLTYPE_SINGLE,
    CALLTYPE_BATCH,
    EXECTYPE_DEFAULT,
    EXECTYPE_TRY,
    MODE_DEFAULT
} from "@erc7579/lib/ModeLib.sol";

import {QuestScope} from "../src/QuestScope.sol";
import {IMultiVault} from "../src/interfaces/IMultiVault.sol";
import {MockMultiVault} from "./mocks/MockMultiVault.sol";

/// @notice Unit suite for QuestScope against MockMultiVault. The test drives the hook as the
///         DelegationManager does (`msg.sender` = the manager); chain-level behaviour (revocation,
///         relays, the other caveats) is in the fork suite. Spec references: ch. 5.4, 5.5, G4, G6.
contract QuestScopeTest is Test {
    MockMultiVault internal vault;
    QuestScope internal scope;

    address internal manager = makeAddr("delegationManager");
    address internal otherManager = makeAddr("otherDelegationManager");
    address internal wallet = makeAddr("ownerWallet");
    address internal votingAccount = makeAddr("ownerVotingAccount");
    address internal delegate = makeAddr("delegateWallet");
    address internal otherDelegate = makeAddr("otherDelegateWallet");
    address internal verifier = makeAddr("verifier");

    uint256 internal constant CURVE_ID = 1;
    uint256 internal constant STAKE = 1e16;
    /// The net budget a voice delegation carries (ADR 0026).
    uint256 internal constant BUDGET = 1 ether;

    bytes32 internal bestOf = keccak256("best of");
    bytes32 internal collection = keccak256("Intuition.box Quest");
    bytes32 internal phasePredicate = keccak256("phase predicate fixture");
    bytes32 internal phase1 = keccak256("phase 1 fixture");
    bytes32 internal phase2 = keccak256("phase 2 fixture");
    bytes32 internal phase3 = keccak256("phase 3 fixture");
    bytes32 internal quest = keccak256("quest fixture");
    bytes32 internal otherQuest = keccak256("other quest fixture");
    bytes32 internal entryA = keccak256("entry A fixture");
    bytes32 internal entryB = keccak256("entry B fixture");
    bytes32 internal unvalidatedEntry = keccak256("unvalidated entry fixture");

    bytes32 internal tripleA;
    bytes32 internal tripleB;
    bytes32 internal counterA;

    ModeCode internal singleMode;

    function setUp() public {
        vault = new MockMultiVault();
        scope = new QuestScope(IMultiVault(address(vault)), bestOf, phasePredicate, phase1, phase2, phase3);

        // The verifier activates `quest` (and `otherQuest`) and validates entries A and B (spec ch. 5.6).
        vault.setShares(verifier, vault.calculateTripleId(quest, bestOf, collection), CURVE_ID, STAKE);
        vault.setShares(verifier, vault.calculateTripleId(otherQuest, bestOf, collection), CURVE_ID, STAKE);
        tripleA = vault.calculateTripleId(entryA, bestOf, quest);
        tripleB = vault.calculateTripleId(entryB, bestOf, quest);
        counterA = vault.getCounterIdFromTripleId(tripleA);
        vault.setShares(verifier, tripleA, CURVE_ID, STAKE);
        vault.setShares(verifier, tripleB, CURVE_ID, STAKE);
        vault.setShares(verifier, vault.calculateTripleId(entryA, bestOf, otherQuest), CURVE_ID, STAKE);

        _setPhase(quest, 1);
        _setPhase(otherQuest, 2);
        singleMode = ModeLib.encodeSimpleSingle();

        // The voting account pays deposits; the vault pays redemptions of seeded shares.
        vm.deal(votingAccount, 1000 ether);
        vm.deal(address(vault), 1000 ether);
    }

    ////////////////////////////// Helpers //////////////////////////////

    function _phaseAtom(uint8 phase) internal view returns (bytes32) {
        return phase == 1 ? phase1 : phase == 2 ? phase2 : phase3;
    }

    function _setPhaseShares(bytes32 questId, uint8 phase, uint256 amount) internal {
        vault.setShares(verifier, vault.calculateTripleId(questId, phasePredicate, _phaseAtom(phase)), CURVE_ID, amount);
    }

    /// The verifier moves its position to `phase` (0 = no phase position at all).
    function _setPhase(bytes32 questId, uint8 phase) internal {
        for (uint8 p = 1; p <= 3; ++p) {
            _setPhaseShares(questId, p, p == phase ? STAKE : 0);
        }
    }

    /// Terms with no budget: a self-delegation or a leaf (ADR 0026).
    function _terms() internal view returns (bytes memory) {
        return _termsB(0);
    }

    function _termsB(uint256 budget) internal view returns (bytes memory) {
        return abi.encode(wallet, collection, verifier, budget);
    }

    function _args(bytes32 questId, bytes32 entry) internal pure returns (bytes memory) {
        bytes32[] memory entries = new bytes32[](1);
        entries[0] = entry;
        return abi.encode(questId, entries);
    }

    function _args2(bytes32 questId, bytes32 e0, bytes32 e1) internal pure returns (bytes memory) {
        bytes32[] memory entries = new bytes32[](2);
        entries[0] = e0;
        entries[1] = e1;
        return abi.encode(questId, entries);
    }

    function _exec(bytes memory callData) internal view returns (bytes memory) {
        return _execV(0, callData);
    }

    function _execV(uint256 value, bytes memory callData) internal view returns (bytes memory) {
        return abi.encodePacked(address(vault), value, callData);
    }

    /// A deposit of `value` on `termId`, to the owner's credit.
    function _depositV(bytes32 termId, uint256 value) internal view returns (bytes memory) {
        return _execV(value, abi.encodeCall(IMultiVault.deposit, (wallet, termId, CURVE_ID, 0)));
    }

    /// A redemption of `shares` on `termId`, paid to the owner's wallet.
    function _redeemS(bytes32 termId, uint256 shares) internal view returns (bytes memory) {
        return _exec(abi.encodeCall(IMultiVault.redeem, (wallet, termId, CURVE_ID, shares, 0)));
    }

    function _deposit(address receiver, bytes32 termId) internal view returns (bytes memory) {
        return _exec(abi.encodeCall(IMultiVault.deposit, (receiver, termId, CURVE_ID, 0)));
    }

    function _redeem(address receiver, bytes32 termId) internal view returns (bytes memory) {
        return _exec(abi.encodeCall(IMultiVault.redeem, (receiver, termId, CURVE_ID, 1, 0)));
    }

    function _uints(uint256 n) internal pure returns (uint256[] memory a) {
        a = new uint256[](n);
    }

    function _curves(uint256 n) internal pure returns (uint256[] memory a) {
        a = new uint256[](n);
        for (uint256 i; i < n; ++i) {
            a[i] = CURVE_ID;
        }
    }

    function _amounts(uint256 a0, uint256 a1) internal pure returns (uint256[] memory a) {
        a = new uint256[](2);
        a[0] = a0;
        a[1] = a1;
    }

    function _depositBatch(address receiver, bytes32[] memory termIds) internal view returns (bytes memory) {
        uint256 n = termIds.length;
        return _exec(abi.encodeCall(IMultiVault.depositBatch, (receiver, termIds, _curves(n), _uints(n), _uints(n))));
    }

    function _redeemBatch(address receiver, bytes32[] memory termIds) internal view returns (bytes memory) {
        uint256 n = termIds.length;
        return _exec(abi.encodeCall(IMultiVault.redeemBatch, (receiver, termIds, _curves(n), _uints(n), _uints(n))));
    }

    /// A batch deposit of `assets` on a pair of terms, to the owner's credit.
    function _depositBatchV(bytes32[] memory termIds, uint256[] memory assets) internal view returns (bytes memory) {
        return _execV(
            assets[0] + assets[1],
            abi.encodeCall(IMultiVault.depositBatch, (wallet, termIds, _curves(2), assets, _uints(2)))
        );
    }

    /// A batch redemption of `shares` on a pair of terms, paid to the owner's wallet.
    function _redeemBatchS(bytes32[] memory termIds, uint256[] memory shares) internal view returns (bytes memory) {
        return _exec(abi.encodeCall(IMultiVault.redeemBatch, (wallet, termIds, _curves(2), shares, _uints(2))));
    }

    function _pair(bytes32 a, bytes32 b) internal pure returns (bytes32[] memory p) {
        p = new bytes32[](2);
        p[0] = a;
        p[1] = b;
    }

    /// Calls the hook as `manager`, the way the DelegationManager does.
    function _hook(bytes memory args, bytes memory execution, address redeemer) internal {
        _hookAs(manager, _terms(), args, singleMode, execution, redeemer);
    }

    function _hookAs(
        address caller,
        bytes memory terms,
        bytes memory args,
        ModeCode mode,
        bytes memory execution,
        address redeemer
    ) internal {
        vm.prank(caller);
        scope.beforeHook(terms, args, mode, execution, bytes32(0), votingAccount, redeemer);
    }

    /// The owner's own chain: its self-delegation, no budget.
    function _ownerChain() internal view returns (bytes[] memory chain) {
        chain = new bytes[](1);
        chain[0] = _terms();
    }

    /// A delegate's chain for the owner's voice, leaf to root: the delegate's own leaf (no budget)
    /// and the owner's voice delegation (the budget).
    function _delegateChain() internal view returns (bytes[] memory chain) {
        chain = new bytes[](2);
        chain[0] = _terms();
        chain[1] = _termsB(BUDGET);
    }

    /// [C leaf for A, B -> C relay, A -> B]: three links, two budgets.
    function _relayChain(uint256 relayBudget) internal view returns (bytes[] memory chain) {
        chain = new bytes[](3);
        chain[0] = _terms();
        chain[1] = _termsB(relayBudget);
        chain[2] = _termsB(BUDGET);
    }

    /// Runs one execution the way the DelegationManager does: every link's beforeHook leaf to
    /// root, the call on the root voting account, every link's afterHook root to leaf.
    function _vote(bytes[] memory chain, bytes memory args, bytes memory execution, address redeemer) internal {
        _before(chain, args, execution, redeemer);
        _execute(execution);
        _after(chain, args, execution, redeemer);
    }

    function _before(bytes[] memory chain, bytes memory args, bytes memory execution, address redeemer) internal {
        for (uint256 i; i < chain.length; ++i) {
            vm.prank(manager);
            scope.beforeHook(chain[i], args, singleMode, execution, bytes32(i), votingAccount, redeemer);
        }
    }

    function _after(bytes[] memory chain, bytes memory args, bytes memory execution, address redeemer) internal {
        for (uint256 i = chain.length; i > 0; --i) {
            vm.prank(manager);
            scope.afterHook(chain[i - 1], args, singleMode, execution, bytes32(i - 1), votingAccount, redeemer);
        }
    }

    function _assertNoCounterEvent(Vm.Log[] memory logs) internal pure {
        for (uint256 i; i < logs.length; ++i) {
            assertTrue(logs[i].topics[0] != QuestScope.DelegatedSharesSet.selector, "unexpected DelegatedSharesSet");
            assertTrue(logs[i].topics[0] != QuestScope.DelegatedNetSet.selector, "unexpected DelegatedNetSet");
        }
    }

    /// External entry so `vm.expectRevert` can wrap a whole execution, whichever hook reverts.
    function voteExternal(bytes[] memory chain, bytes memory args, bytes memory execution, address redeemer) external {
        _vote(chain, args, execution, redeemer);
    }

    function _delegateVote(bytes memory args, bytes memory execution) internal {
        _vote(_delegateChain(), args, execution, delegate);
    }

    function _ownerVote(bytes memory args, bytes memory execution) internal {
        _vote(_ownerChain(), args, execution, wallet);
    }

    /// The root voting account's call: packed (target, value, callData).
    function _execute(bytes memory execution) internal {
        uint256 value;
        assembly {
            value := mload(add(execution, 52))
        }
        bytes memory callData = new bytes(execution.length - 52);
        for (uint256 i; i < callData.length; ++i) {
            callData[i] = execution[i + 52];
        }
        vm.prank(votingAccount);
        (bool ok, bytes memory ret) = address(vault).call{value: value}(callData);
        if (!ok) {
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }
    }

    function _count(bytes32 termId) internal view returns (uint256) {
        return scope.delegatedShares(manager, quest, wallet, termId, CURVE_ID);
    }

    function _net() internal view returns (uint256) {
        return scope.delegatedNet(manager, quest, wallet);
    }

    function _beyond(bytes32 termId, uint256 shares, uint256 count) internal pure returns (bytes memory) {
        return
            abi.encodeWithSelector(
                QuestScope.RedemptionExceedsDelegatedShares.selector, termId, CURVE_ID, shares, count
            );
    }

    function _assertNoLockEvent(Vm.Log[] memory logs) internal pure {
        for (uint256 i; i < logs.length; ++i) {
            assertTrue(logs[i].topics[0] != QuestScope.VoiceLocked.selector, "unexpected VoiceLocked");
        }
    }

    ////////////////////////////// Constructor //////////////////////////////

    function test_Constructor_StoresDeploymentParameters() public view {
        assertEq(address(scope.MULTI_VAULT()), address(vault));
        assertEq(scope.BEST_OF_ID(), bestOf);
        assertEq(scope.PHASE_PREDICATE_ID(), phasePredicate);
        assertEq(scope.DIRECT_VOTES_PHASE_ID(), phase1);
        assertEq(scope.DELEGATES_PHASE_ID(), phase2);
        assertEq(scope.DELIBERATION_PHASE_ID(), phase3);
        assertEq(scope.TERMS_LENGTH(), 128);
        assertEq(scope.MAX_TERMS_PER_CALL(), 32);
    }

    function test_RevertWhen_ConstructorVaultIsZero() public {
        vm.expectRevert(QuestScope.ZeroAddress.selector);
        new QuestScope(IMultiVault(address(0)), bestOf, phasePredicate, phase1, phase2, phase3);
    }

    function test_RevertWhen_ConstructorTermIdIsZero() public {
        IMultiVault v = IMultiVault(address(vault));
        vm.expectRevert(QuestScope.ZeroTermId.selector);
        new QuestScope(v, bytes32(0), phasePredicate, phase1, phase2, phase3);
        vm.expectRevert(QuestScope.ZeroTermId.selector);
        new QuestScope(v, bestOf, bytes32(0), phase1, phase2, phase3);
        vm.expectRevert(QuestScope.ZeroTermId.selector);
        new QuestScope(v, bestOf, phasePredicate, bytes32(0), phase2, phase3);
        vm.expectRevert(QuestScope.ZeroTermId.selector);
        new QuestScope(v, bestOf, phasePredicate, phase1, bytes32(0), phase3);
        vm.expectRevert(QuestScope.ZeroTermId.selector);
        new QuestScope(v, bestOf, phasePredicate, phase1, phase2, bytes32(0));
    }

    function test_RevertWhen_ConstructorPhaseAtomsRepeat() public {
        IMultiVault v = IMultiVault(address(vault));
        vm.expectRevert(QuestScope.DuplicatePhaseAtom.selector);
        new QuestScope(v, bestOf, phasePredicate, phase1, phase1, phase3);
        vm.expectRevert(QuestScope.DuplicatePhaseAtom.selector);
        new QuestScope(v, bestOf, phasePredicate, phase1, phase2, phase2);
        vm.expectRevert(QuestScope.DuplicatePhaseAtom.selector);
        new QuestScope(v, bestOf, phasePredicate, phase3, phase2, phase3);
    }

    /// A phase atom or the phase predicate equal to `best of` would make phase triples look like
    /// the activation triple: every deployment id must be distinct.
    function test_RevertWhen_ConstructorIdsOverlap() public {
        IMultiVault v = IMultiVault(address(vault));
        vm.expectRevert(QuestScope.DuplicateTermId.selector);
        new QuestScope(v, bestOf, bestOf, phase1, phase2, phase3);
        vm.expectRevert(QuestScope.DuplicateTermId.selector);
        new QuestScope(v, bestOf, phasePredicate, bestOf, phase2, phase3);
        vm.expectRevert(QuestScope.DuplicateTermId.selector);
        new QuestScope(v, bestOf, phasePredicate, phase1, phasePredicate, phase3);
        vm.expectRevert(QuestScope.DuplicateTermId.selector);
        new QuestScope(v, bestOf, phasePredicate, phase1, phase2, bestOf);
    }

    ////////////////////////////// Check 1: execution shape and receiver //////////////////////////////

    function test_RevertWhen_ModeIsBatchCallType() public {
        ModeCode batch = ModeLib.encode(CALLTYPE_BATCH, EXECTYPE_DEFAULT, MODE_DEFAULT, ModePayload.wrap(0x00));
        vm.expectRevert(abi.encodeWithSelector(QuestScope.InvalidExecutionMode.selector, batch));
        _hookAs(manager, _terms(), _args(quest, entryA), batch, _deposit(wallet, tripleA), wallet);
    }

    function test_RevertWhen_ModeIsTryExecType() public {
        ModeCode tryMode = ModeLib.encode(CALLTYPE_SINGLE, EXECTYPE_TRY, MODE_DEFAULT, ModePayload.wrap(0x00));
        vm.expectRevert(abi.encodeWithSelector(QuestScope.InvalidExecutionMode.selector, tryMode));
        _hookAs(manager, _terms(), _args(quest, entryA), tryMode, _deposit(wallet, tripleA), wallet);
    }

    function testFuzz_RevertWhen_TermsLengthIsNot128(bytes memory terms) public {
        vm.assume(terms.length != 128);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.InvalidTermsLength.selector, terms.length));
        _hookAs(manager, terms, _args(quest, entryA), singleMode, _deposit(wallet, tripleA), wallet);
    }

    function testFuzz_RevertWhen_TargetIsNotTheVault(address target) public {
        vm.assume(target != address(vault));
        bytes memory execution =
            abi.encodePacked(target, uint256(0), abi.encodeCall(IMultiVault.deposit, (wallet, tripleA, CURVE_ID, 0)));
        vm.expectRevert(abi.encodeWithSelector(QuestScope.InvalidTarget.selector, target));
        _hook(_args(quest, entryA), execution, wallet);
    }

    function testFuzz_RevertWhen_MethodIsNotAVoteMove(bytes4 selector) public {
        vm.assume(
            selector != IMultiVault.deposit.selector && selector != IMultiVault.redeem.selector
                && selector != IMultiVault.depositBatch.selector && selector != IMultiVault.redeemBatch.selector
        );
        vm.expectRevert(abi.encodeWithSelector(QuestScope.InvalidMethod.selector, selector));
        _hook(_args(quest, entryA), _exec(abi.encodePacked(selector, abi.encode(wallet, tripleA))), wallet);
    }

    function test_RevertWhen_MethodIsApprove() public {
        bytes memory execution = _exec(abi.encodeCall(IMultiVault.approve, (delegate, 3)));
        vm.expectRevert(abi.encodeWithSelector(QuestScope.InvalidMethod.selector, IMultiVault.approve.selector));
        _hook(_args(quest, entryA), execution, wallet);
    }

    function test_RevertWhen_CalldataIsEmpty() public {
        vm.expectRevert(abi.encodeWithSelector(QuestScope.InvalidMethod.selector, bytes4(0)));
        _hook(_args(quest, entryA), _exec(""), wallet);
    }

    /// G6, to the owner's credit: every method must name the owner's wallet as receiver.
    function testFuzz_RevertWhen_ReceiverIsNotTheWallet(address receiver) public {
        vm.assume(receiver != wallet);
        bytes memory args = _args(quest, entryA);
        bytes memory err = abi.encodeWithSelector(QuestScope.InvalidReceiver.selector, receiver, wallet);

        vm.expectRevert(err);
        _hook(args, _deposit(receiver, tripleA), wallet);
        vm.expectRevert(err);
        _hook(args, _redeem(receiver, tripleA), wallet);

        bytes32[] memory one = new bytes32[](1);
        one[0] = tripleA;
        vm.expectRevert(err);
        _hook(args, _depositBatch(receiver, one), wallet);
        vm.expectRevert(err);
        _hook(args, _redeemBatch(receiver, one), wallet);
    }

    /// Truncated vote calldata fails ABI decoding (no custom error: the decoder reverts empty).
    function test_RevertWhen_VoteCalldataIsTruncated() public {
        bytes memory truncated = abi.encodePacked(IMultiVault.deposit.selector, bytes20(wallet));
        vm.expectRevert(bytes(""));
        _hook(_args(quest, entryA), _exec(truncated), wallet);
    }

    /// Args that are not `(bytes32, bytes32[])` fail ABI decoding.
    function test_RevertWhen_ArgsAreMalformed() public {
        vm.expectRevert(bytes(""));
        _hook(abi.encode(quest), _deposit(wallet, tripleA), wallet);
    }

    function test_RevertWhen_BatchIsEmpty() public {
        bytes32[] memory none = new bytes32[](0);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.TermCountOutOfRange.selector, 0));
        _hook(abi.encode(quest, none), _depositBatch(wallet, none), wallet);
    }

    function testFuzz_RevertWhen_BatchExceedsBound(uint8 extra) public {
        uint256 n = 33 + uint256(extra);
        bytes32[] memory termIds = new bytes32[](n);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.TermCountOutOfRange.selector, n));
        _hook(abi.encode(quest, new bytes32[](n)), _depositBatch(wallet, termIds), wallet);
    }

    function test_Batch_AtTheBoundPasses() public {
        bytes32[] memory termIds = new bytes32[](32);
        bytes32[] memory entries = new bytes32[](32);
        for (uint256 i; i < 32; ++i) {
            entries[i] = i % 2 == 0 ? entryA : entryB;
            termIds[i] = i % 2 == 0 ? tripleA : tripleB;
        }
        _hook(abi.encode(quest, entries), _depositBatch(wallet, termIds), wallet);
        assertEq(scope.lockHolder(manager, quest, wallet, QuestScope.Stage.Voting), wallet);
    }

    function test_RevertWhen_ArgsAndTermIdsDiffer() public {
        vm.expectRevert(abi.encodeWithSelector(QuestScope.ArgsLengthMismatch.selector, 1, 2));
        _hook(_args(quest, entryA), _depositBatch(wallet, _pair(tripleA, tripleB)), wallet);
    }

    ////////////////////////////// Check 2: the term is an entry's best-of triple //////////////////////////////

    function testFuzz_RevertWhen_TermIsNotTheEntryTriple(bytes32 termId) public {
        vm.assume(termId != tripleA && termId != counterA);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.NotAQuestEntry.selector, termId, entryA, quest));
        _hook(_args(quest, entryA), _deposit(wallet, termId), wallet);
    }

    /// The args cannot point at another quest than the triple's: the ids are recomputed.
    function test_RevertWhen_ArgsNameAnotherQuest() public {
        vm.expectRevert(abi.encodeWithSelector(QuestScope.NotAQuestEntry.selector, tripleA, entryA, otherQuest));
        _hook(_args(otherQuest, entryA), _deposit(wallet, tripleA), wallet);
    }

    function test_RevertWhen_OneBatchTermIsForeign() public {
        bytes32 foreign = keccak256("foreign");
        vm.expectRevert(abi.encodeWithSelector(QuestScope.NotAQuestEntry.selector, foreign, entryB, quest));
        _hook(_args2(quest, entryA, entryB), _depositBatch(wallet, _pair(tripleA, foreign)), wallet);
    }

    function test_CounterTriple_AgainstVotePasses() public {
        _hook(_args(quest, entryA), _deposit(wallet, counterA), wallet);
        assertEq(scope.lockHolder(manager, quest, wallet, QuestScope.Stage.Voting), wallet);
    }

    ////////////////////////////// Check 3: active quest //////////////////////////////

    /// G6, active quest only.
    function test_RevertWhen_QuestIsNotActive() public {
        vault.setShares(verifier, vault.calculateTripleId(quest, bestOf, collection), CURVE_ID, 0);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.QuestNotActive.selector, quest));
        _hook(_args(quest, entryA), _deposit(wallet, tripleA), wallet);
    }

    /// Triple existence or a stranger's stake is not activation (ADR 0006).
    function test_RevertWhen_QuestIsBackedByAnotherAccount() public {
        bytes32 questTriple = vault.calculateTripleId(quest, bestOf, collection);
        vault.setShares(verifier, questTriple, CURVE_ID, 0);
        vault.setShares(delegate, questTriple, CURVE_ID, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.QuestNotActive.selector, quest));
        _hook(_args(quest, entryA), _deposit(wallet, tripleA), wallet);
    }

    /// The verifier's positions are read on the default curve, read live.
    function test_RevertWhen_VerifierStakeIsOnAnotherCurve() public {
        vault.setDefaultCurveId(2);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.QuestNotActive.selector, quest));
        _hook(_args(quest, entryA), _deposit(wallet, tripleA), wallet);
    }

    ////////////////////////////// Check 4: validated entry //////////////////////////////

    /// G6, validated entries only.
    function test_RevertWhen_EntryIsNotValidated() public {
        bytes32 t = vault.calculateTripleId(unvalidatedEntry, bestOf, quest);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.EntryNotValidated.selector, unvalidatedEntry, quest));
        _hook(_args(quest, unvalidatedEntry), _deposit(wallet, t), wallet);
    }

    function test_RevertWhen_AgainstVoteOnUnvalidatedEntry() public {
        bytes32 t = vault.getCounterIdFromTripleId(vault.calculateTripleId(unvalidatedEntry, bestOf, quest));
        vm.expectRevert(abi.encodeWithSelector(QuestScope.EntryNotValidated.selector, unvalidatedEntry, quest));
        _hook(_args(quest, unvalidatedEntry), _deposit(wallet, t), wallet);
    }

    ////////////////////////////// Check 5: phase //////////////////////////////

    function test_RevertWhen_QuestHasNoPhase() public {
        _setPhase(quest, 0);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.NoActivePhase.selector, quest));
        _hook(_args(quest, entryA), _deposit(wallet, tripleA), wallet);
    }

    function test_RevertWhen_PhaseIsAmbiguous() public {
        uint8[2][3] memory pairs = [[1, 2], [2, 3], [1, 3]];
        for (uint256 i; i < 3; ++i) {
            _setPhase(quest, pairs[i][0]);
            _setPhaseShares(quest, pairs[i][1], STAKE);
            vm.expectRevert(abi.encodeWithSelector(QuestScope.AmbiguousPhase.selector, quest));
            _hook(_args(quest, entryA), _deposit(wallet, tripleA), wallet);
        }
        _setPhase(quest, 1);
        _setPhaseShares(quest, 2, STAKE);
        _setPhaseShares(quest, 3, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.AmbiguousPhase.selector, quest));
        _hook(_args(quest, entryA), _deposit(wallet, tripleA), wallet);
    }

    function test_Phase1_OwnerVotes() public {
        _hook(_args(quest, entryA), _deposit(wallet, tripleA), wallet);
        assertEq(scope.lockHolder(manager, quest, wallet, QuestScope.Stage.Voting), wallet);
    }

    function testFuzz_RevertWhen_Phase1RedeemerIsNotTheOwner(address redeemer) public {
        vm.assume(redeemer != wallet);
        vm.expectRevert(
            abi.encodeWithSelector(QuestScope.RedeemerNotOwner.selector, redeemer, wallet, QuestScope.Phase.DirectVotes)
        );
        _hook(_args(quest, entryA), _deposit(wallet, tripleA), redeemer);
        assertEq(
            scope.lockHolder(manager, quest, wallet, QuestScope.Stage.Voting),
            address(0),
            "a refused delegate takes no lock"
        );
    }

    function testFuzz_Phase2_AnyDelegateVotes(address redeemer) public {
        vm.assume(redeemer != address(0));
        _setPhase(quest, 2);
        _hook(_args(quest, entryA), _deposit(wallet, tripleA), redeemer);
        assertEq(scope.lockHolder(manager, quest, wallet, QuestScope.Stage.Voting), redeemer);
    }

    function test_Phase2_OwnerWhoDidNotVoteInPhase1Votes() public {
        _setPhase(quest, 2);
        _hook(_args(quest, entryA), _deposit(wallet, tripleA), wallet);
        assertEq(scope.lockHolder(manager, quest, wallet, QuestScope.Stage.Voting), wallet);
    }

    /// ADR 0023: phase 3 writes the deliberation lock, not the voting lock.
    function test_Phase3_OwnerVotes() public {
        _setPhase(quest, 3);
        _hook(_args(quest, entryA), _deposit(wallet, tripleA), wallet);
        assertEq(scope.lockHolder(manager, quest, wallet, QuestScope.Stage.Deliberation), wallet);
        assertEq(scope.lockHolder(manager, quest, wallet, QuestScope.Stage.Voting), address(0));
    }

    function test_RevertWhen_Phase3RedeemerIsADelegate() public {
        _setPhase(quest, 3);
        vm.expectRevert(
            abi.encodeWithSelector(
                QuestScope.RedeemerNotOwner.selector, delegate, wallet, QuestScope.Phase.Deliberation
            )
        );
        _hook(_args(quest, entryA), _deposit(wallet, tripleA), delegate);
    }

    function test_CurrentPhase_ReadsTheVerifierPosition() public {
        assertEq(uint8(scope.currentPhase(quest, verifier)), uint8(QuestScope.Phase.DirectVotes));
        _setPhase(quest, 2);
        assertEq(uint8(scope.currentPhase(quest, verifier)), uint8(QuestScope.Phase.Delegates));
        _setPhase(quest, 3);
        assertEq(uint8(scope.currentPhase(quest, verifier)), uint8(QuestScope.Phase.Deliberation));
        _setPhase(quest, 0);
        assertEq(uint8(scope.currentPhase(quest, verifier)), uint8(QuestScope.Phase.None));
        assertEq(uint8(scope.currentPhase(otherQuest, delegate)), uint8(QuestScope.Phase.None), "only the verifier");
    }

    function test_RevertWhen_CurrentPhaseIsAmbiguous() public {
        _setPhaseShares(quest, 3, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.AmbiguousPhase.selector, quest));
        scope.currentPhase(quest, verifier);
    }

    ////////////////////////////// Check 6: the lock (G4) //////////////////////////////

    function test_Lock_FirstRedeemerTakesItAndEmits() public {
        _setPhase(quest, 2);
        vm.expectEmit(true, true, true, true, address(scope));
        emit QuestScope.VoiceLocked(manager, quest, wallet, QuestScope.Stage.Voting, delegate);
        _hook(_args(quest, entryA), _deposit(wallet, tripleA), delegate);
        assertEq(scope.lockHolder(manager, quest, wallet, QuestScope.Stage.Voting), delegate);
    }

    /// G4: the second redeemer reverts.
    function test_RevertWhen_SecondRedeemerUsesAHeldVoice() public {
        _setPhase(quest, 2);
        _hook(_args(quest, entryA), _deposit(wallet, tripleA), delegate);
        vm.expectRevert(
            abi.encodeWithSelector(
                QuestScope.VoiceHeldByAnother.selector, quest, wallet, QuestScope.Stage.Voting, delegate
            )
        );
        _hook(_args(quest, entryB), _deposit(wallet, tripleB), otherDelegate);
    }

    /// G4 / G3: once a delegate holds the voice, the owner cannot take it back.
    function test_RevertWhen_OwnerUsesAVoiceADelegateHolds() public {
        _setPhase(quest, 2);
        _hook(_args(quest, entryA), _deposit(wallet, tripleA), delegate);
        vm.expectRevert(
            abi.encodeWithSelector(
                QuestScope.VoiceHeldByAnother.selector, quest, wallet, QuestScope.Stage.Voting, delegate
            )
        );
        _hook(_args(quest, entryA), _deposit(wallet, tripleA), wallet);
    }

    /// G4 (ADR 0025): a delegate holder edits the split both ways in phase 2: more FOR, AGAINST,
    /// and redemptions within what its deposits added, with no new lock event.
    function test_Lock_DelegateHolderEditsTheSplitBothWays() public {
        _setPhase(quest, 2);
        _delegateVote(_args(quest, entryA), _depositV(tripleA, 0.4 ether));
        vm.recordLogs();
        _delegateVote(_args(quest, entryA), _depositV(counterA, 0.1 ether));
        _delegateVote(_args(quest, entryA), _redeemS(tripleA, 0.3 ether));
        _delegateVote(_args2(quest, entryA, entryB), _depositBatchV(_pair(counterA, tripleB), _amounts(0, 0.2 ether)));
        _assertNoLockEvent(vm.getRecordedLogs());
        assertEq(scope.lockHolder(manager, quest, wallet, QuestScope.Stage.Voting), delegate);
        assertEq(_count(tripleA), 0.1 ether);
    }

    /// G4: the owner edits its split both ways (deposit, redeem, batches).
    function test_Lock_OwnerEditsTheSplitBothWays() public {
        _setPhase(quest, 2);
        _hook(_args(quest, entryA), _deposit(wallet, tripleA), wallet);
        _hook(_args(quest, entryA), _redeem(wallet, tripleA), wallet);
        _hook(_args2(quest, entryA, entryB), _depositBatch(wallet, _pair(counterA, tripleB)), wallet);
        _hook(_args2(quest, entryA, entryB), _redeemBatch(wallet, _pair(counterA, tripleB)), wallet);
        assertEq(scope.lockHolder(manager, quest, wallet, QuestScope.Stage.Voting), wallet);
    }

    /// G6 / ADR 0025: with nothing delegated on the term, a delegate redeems nothing, and a refused
    /// redemption takes no lock.
    function testFuzz_RevertWhen_DelegateRedeemsWithNoCount(address redeemer, uint256 shares) public {
        vm.assume(redeemer != wallet && redeemer != address(0));
        shares = bound(shares, 1, type(uint128).max);
        vault.setShares(wallet, tripleA, CURVE_ID, type(uint128).max);
        _setPhase(quest, 2);
        vm.expectRevert(_beyond(tripleA, shares, 0));
        _hook(_args(quest, entryA), _redeemS(tripleA, shares), redeemer);
        assertEq(scope.lockHolder(manager, quest, wallet, QuestScope.Stage.Voting), address(0));
    }

    /// The owner's redemption passes in phases 1, 2 and 3.
    function test_OwnerRedeemsInEveryPhase() public {
        _hook(_args(quest, entryA), _redeem(wallet, tripleA), wallet);
        _setPhase(quest, 2);
        _hook(_args(quest, entryA), _redeem(wallet, tripleA), wallet);
        assertEq(scope.lockHolder(manager, quest, wallet, QuestScope.Stage.Voting), wallet);
        _setPhase(quest, 3);
        _hook(_args2(quest, entryA, entryB), _redeemBatch(wallet, _pair(tripleA, tripleB)), wallet);
        assertEq(scope.lockHolder(manager, quest, wallet, QuestScope.Stage.Deliberation), wallet);
    }

    /// The owner's phase-1 vote holds the voice through phase 2: delegates are refused.
    function test_RevertWhen_DelegateTriesAVoiceTheOwnerVotedInPhase1() public {
        _hook(_args(quest, entryA), _deposit(wallet, tripleA), wallet);
        _setPhase(quest, 2);
        vm.expectRevert(
            abi.encodeWithSelector(
                QuestScope.VoiceHeldByAnother.selector, quest, wallet, QuestScope.Stage.Voting, wallet
            )
        );
        _hook(_args(quest, entryA), _deposit(wallet, tripleA), delegate);
    }

    /// ADR 0023: the owner deliberates in phase 3 on a voice a delegate locked in phase 2; the
    /// delegate cannot touch phase 3; the voting lock is untouched.
    function test_Deliberation_OwnerDeliberatesOnAVoiceADelegateLocked() public {
        _setPhase(quest, 2);
        _hook(_args(quest, entryA), _deposit(wallet, tripleA), delegate);
        _setPhase(quest, 3);
        vm.expectRevert(
            abi.encodeWithSelector(
                QuestScope.RedeemerNotOwner.selector, delegate, wallet, QuestScope.Phase.Deliberation
            )
        );
        _hook(_args(quest, entryA), _redeem(wallet, tripleA), delegate);

        vm.expectEmit(true, true, true, true, address(scope));
        emit QuestScope.VoiceLocked(manager, quest, wallet, QuestScope.Stage.Deliberation, wallet);
        _hook(_args(quest, entryA), _redeem(wallet, tripleA), wallet);
        assertEq(scope.lockHolder(manager, quest, wallet, QuestScope.Stage.Deliberation), wallet);
        assertEq(scope.lockHolder(manager, quest, wallet, QuestScope.Stage.Voting), delegate, "voting lock kept");
    }

    /// ADR 0023: once the owner took the deliberation lock it holds: further moves pass with no
    /// new event, and a delegate is still refused.
    function test_Deliberation_LockHoldsOnceTaken() public {
        _setPhase(quest, 3);
        _hook(_args(quest, entryA), _deposit(wallet, tripleA), wallet);
        vm.recordLogs();
        _hook(_args2(quest, entryA, entryB), _depositBatch(wallet, _pair(counterA, tripleB)), wallet);
        _assertNoLockEvent(vm.getRecordedLogs());
        vm.expectRevert(
            abi.encodeWithSelector(
                QuestScope.RedeemerNotOwner.selector, delegate, wallet, QuestScope.Phase.Deliberation
            )
        );
        _hook(_args(quest, entryA), _deposit(wallet, tripleA), delegate);
        assertEq(scope.lockHolder(manager, quest, wallet, QuestScope.Stage.Deliberation), wallet);
    }

    /// The voting lock does not reopen after phase 3: back in phase 2 (a verifier mistake), the
    /// phase-2 holder alone still moves the voice.
    function test_Deliberation_DoesNotFreeTheVotingLock() public {
        _setPhase(quest, 2);
        _hook(_args(quest, entryA), _deposit(wallet, tripleA), delegate);
        _setPhase(quest, 3);
        _hook(_args(quest, entryA), _deposit(wallet, tripleA), wallet);
        _setPhase(quest, 2);
        vm.expectRevert(
            abi.encodeWithSelector(
                QuestScope.VoiceHeldByAnother.selector, quest, wallet, QuestScope.Stage.Voting, delegate
            )
        );
        _hook(_args(quest, entryA), _deposit(wallet, tripleA), wallet);
    }

    /// The lock is keyed per (manager, quest, wallet): another quest, wallet or manager is free.
    function test_Lock_IsKeyedPerManagerQuestAndWallet() public {
        _setPhase(quest, 2);
        _delegateVote(_args(quest, entryA), _deposit(wallet, tripleA));

        bytes32 otherTriple = vault.calculateTripleId(entryA, bestOf, otherQuest);
        _vote(_delegateChain(), _args(otherQuest, entryA), _deposit(wallet, otherTriple), otherDelegate);
        assertEq(scope.lockHolder(manager, otherQuest, wallet, QuestScope.Stage.Voting), otherDelegate);

        _hookAs(otherManager, _terms(), _args(quest, entryA), singleMode, _deposit(wallet, tripleA), otherDelegate);
        assertEq(scope.lockHolder(otherManager, quest, wallet, QuestScope.Stage.Voting), otherDelegate);

        address otherWallet = makeAddr("otherWallet");
        _hookAs(
            manager,
            abi.encode(otherWallet, collection, verifier, uint256(0)),
            _args(quest, entryA),
            singleMode,
            _deposit(otherWallet, tripleA),
            otherDelegate
        );
        assertEq(scope.lockHolder(manager, quest, otherWallet, QuestScope.Stage.Voting), otherDelegate);
        assertEq(scope.lockHolder(manager, quest, wallet, QuestScope.Stage.Voting), delegate, "first lock untouched");
    }

    /// A refused execution leaves no lock behind (checks come before the write).
    function test_Lock_NotTakenWhenAnotherCheckFails() public {
        _setPhase(quest, 2);
        bytes32 t = vault.calculateTripleId(unvalidatedEntry, bestOf, quest);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.EntryNotValidated.selector, unvalidatedEntry, quest));
        _hook(_args(quest, unvalidatedEntry), _deposit(wallet, t), delegate);
        assertEq(scope.lockHolder(manager, quest, wallet, QuestScope.Stage.Voting), address(0));
    }

    ////////////////////////////// Check 7: delegated shares (ADR 0025, 0027) //////////////////////////////

    /// ADR 0025: a delegated deposit adds the shares it minted on the term; each change emits.
    function test_Count_DelegatedDepositAddsTheSharesItMinted() public {
        _setPhase(quest, 2);
        vm.expectEmit(true, true, true, true, address(scope));
        emit QuestScope.DelegatedNetSet(manager, quest, wallet, 0.8 ether);
        vm.expectEmit(true, true, true, true, address(scope));
        emit QuestScope.DelegatedSharesSet(manager, quest, wallet, tripleA, CURVE_ID, 0.8 ether);
        this.voteExternal(_delegateChain(), _args(quest, entryA), _depositV(tripleA, 0.8 ether), delegate);
        assertEq(_count(tripleA), 0.8 ether);
        assertEq(_net(), 0.8 ether);
    }

    /// ADR 0025: a delegate redeems within the count, which decreases by what it burned.
    function test_Count_DelegateRedeemsWithinTheCount() public {
        _setPhase(quest, 2);
        _delegateVote(_args(quest, entryA), _depositV(tripleA, 0.8 ether));
        vm.expectEmit(true, true, true, true, address(scope));
        emit QuestScope.DelegatedSharesSet(manager, quest, wallet, tripleA, CURVE_ID, 0.3 ether);
        vm.expectEmit(true, true, true, true, address(scope));
        emit QuestScope.DelegatedNetSet(manager, quest, wallet, 0.305 ether);
        this.voteExternal(_delegateChain(), _args(quest, entryA), _redeemS(tripleA, 0.5 ether), delegate);
        assertEq(_count(tripleA), 0.3 ether);
        assertEq(wallet.balance, 0.495 ether, "ADR 0020: the redemption pays the owner's wallet");
    }

    /// G6 / ADR 0025: one share beyond the count reverts; the count itself passes.
    function test_RevertWhen_DelegateRedeemsBeyondTheCount() public {
        _setPhase(quest, 2);
        _delegateVote(_args(quest, entryA), _depositV(tripleA, 0.8 ether));
        vm.expectRevert(_beyond(tripleA, 0.8 ether + 1, 0.8 ether));
        this.voteExternal(_delegateChain(), _args(quest, entryA), _redeemS(tripleA, 0.8 ether + 1), delegate);
        _delegateVote(_args(quest, entryA), _redeemS(tripleA, 0.8 ether));
        assertEq(_count(tripleA), 0);
    }

    /// G6 / ADR 0025: the owner's own shares on the same term stay out of a delegate's reach.
    function test_RevertWhen_DelegateRedeemsTheOwnersOwnShares() public {
        vault.setShares(wallet, tripleA, CURVE_ID, 5 ether);
        _setPhase(quest, 2);
        _delegateVote(_args(quest, entryA), _depositV(tripleA, 0.1 ether));
        vm.expectRevert(_beyond(tripleA, 0.2 ether, 0.1 ether));
        this.voteExternal(_delegateChain(), _args(quest, entryA), _redeemS(tripleA, 0.2 ether), delegate);
        assertEq(vault.getShares(wallet, tripleA, CURVE_ID), 5.1 ether);
    }

    /// ADR 0025: the count is per term and survives the delegate's other edits.
    function test_Count_SurvivesAcrossDelegateEdits() public {
        _setPhase(quest, 2);
        _delegateVote(_args(quest, entryA), _depositV(tripleA, 0.3 ether));
        _delegateVote(_args(quest, entryB), _depositV(tripleB, 0.2 ether));
        _delegateVote(_args(quest, entryA), _depositV(counterA, 0.1 ether));
        _delegateVote(_args(quest, entryB), _redeemS(tripleB, 0.2 ether));
        assertEq(_count(tripleA), 0.3 ether);
        assertEq(_count(counterA), 0.1 ether);
        assertEq(_count(tripleB), 0);
        _delegateVote(_args(quest, entryA), _redeemS(tripleA, 0.3 ether));
        assertEq(_count(tripleA), 0);
        assertEq(_count(counterA), 0.1 ether);
    }

    /// ADR 0027: after a direct sale on the vault, the count is first capped to the shares the
    /// wallet still holds, then checked.
    function test_RevertWhen_DelegateRedeemsAfterADirectSale() public {
        _setPhase(quest, 2);
        _delegateVote(_args(quest, entryA), _depositV(tripleA, 1 ether));
        vm.prank(wallet);
        vault.redeem(wallet, tripleA, CURVE_ID, 0.7 ether, 0);
        vm.expectRevert(_beyond(tripleA, 0.5 ether, 0.3 ether));
        this.voteExternal(_delegateChain(), _args(quest, entryA), _redeemS(tripleA, 0.5 ether), delegate);
        vm.expectEmit(true, true, true, true, address(scope));
        emit QuestScope.DelegatedSharesSet(manager, quest, wallet, tripleA, CURVE_ID, 0);
        _delegateVote(_args(quest, entryA), _redeemS(tripleA, 0.3 ether));
    }

    /// ADR 0027: the owner redeems the delegated shares, stakes again on the same term, and the
    /// delegate is refused on the owner's new shares.
    function test_RevertWhen_DelegateRedeemsSharesTheOwnerRestaked() public {
        _setPhase(quest, 2);
        _delegateVote(_args(quest, entryA), _depositV(tripleA, 1 ether));
        _setPhase(quest, 3);
        vm.expectEmit(true, true, true, true, address(scope));
        emit QuestScope.DelegatedSharesSet(manager, quest, wallet, tripleA, CURVE_ID, 0);
        this.voteExternal(_ownerChain(), _args(quest, entryA), _redeemS(tripleA, 1 ether), wallet);
        _ownerVote(_args(quest, entryA), _depositV(tripleA, 1 ether));
        assertEq(_count(tripleA), 0);

        _setPhase(quest, 2); // a verifier mistake reopens phase 2 to the voting-lock holder
        vm.expectRevert(_beyond(tripleA, 1, 0));
        this.voteExternal(_delegateChain(), _args(quest, entryA), _redeemS(tripleA, 1), delegate);
    }

    /// ADR 0027: an owner redemption lowers the count only to the shares left, never below.
    function test_Count_OwnerRedemptionKeepsWhatTheSharesLeftCover() public {
        vault.setShares(wallet, tripleA, CURVE_ID, 2 ether);
        _setPhase(quest, 2);
        _delegateVote(_args(quest, entryA), _depositV(tripleA, 0.5 ether));
        _setPhase(quest, 3);
        _ownerVote(_args(quest, entryA), _redeemS(tripleA, 1 ether));
        assertEq(_count(tripleA), 0.5 ether, "1.5 left still covers 0.5");
        _ownerVote(_args2(quest, entryA, entryB), _redeemBatchS(_pair(tripleA, tripleB), _amounts(1.2 ether, 0)));
        assertEq(_count(tripleA), 0.3 ether, "capped to the 0.3 left");
    }

    /// ADR 0025 batch paths: each term of a batch is counted, both ways.
    function test_Count_BatchDepositAndRedemption() public {
        _setPhase(quest, 2);
        bytes memory args = _args2(quest, entryA, entryB);
        _delegateVote(args, _depositBatchV(_pair(tripleA, tripleB), _amounts(0.3 ether, 0.2 ether)));
        assertEq(_count(tripleA), 0.3 ether);
        assertEq(_count(tripleB), 0.2 ether);
        assertEq(_net(), 0.5 ether);
        _delegateVote(args, _redeemBatchS(_pair(tripleA, tripleB), _amounts(0.1 ether, 0.2 ether)));
        assertEq(_count(tripleA), 0.2 ether);
        assertEq(_count(tripleB), 0);
        assertEq(_net(), 0.5 ether - 0.297 ether);
    }

    /// A term repeated in one batch adds what each occurrence minted, once; a repeated
    /// redemption is checked against what the earlier occurrence left.
    function test_Count_RepeatedTermInABatch() public {
        _setPhase(quest, 2);
        bytes memory args = _args2(quest, entryA, entryA);
        _delegateVote(args, _depositBatchV(_pair(tripleA, tripleA), _amounts(0.2 ether, 0.3 ether)));
        assertEq(_count(tripleA), 0.5 ether);
        vm.expectRevert(_beyond(tripleA, 0.3 ether, 0.2 ether));
        this.voteExternal(
            _delegateChain(), args, _redeemBatchS(_pair(tripleA, tripleA), _amounts(0.3 ether, 0.3 ether)), delegate
        );
        _delegateVote(args, _redeemBatchS(_pair(tripleA, tripleA), _amounts(0.3 ether, 0.2 ether)));
        assertEq(_count(tripleA), 0);
    }

    function test_RevertWhen_BatchArraysDiffer() public {
        bytes32[] memory two = _pair(tripleA, tripleB);
        bytes memory args = _args2(quest, entryA, entryB);
        bytes memory execution =
            _exec(abi.encodeCall(IMultiVault.depositBatch, (wallet, two, _curves(1), _uints(2), _uints(2))));
        vm.expectRevert(abi.encodeWithSelector(QuestScope.BatchLengthMismatch.selector, 2, 1, 2));
        _hook(args, execution, wallet);
        execution = _exec(abi.encodeCall(IMultiVault.redeemBatch, (wallet, two, _curves(2), _uints(1), _uints(2))));
        vm.expectRevert(abi.encodeWithSelector(QuestScope.BatchLengthMismatch.selector, 2, 2, 1));
        _hook(args, execution, wallet);
    }

    /// ADR 0025, fuzzed: a delegate redeems exactly up to what it deposited, beside the owner's
    /// own shares on the same term.
    function testFuzz_Count_RedeemsUpToTheCount(uint256 deposited, uint256 redeemed) public {
        deposited = bound(deposited, 1, BUDGET);
        redeemed = bound(redeemed, 0, deposited * 2);
        vault.setShares(wallet, tripleA, CURVE_ID, 10 ether);
        _setPhase(quest, 2);
        _delegateVote(_args(quest, entryA), _depositV(tripleA, deposited));
        if (redeemed > deposited) {
            vm.expectRevert(_beyond(tripleA, redeemed, deposited));
            this.voteExternal(_delegateChain(), _args(quest, entryA), _redeemS(tripleA, redeemed), delegate);
            assertEq(_count(tripleA), deposited);
        } else {
            _delegateVote(_args(quest, entryA), _redeemS(tripleA, redeemed));
            assertEq(_count(tripleA), deposited - redeemed);
        }
    }

    ////////////////////////////// Check 8: net budget per quest (ADR 0026) //////////////////////////////

    /// ADR 0026: deposit 0.8, redeem 0.5 (0.495 back to the wallet), deposit 0.6: net 0.905;
    /// a deposit past 1 TRUST net reverts; exactly the budget passes.
    function test_Budget_DelegateReadjustsWithinOneTrust() public {
        _setPhase(quest, 2);
        _delegateVote(_args(quest, entryA), _depositV(tripleA, 0.8 ether));
        _delegateVote(_args(quest, entryA), _redeemS(tripleA, 0.5 ether));
        assertEq(_net(), 0.305 ether, "0.8 in, 0.495 back after the exit fee");
        _delegateVote(_args(quest, entryB), _depositV(tripleB, 0.6 ether));
        assertEq(_net(), 0.905 ether);

        vm.expectRevert(abi.encodeWithSelector(QuestScope.BudgetExceeded.selector, quest, wallet, 1.005 ether, BUDGET));
        this.voteExternal(_delegateChain(), _args(quest, entryA), _depositV(tripleA, 0.1 ether), delegate);
        _delegateVote(_args(quest, entryA), _depositV(tripleA, 0.095 ether));
        assertEq(_net(), BUDGET, "exactly the budget passes");
    }

    /// ADR 0026: the budget is per quest.
    function test_Budget_NewQuestStartsFresh() public {
        _setPhase(quest, 2);
        _delegateVote(_args(quest, entryA), _depositV(tripleA, BUDGET));
        bytes32 otherTriple = vault.calculateTripleId(entryA, bestOf, otherQuest);
        _delegateVote(_args(otherQuest, entryA), _depositV(otherTriple, BUDGET));
        assertEq(scope.delegatedNet(manager, otherQuest, wallet), BUDGET);
        assertEq(_net(), BUDGET);
    }

    /// ADR 0025 / 0026: the owner's own moves never count, whatever budget its terms carry.
    function test_Budget_OwnerMovesNeverCount() public {
        _setPhase(quest, 2);
        bytes[] memory chain = new bytes[](1);
        chain[0] = _termsB(BUDGET);
        vm.recordLogs();
        _vote(chain, _args(quest, entryA), _depositV(tripleA, 3 ether), wallet);
        _vote(chain, _args(quest, entryA), _redeemS(tripleA, 1 ether), wallet);
        _assertNoCounterEvent(vm.getRecordedLogs());
        assertEq(_net(), 0);
        assertEq(_count(tripleA), 0);
    }

    /// Every link's budget bounds the voice's one net amount: the tightest applies.
    function test_Budget_EveryLinkBudgetApplies() public {
        _setPhase(quest, 2);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.BudgetExceeded.selector, quest, wallet, 0.6 ether, 0.5 ether));
        this.voteExternal(_relayChain(0.5 ether), _args(quest, entryA), _depositV(tripleA, 0.6 ether), delegate);
        _vote(_relayChain(0.5 ether), _args(quest, entryA), _depositV(tripleA, 0.5 ether), delegate);
        assertEq(_net(), 0.5 ether);
    }

    /// A budget of zero sets no cap: a chain whose links all carry none is not capped here.
    function test_Budget_ZeroSetsNoCap() public {
        _setPhase(quest, 2);
        bytes[] memory chain = new bytes[](2);
        chain[0] = _terms();
        chain[1] = _terms();
        _vote(chain, _args(quest, entryA), _depositV(tripleA, 5 ether), delegate);
        assertEq(_net(), 5 ether);
    }

    /// Sign handling: a redemption that returns more than the net leaves it at zero, never below,
    /// so a gain never widens the budget.
    function test_Net_FloorsAtZero() public {
        _setPhase(quest, 2);
        _delegateVote(_args(quest, entryA), _depositV(tripleA, 0.1 ether));
        bytes[] memory chain = _delegateChain();
        bytes memory args = _args(quest, entryA);
        bytes memory execution = _redeemS(tripleA, 0.1 ether);
        _before(chain, args, execution, delegate);
        _execute(execution);
        vm.deal(wallet, wallet.balance + 1 ether);
        _after(chain, args, execution, delegate);
        assertEq(_net(), 0);
    }

    /// A wallet whose balance drops during a delegated redemption (its own code spending) is
    /// credited nothing back: the net stays.
    function test_Net_WalletBalanceDropReturnsNothing() public {
        _setPhase(quest, 2);
        _delegateVote(_args(quest, entryA), _depositV(tripleA, 0.5 ether));
        vm.deal(wallet, 1 ether);
        bytes[] memory chain = _delegateChain();
        bytes memory args = _args(quest, entryA);
        bytes memory execution = _redeemS(tripleA, 0.1 ether);
        _before(chain, args, execution, delegate);
        _execute(execution);
        vm.deal(wallet, 0.5 ether);
        _after(chain, args, execution, delegate);
        assertEq(_net(), 0.5 ether);
    }

    /// ADR 0026, fuzzed: two deposits pass while their sum fits the budget, and revert past it.
    function testFuzz_Budget_TwoDeposits(uint256 first, uint256 second) public {
        first = bound(first, 0, BUDGET);
        second = bound(second, 0, 2 * BUDGET);
        _setPhase(quest, 2);
        _delegateVote(_args(quest, entryA), _depositV(tripleA, first));
        if (first + second > BUDGET) {
            vm.expectRevert(
                abi.encodeWithSelector(QuestScope.BudgetExceeded.selector, quest, wallet, first + second, BUDGET)
            );
            this.voteExternal(_delegateChain(), _args(quest, entryB), _depositV(tripleB, second), delegate);
            assertEq(_net(), first);
        } else {
            _delegateVote(_args(quest, entryB), _depositV(tripleB, second));
            assertEq(_net(), first + second);
        }
    }

    ////////////////////////////// Counting once per execution //////////////////////////////

    /// [C leaf for A, B -> C relay, A -> B]: three links, one count.
    function test_Chain_ThreeLinksCountOnce() public {
        _setPhase(quest, 2);
        _vote(_relayChain(BUDGET), _args(quest, entryA), _depositV(tripleA, 0.4 ether), delegate);
        assertEq(_net(), 0.4 ether);
        assertEq(_count(tripleA), 0.4 ether);
        _vote(_relayChain(BUDGET), _args(quest, entryA), _redeemS(tripleA, 0.4 ether), delegate);
        assertEq(_count(tripleA), 0);
        assertEq(_net(), 0.4 ether - 0.396 ether);
    }

    /// Two executions on one voice, one after the other (as two batches of one
    /// redeemDelegations run): each counted once, with its own snapshots.
    function test_TwoExecutionsOnOneVoiceCountEach() public {
        _setPhase(quest, 2);
        _delegateVote(_args(quest, entryA), _depositV(tripleA, 0.2 ether));
        _delegateVote(_args(quest, entryA), _depositV(tripleA, 0.3 ether));
        assertEq(_count(tripleA), 0.5 ether);
        assertEq(_net(), 0.5 ether);
    }

    /// Snapshots never cross: another execution on the voice cannot start between one's hooks.
    function test_RevertWhen_AnotherExecutionStartsBetweenHooks() public {
        _setPhase(quest, 2);
        bytes[] memory chain = _delegateChain();
        _before(chain, _args(quest, entryA), _depositV(tripleA, 0.2 ether), delegate);
        bytes memory args = _args(quest, entryB);
        bytes memory other = _depositV(tripleB, 0.1 ether);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.ExecutionMismatch.selector, wallet));
        vm.prank(manager);
        scope.beforeHook(chain[0], args, singleMode, other, bytes32(0), votingAccount, delegate);
    }

    /// An afterHook with no matching beforeHook is refused.
    function test_RevertWhen_AfterHookRunsWithoutBeforeHook() public {
        bytes memory terms = _termsB(BUDGET);
        bytes memory args = _args(quest, entryA);
        bytes memory execution = _depositV(tripleA, 1);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.ExecutionMismatch.selector, wallet));
        vm.prank(manager);
        scope.afterHook(terms, args, singleMode, execution, bytes32(0), votingAccount, delegate);
    }

    /// Finding 22: an identical execution re-entered from a caveat between the outer chain's
    /// beforeHooks only joins and leaves the open execution, skipping checks 7 and 8; it settles
    /// before the outer root's beforeHook runs, and that join is refused.
    function test_RevertWhen_IdenticalExecutionNestsBetweenBeforeHooks() public {
        _setPhase(quest, 2);
        bytes[] memory chain = _delegateChain();
        bytes memory args = _args(quest, entryA);
        bytes memory execution = _depositV(tripleA, 0.9 ether);
        vm.prank(manager);
        scope.beforeHook(chain[0], args, singleMode, execution, bytes32(0), votingAccount, delegate);
        _vote(chain, args, execution, delegate);
        bytes memory root = chain[1];
        vm.expectRevert(abi.encodeWithSelector(QuestScope.NestedExecution.selector, wallet));
        vm.prank(manager);
        scope.beforeHook(root, args, singleMode, execution, bytes32(uint256(1)), votingAccount, delegate);
    }

    /// Finding 22: once an execution has started settling, an identical one cannot join it.
    function test_RevertWhen_IdenticalExecutionStartsWhileSettling() public {
        _setPhase(quest, 2);
        bytes[] memory chain = _delegateChain();
        bytes memory args = _args(quest, entryA);
        bytes memory execution = _depositV(tripleA, 0.5 ether);
        _before(chain, args, execution, delegate);
        _execute(execution);
        vm.prank(manager);
        scope.afterHook(chain[1], args, singleMode, execution, bytes32(uint256(1)), votingAccount, delegate);
        bytes memory leaf = chain[0];
        vm.expectRevert(abi.encodeWithSelector(QuestScope.NestedExecution.selector, wallet));
        vm.prank(manager);
        scope.beforeHook(leaf, args, singleMode, execution, bytes32(0), votingAccount, delegate);
    }

    /// ADR 0029 (accepted, finding 23): direct vault moves are outside QuestScope's sight. A
    /// direct sale followed by a direct restake leaves the count untouched; the delegate can then
    /// redeem up to the old count out of the restaked shares, paid to the owner's wallet.
    function test_DirectVaultMovesAreOutsideQuestScope_RestakeKeepsTheCount() public {
        _setPhase(quest, 2);
        _delegateVote(_args(quest, entryA), _depositV(tripleA, 1 ether));
        vm.startPrank(wallet);
        vault.redeem(wallet, tripleA, CURVE_ID, 1 ether, 0);
        vm.deal(wallet, 1 ether);
        vault.deposit{value: 1 ether}(wallet, tripleA, CURVE_ID, 0);
        vm.stopPrank();
        assertEq(_count(tripleA), 1 ether, "the count did not see the sale");
        _delegateVote(_args(quest, entryA), _redeemS(tripleA, 1 ether));
        assertEq(vault.getShares(wallet, tripleA, CURVE_ID), 0, "the owner's restaked shares were redeemed");
    }

    ////////////////////////////// Views //////////////////////////////

    function test_GetTermsInfo_DecodesTheTerms() public view {
        QuestScope.Terms memory t = scope.getTermsInfo(_terms());
        assertEq(t.wallet, wallet);
        assertEq(t.collectionId, collection);
        assertEq(t.verifier, verifier);
        assertEq(t.budget, 0);
        assertEq(scope.getTermsInfo(_termsB(BUDGET)).budget, BUDGET);
    }

    function test_RevertWhen_GetTermsInfoLengthIsWrong() public {
        vm.expectRevert(abi.encodeWithSelector(QuestScope.InvalidTermsLength.selector, 96));
        scope.getTermsInfo(abi.encode(wallet, collection, verifier));
    }

    function test_GetArgsInfo_DecodesTheArgs() public view {
        (bytes32 q, bytes32[] memory entries) = scope.getArgsInfo(_args2(quest, entryA, entryB));
        assertEq(q, quest);
        assertEq(entries.length, 2);
        assertEq(entries[0], entryA);
        assertEq(entries[1], entryB);
    }
}
