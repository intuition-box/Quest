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
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

import {QuestScope} from "../src/QuestScope.sol";
import {IMultiVault} from "../src/interfaces/IMultiVault.sol";
import {MockMultiVault} from "./mocks/MockMultiVault.sol";

/// @notice Unit suite for QuestScope against MockMultiVault. The test drives the hook as the
///         DelegationManager does (`msg.sender` = the manager); chain-level behaviour (relays,
///         revocation, the other caveats) is in the fork suite. Spec ch. 5.4, 5.5; G3-G6;
///         ADR 0041-0044, 0048, 0049.
contract QuestScopeTest is Test {
    MockMultiVault internal vault;
    QuestScope internal scope;

    address internal admin = makeAddr("questAdmin");
    address internal manager = makeAddr("delegationManager");
    address internal otherManager = makeAddr("otherDelegationManager");
    address internal wallet = makeAddr("ownerWallet");
    address internal otherWallet = makeAddr("otherOwnerWallet");
    address internal delegate = makeAddr("delegateWallet");
    address internal otherDelegate = makeAddr("otherDelegateWallet");

    uint256 internal constant CURVE_ID = 1;
    uint256 internal constant STAKE = 1e16;
    uint64 internal constant DELAY = 5 days;
    uint64 internal constant START = 1_000_000;
    uint64 internal constant END = START + 7 days - 1;

    bytes32 internal bestOf = keccak256("best of");
    bytes32 internal collection = keccak256("Intuition.box Quest");
    bytes32 internal quest = keccak256("quest fixture");
    bytes32 internal otherQuest = keccak256("other quest fixture");
    bytes32 internal outsideQuest = keccak256("quest outside the collection");
    bytes32 internal entryA = keccak256("entry A fixture");
    bytes32 internal entryB = keccak256("entry B fixture");

    bytes32 internal tripleA;
    bytes32 internal tripleB;
    bytes32 internal counterA;

    ModeCode internal singleMode;

    function setUp() public {
        vault = new MockMultiVault();
        scope = new QuestScope(IMultiVault(address(vault)), bestOf, collection, DELAY, admin);

        // `quest` and `otherQuest` are in the collection; `outsideQuest` is not.
        vault.setTermCreated(vault.calculateTripleId(quest, bestOf, collection), true);
        vault.setTermCreated(vault.calculateTripleId(otherQuest, bestOf, collection), true);
        vault.setTermCreated(vault.calculateTripleId(keccak256("new quest"), bestOf, collection), true);
        vault.setTermCreated(vault.calculateTripleId(keccak256("fuzz quest"), bestOf, collection), true);
        vault.setTermCreated(vault.calculateTripleId(keccak256("late quest"), bestOf, collection), true);
        tripleA = vault.calculateTripleId(entryA, bestOf, quest);
        tripleB = vault.calculateTripleId(entryB, bestOf, quest);
        counterA = vault.getCounterIdFromTripleId(tripleA);

        vm.prank(admin);
        scope.setSchedule(quest, START, END);
        vm.prank(admin);
        scope.setSchedule(otherQuest, START, END);
        singleMode = ModeLib.encodeSimpleSingle();
    }

    ////////////////////////////// Helpers //////////////////////////////

    function _terms() internal view returns (bytes memory) {
        return abi.encode(wallet, collection);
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

    function _exec(uint256 value, bytes memory callData) internal view returns (bytes memory) {
        return abi.encodePacked(address(vault), value, callData);
    }

    function _deposit(address receiver, bytes32 termId) internal view returns (bytes memory) {
        return _exec(STAKE, abi.encodeCall(IMultiVault.deposit, (receiver, termId, CURVE_ID, 0)));
    }

    function _depositOn(bytes32 termId, uint256 curveId) internal view returns (bytes memory) {
        return _exec(STAKE, abi.encodeCall(IMultiVault.deposit, (wallet, termId, curveId, 0)));
    }

    /// A two-term deposit batch on tripleA whose second curve id is `secondCurve`.
    function _batchOn(uint256 secondCurve) internal view returns (bytes memory) {
        bytes32[] memory termIds = new bytes32[](2);
        termIds[0] = tripleA;
        termIds[1] = tripleA;
        uint256[] memory curveIds = new uint256[](2);
        curveIds[0] = CURVE_ID;
        curveIds[1] = secondCurve;
        uint256[] memory amounts = new uint256[](2);
        amounts[0] = STAKE;
        amounts[1] = STAKE;
        return _exec(
            2 * STAKE, abi.encodeCall(IMultiVault.depositBatch, (wallet, termIds, curveIds, amounts, new uint256[](2)))
        );
    }

    function _redeem(address receiver, bytes32 termId) internal view returns (bytes memory) {
        return _exec(0, abi.encodeCall(IMultiVault.redeem, (receiver, termId, CURVE_ID, STAKE, 0)));
    }

    function _batch(bytes4 selector, address receiver, uint256 count) internal view returns (bytes memory) {
        bytes32[] memory termIds = new bytes32[](count);
        uint256[] memory curveIds = new uint256[](count);
        uint256[] memory amounts = new uint256[](count);
        uint256[] memory bounds = new uint256[](count);
        for (uint256 i; i < count; ++i) {
            termIds[i] = tripleA;
            curveIds[i] = CURVE_ID;
            amounts[i] = STAKE;
        }
        uint256 value = selector == IMultiVault.depositBatch.selector ? STAKE * count : 0;
        return _exec(value, abi.encodeWithSelector(selector, receiver, termIds, curveIds, amounts, bounds));
    }

    function _entries(uint256 count) internal view returns (bytes memory) {
        bytes32[] memory entries = new bytes32[](count);
        for (uint256 i; i < count; ++i) {
            entries[i] = entryA;
        }
        return abi.encode(quest, entries);
    }

    function _hook(bytes memory args, bytes memory exec, address redeemer) internal {
        _hookAs(manager, _terms(), args, exec, redeemer);
    }

    function _hookAs(address caller, bytes memory terms, bytes memory args, bytes memory exec, address redeemer)
        internal
    {
        vm.prank(caller);
        scope.beforeHook(terms, args, singleMode, exec, bytes32(0), address(0), redeemer);
    }

    function _ownerDeposit() internal {
        _hook(_args(quest, entryA), _deposit(wallet, tripleA), wallet);
    }

    function _delegatedDeposit(address redeemer) internal {
        _hook(_args(quest, entryA), _deposit(wallet, tripleA), redeemer);
    }

    function _toWindow() internal {
        vm.warp(START + DELAY);
    }

    function _flag() internal view returns (bool) {
        return scope.castFlag(manager, quest, wallet);
    }

    function _voiceCastCount() internal view returns (uint256 count) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] == QuestScope.VoiceCast.selector) ++count;
        }
    }

    ////////////////////////////// Constructor //////////////////////////////

    function test_Constructor_SetsImmutablesAndAdmin() public view {
        assertEq(address(scope.MULTI_VAULT()), address(vault));
        assertEq(scope.BEST_OF_ID(), bestOf);
        assertEq(scope.COLLECTION_ID(), collection);
        assertEq(scope.DELEGATION_DELAY(), DELAY);
        assertEq(scope.owner(), admin);
        assertEq(scope.MAX_TERMS_PER_CALL(), 32);
        assertEq(scope.TERMS_LENGTH(), 64);
    }

    function test_RevertWhen_ConstructorVaultIsZero() public {
        vm.expectRevert(QuestScope.ZeroAddress.selector);
        new QuestScope(IMultiVault(address(0)), bestOf, collection, DELAY, admin);
    }

    function test_RevertWhen_ConstructorBestOfIsZero() public {
        vm.expectRevert(QuestScope.ZeroTermId.selector);
        new QuestScope(IMultiVault(address(vault)), bytes32(0), collection, DELAY, admin);
    }

    function test_RevertWhen_ConstructorCollectionIsZero() public {
        vm.expectRevert(QuestScope.ZeroTermId.selector);
        new QuestScope(IMultiVault(address(vault)), bestOf, bytes32(0), DELAY, admin);
    }

    function test_RevertWhen_ConstructorDelayIsZero() public {
        vm.expectRevert(QuestScope.ZeroDelay.selector);
        new QuestScope(IMultiVault(address(vault)), bestOf, collection, 0, admin);
    }

    function test_RevertWhen_ConstructorAdminIsZero() public {
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableInvalidOwner.selector, address(0)));
        new QuestScope(IMultiVault(address(vault)), bestOf, collection, DELAY, address(0));
    }

    ////////////////////////////// setSchedule (ADR 0043, 0049) //////////////////////////////

    function test_SetSchedule_StoresAndEmits() public {
        bytes32 newQuest = keccak256("new quest");
        vm.expectEmit(true, false, false, true, address(scope));
        emit QuestScope.ScheduleSet(newQuest, START, END);
        vm.prank(admin);
        scope.setSchedule(newQuest, START, END);
        (uint64 start, uint64 end) = scope.schedule(newQuest);
        assertEq(start, START);
        assertEq(end, END);
    }

    function test_Schedule_UnsetIsZero() public view {
        (uint64 start, uint64 end) = scope.schedule(keccak256("never scheduled"));
        assertEq(start, 0);
        assertEq(end, 0);
    }

    function test_RevertWhen_SetScheduleByNonAdmin() public {
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, delegate));
        vm.prank(delegate);
        scope.setSchedule(quest, START, END);
    }

    function test_RevertWhen_SetScheduleLeavesNoDelegationWindow() public {
        vm.expectRevert(abi.encodeWithSelector(QuestScope.EmptyDelegationWindow.selector, START, START + DELAY));
        vm.prank(admin);
        scope.setSchedule(keccak256("new quest"), START, START + DELAY);
    }

    function test_SetSchedule_ShortestWindowPasses() public {
        vm.prank(admin);
        scope.setSchedule(keccak256("new quest"), START, START + DELAY + 1);
    }

    function testFuzz_SetSchedule_RevertsIffNoDelegationWindow(uint64 start, uint64 end) public {
        bytes32 newQuest = keccak256("fuzz quest");
        bool empty = uint256(end) <= uint256(start) + DELAY;
        if (empty) vm.expectRevert(abi.encodeWithSelector(QuestScope.EmptyDelegationWindow.selector, start, end));
        vm.prank(admin);
        scope.setSchedule(newQuest, start, end);
        (uint64 storedStart, uint64 storedEnd) = scope.schedule(newQuest);
        assertEq(storedStart, empty ? 0 : start);
        assertEq(storedEnd, empty ? 0 : end);
    }

    function test_SetSchedule_OverwritesBeforeStart() public {
        vm.warp(START - 1);
        vm.prank(admin);
        scope.setSchedule(quest, START + 1 days, END + 1 days);
        (uint64 start, uint64 end) = scope.schedule(quest);
        assertEq(start, START + 1 days);
        assertEq(end, END + 1 days);
    }

    function test_RevertWhen_SetScheduleOverwritesAtStart() public {
        vm.warp(START);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.ScheduleLocked.selector, quest, START));
        vm.prank(admin);
        scope.setSchedule(quest, START + 1 days, END + 1 days);
    }

    function testFuzz_SetSchedule_LockedIffStartReached(uint64 nowTs) public {
        vm.warp(nowTs);
        bool locked = nowTs >= START;
        if (locked) vm.expectRevert(abi.encodeWithSelector(QuestScope.ScheduleLocked.selector, quest, START));
        vm.prank(admin);
        scope.setSchedule(quest, START + 1, END + 1);
        (uint64 start,) = scope.schedule(quest);
        assertEq(start, locked ? START : START + 1);
    }

    /// The lock reads the stored start: moving a future schedule earlier locks it from the new start.
    function test_SetSchedule_LockFollowsTheStoredStart() public {
        vm.warp(START - 10);
        vm.prank(admin);
        scope.setSchedule(quest, START - 5, END);
        vm.warp(START - 5);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.ScheduleLocked.selector, quest, START - 5));
        vm.prank(admin);
        scope.setSchedule(quest, START, END);
    }

    /// A first schedule may name a start already past (ADR 0061, Q1).
    function test_SetSchedule_FirstWriteMayStartInThePast() public {
        bytes32 newQuest = keccak256("late quest");
        vm.warp(START + 1 days);
        vm.prank(admin);
        scope.setSchedule(newQuest, START, END);
        (uint64 start,) = scope.schedule(newQuest);
        assertEq(start, START);
    }

    /// ADR 0061 (Q3): only quests of the collection get a schedule.
    function test_RevertWhen_SetScheduleQuestIdIsZero() public {
        vm.expectRevert(QuestScope.ZeroQuestId.selector);
        vm.prank(admin);
        scope.setSchedule(bytes32(0), START, END);
    }

    function test_RevertWhen_SetScheduleQuestOutsideCollection() public {
        vm.expectRevert(abi.encodeWithSelector(QuestScope.QuestNotInCollection.selector, outsideQuest, collection));
        vm.prank(admin);
        scope.setSchedule(outsideQuest, START, END);
    }

    /// ADR 0061 (Q2): the admin role cannot be renounced.
    function test_RevertWhen_AdminRenounces() public {
        vm.expectRevert(QuestScope.RenounceDisabled.selector);
        vm.prank(admin);
        scope.renounceOwnership();
        assertEq(scope.owner(), admin);
    }

    function test_Admin_TransfersInTwoSteps() public {
        address next = makeAddr("nextAdmin");
        vm.prank(admin);
        scope.transferOwnership(next);
        assertEq(scope.owner(), admin);
        assertEq(scope.pendingOwner(), next);

        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, next));
        vm.prank(next);
        scope.setSchedule(keccak256("new quest"), START, END);

        vm.prank(next);
        scope.acceptOwnership();
        assertEq(scope.owner(), next);
        vm.prank(next);
        scope.setSchedule(keccak256("new quest"), START, END);
    }

    ////////////////////////////// Check 1: the call //////////////////////////////

    function test_RevertWhen_BatchCallType() public {
        ModeCode mode = ModeLib.encode(CALLTYPE_BATCH, EXECTYPE_DEFAULT, MODE_DEFAULT, ModePayload.wrap(0x00));
        vm.expectRevert(abi.encodeWithSelector(QuestScope.InvalidExecutionMode.selector, mode));
        vm.prank(manager);
        scope.beforeHook(
            _terms(), _args(quest, entryA), mode, _deposit(wallet, tripleA), bytes32(0), address(0), wallet
        );
    }

    function test_RevertWhen_TryExecType() public {
        ModeCode mode = ModeLib.encode(CALLTYPE_SINGLE, EXECTYPE_TRY, MODE_DEFAULT, ModePayload.wrap(0x00));
        vm.expectRevert(abi.encodeWithSelector(QuestScope.InvalidExecutionMode.selector, mode));
        vm.prank(manager);
        scope.beforeHook(
            _terms(), _args(quest, entryA), mode, _deposit(wallet, tripleA), bytes32(0), address(0), wallet
        );
    }

    function test_RevertWhen_TermsLengthWrong() public {
        bytes memory terms = abi.encode(wallet, collection, uint256(1));
        vm.expectRevert(abi.encodeWithSelector(QuestScope.InvalidTermsLength.selector, 96));
        _hookAs(manager, terms, _args(quest, entryA), _deposit(wallet, tripleA), wallet);
    }

    function testFuzz_RevertWhen_TermsLengthWrong(bytes memory terms) public {
        vm.assume(terms.length != 64);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.InvalidTermsLength.selector, terms.length));
        _hookAs(manager, terms, _args(quest, entryA), _deposit(wallet, tripleA), wallet);
    }

    function test_GetTermsInfo_Decodes() public view {
        QuestScope.Terms memory terms = scope.getTermsInfo(_terms());
        assertEq(terms.wallet, wallet);
        assertEq(terms.collectionId, collection);
    }

    function test_GetArgsInfo_Decodes() public view {
        (bytes32 questId, bytes32[] memory entries) = scope.getArgsInfo(_args2(quest, entryA, entryB));
        assertEq(questId, quest);
        assertEq(entries.length, 2);
        assertEq(entries[1], entryB);
    }

    function testFuzz_RevertWhen_TargetNotVault(address target) public {
        vm.assume(target != address(vault));
        bytes memory exec =
            abi.encodePacked(target, STAKE, abi.encodeCall(IMultiVault.deposit, (wallet, tripleA, CURVE_ID, 0)));
        vm.expectRevert(abi.encodeWithSelector(QuestScope.InvalidTarget.selector, target));
        _hook(_args(quest, entryA), exec, wallet);
    }

    function test_RevertWhen_MethodNotAVote() public {
        bytes memory exec = _exec(0, abi.encodeCall(IMultiVault.approve, (delegate, 3)));
        vm.expectRevert(abi.encodeWithSelector(QuestScope.InvalidMethod.selector, IMultiVault.approve.selector));
        _hook(_args(quest, entryA), exec, wallet);
    }

    function test_RevertWhen_CallDataShorterThanASelector() public {
        bytes memory exec = _exec(0, hex"b6");
        vm.expectRevert(abi.encodeWithSelector(QuestScope.InvalidMethod.selector, bytes4(0xb6000000)));
        _hook(_args(quest, entryA), exec, wallet);
    }

    function testFuzz_RevertWhen_DepositReceiverNotWallet(address receiver) public {
        vm.assume(receiver != wallet);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.InvalidReceiver.selector, receiver, wallet));
        _hook(_args(quest, entryA), _deposit(receiver, tripleA), wallet);
    }

    function test_RevertWhen_RedeemReceiverNotWallet() public {
        vm.expectRevert(abi.encodeWithSelector(QuestScope.InvalidReceiver.selector, delegate, wallet));
        _hook(_args(quest, entryA), _redeem(delegate, tripleA), wallet);
    }

    function test_RevertWhen_DepositBatchReceiverNotWallet() public {
        vm.expectRevert(abi.encodeWithSelector(QuestScope.InvalidReceiver.selector, delegate, wallet));
        _hook(_args(quest, entryA), _batch(IMultiVault.depositBatch.selector, delegate, 1), wallet);
    }

    function test_RevertWhen_RedeemBatchReceiverNotWallet() public {
        vm.expectRevert(abi.encodeWithSelector(QuestScope.InvalidReceiver.selector, delegate, wallet));
        _hook(_args(quest, entryA), _batch(IMultiVault.redeemBatch.selector, delegate, 1), wallet);
    }

    function test_RevertWhen_BatchIsEmpty() public {
        vm.expectRevert(abi.encodeWithSelector(QuestScope.TermCountOutOfRange.selector, 0));
        _hook(_entries(0), _batch(IMultiVault.depositBatch.selector, wallet, 0), wallet);
    }

    function test_RevertWhen_BatchAboveMax() public {
        vm.expectRevert(abi.encodeWithSelector(QuestScope.TermCountOutOfRange.selector, 33));
        _hook(_entries(33), _batch(IMultiVault.depositBatch.selector, wallet, 33), wallet);
    }

    function testFuzz_BatchWithinMaxPasses(uint8 seed) public {
        uint256 count = bound(seed, 1, 32);
        _hook(_entries(count), _batch(IMultiVault.depositBatch.selector, wallet, count), wallet);
        assertTrue(_flag());
    }

    function test_RevertWhen_ArgsNameFewerEntriesThanTerms() public {
        vm.expectRevert(abi.encodeWithSelector(QuestScope.ArgsLengthMismatch.selector, 1, 2));
        _hook(_entries(1), _batch(IMultiVault.depositBatch.selector, wallet, 2), wallet);
    }

    function test_RevertWhen_ArgsNameMoreEntriesThanTerms() public {
        vm.expectRevert(abi.encodeWithSelector(QuestScope.ArgsLengthMismatch.selector, 2, 1));
        _hook(_args2(quest, entryA, entryB), _deposit(wallet, tripleA), wallet);
    }

    function test_RevertWhen_DelegateNamesAnotherReceiver() public {
        _toWindow();
        vm.expectRevert(abi.encodeWithSelector(QuestScope.InvalidReceiver.selector, delegate, wallet));
        _hook(_args(quest, entryA), _deposit(delegate, tripleA), delegate);
    }

    function test_RevertWhen_ArgsAreMalformed() public {
        vm.expectRevert();
        _hook(hex"1234", _deposit(wallet, tripleA), wallet);
    }

    /// Untrusted args: anything that does not decode to the real quest and entry is refused.
    function testFuzz_RevertWhen_ArgsAreGarbage(bytes memory args) public {
        // Skip any input that decodes to the valid pair, whatever its bytes (trailing data, other
        // offsets): only those may pass.
        try scope.getArgsInfo(args) returns (bytes32 questId, bytes32[] memory entries) {
            vm.assume(!(questId == quest && entries.length == 1 && entries[0] == entryA));
        } catch {}
        vm.expectRevert();
        _hook(args, _deposit(wallet, tripleA), wallet);
    }

    function testFuzz_RevertWhen_ArgsNameAnotherQuestOrEntry(bytes32 questId, bytes32 entry) public {
        vm.assume(questId != quest || entry != entryA);
        vm.expectRevert();
        _hook(_args(questId, entry), _deposit(wallet, tripleA), wallet);
    }

    ////////////////////////////// Checks 2 and 3: entry and quest //////////////////////////////

    function test_RevertWhen_TermIsNotTheEntryTriple() public {
        vm.expectRevert(abi.encodeWithSelector(QuestScope.NotAQuestEntry.selector, tripleB, entryA, quest));
        _hook(_args(quest, entryA), _deposit(wallet, tripleB), wallet);
    }

    function testFuzz_RevertWhen_TermIsNotAQuestEntry(bytes32 termId) public {
        vm.assume(termId != tripleA && termId != counterA);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.NotAQuestEntry.selector, termId, entryA, quest));
        _hook(_args(quest, entryA), _deposit(wallet, termId), wallet);
    }

    function test_RevertWhen_EntryOfAnotherQuest() public {
        vm.expectRevert(abi.encodeWithSelector(QuestScope.NotAQuestEntry.selector, tripleA, entryA, otherQuest));
        _hook(_args(otherQuest, entryA), _deposit(wallet, tripleA), wallet);
    }

    function test_CounterTripleIsAccepted() public {
        _hook(_args(quest, entryA), _deposit(wallet, counterA), wallet);
        assertTrue(_flag());
    }

    function test_RevertWhen_SecondBatchTermIsNotAnEntry() public {
        bytes32[] memory termIds = new bytes32[](2);
        termIds[0] = tripleA;
        termIds[1] = tripleA;
        uint256[] memory curveIds = new uint256[](2);
        uint256[] memory amounts = new uint256[](2);
        bytes memory exec =
            _exec(0, abi.encodeCall(IMultiVault.depositBatch, (wallet, termIds, curveIds, amounts, new uint256[](2))));
        vm.expectRevert(abi.encodeWithSelector(QuestScope.NotAQuestEntry.selector, tripleA, entryB, quest));
        _hook(_args2(quest, entryA, entryB), exec, wallet);
    }

    function test_RevertWhen_OwnerVotesOnQuestOutsideCollection() public {
        bytes32 triple = vault.calculateTripleId(entryA, bestOf, outsideQuest);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.QuestNotInCollection.selector, outsideQuest, collection));
        _hook(_args(outsideQuest, entryA), _deposit(wallet, triple), wallet);
    }

    function test_RevertWhen_DelegateVotesOnQuestOutsideCollection() public {
        _toWindow();
        bytes32 triple = vault.calculateTripleId(entryA, bestOf, outsideQuest);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.QuestNotInCollection.selector, outsideQuest, collection));
        _hook(_args(outsideQuest, entryA), _deposit(wallet, triple), delegate);
    }

    function test_RevertWhen_TermsNameAnotherCollection() public {
        bytes memory terms = abi.encode(wallet, keccak256("another collection"));
        vm.expectRevert(
            abi.encodeWithSelector(QuestScope.QuestNotInCollection.selector, quest, keccak256("another collection"))
        );
        _hookAs(manager, terms, _args(quest, entryA), _deposit(wallet, tripleA), wallet);
    }

    ////////////////////////////// Owner executions (G4, ADR 0041, 0043) //////////////////////////////

    function test_Owner_DepositSetsFlagAndEmitsVoiceCast() public {
        vm.expectEmit(true, true, true, true, address(scope));
        emit QuestScope.VoiceCast(manager, quest, wallet, wallet);
        _ownerDeposit();
        assertTrue(_flag());
    }

    /// The owner's own vote is never timed (ADR 0043): before the start, in the delegate-free
    /// window, after the end, and on a quest with no schedule.
    function test_Owner_VotesAtAnyTime() public {
        vm.warp(START - 1);
        _ownerDeposit();
        vm.warp(START + 1);
        _ownerDeposit();
        vm.warp(END + 1);
        _ownerDeposit();
    }

    function test_Owner_VotesOnAnUnscheduledQuest() public {
        bytes32 unscheduled = keccak256("unscheduled quest");
        vault.setTermCreated(vault.calculateTripleId(unscheduled, bestOf, collection), true);
        bytes32 triple = vault.calculateTripleId(entryA, bestOf, unscheduled);
        _hook(_args(unscheduled, entryA), _deposit(wallet, triple), wallet);
        assertTrue(scope.castFlag(manager, unscheduled, wallet));
    }

    function test_Owner_RedeemsWithoutSettingTheFlag() public {
        _hook(_args(quest, entryA), _redeem(wallet, tripleA), wallet);
        _hook(_entries(2), _batch(IMultiVault.redeemBatch.selector, wallet, 2), wallet);
        assertFalse(_flag());
    }

    function test_Owner_IsNeverRefusedByTheFlag() public {
        _toWindow();
        _delegatedDeposit(delegate);
        _ownerDeposit();
        _hook(_args(quest, entryA), _redeem(wallet, tripleA), wallet);
        assertTrue(_flag());
    }

    function test_VoiceCast_EmittedOnlyTheFirstTime() public {
        vm.recordLogs();
        _ownerDeposit();
        _ownerDeposit();
        _hook(_entries(2), _batch(IMultiVault.depositBatch.selector, wallet, 2), wallet);
        assertEq(_voiceCastCount(), 1);
    }

    ////////////////////////////// Delegated executions (G3, G5, G6) //////////////////////////////

    function test_Delegate_CastsInTheWindow() public {
        _toWindow();
        vm.expectEmit(true, true, true, true, address(scope));
        emit QuestScope.VoiceCast(manager, quest, wallet, delegate);
        _delegatedDeposit(delegate);
        assertTrue(_flag());
    }

    function test_Delegate_CastsWithDepositBatch() public {
        _toWindow();
        _hook(_entries(3), _batch(IMultiVault.depositBatch.selector, wallet, 3), delegate);
        assertTrue(_flag());
    }

    function test_RevertWhen_DelegateRedeems() public {
        _toWindow();
        vm.expectRevert(abi.encodeWithSelector(QuestScope.DelegateCannotRedeem.selector, delegate, wallet));
        _hook(_args(quest, entryA), _redeem(wallet, tripleA), delegate);
    }

    function test_RevertWhen_DelegateRedeemsBatch() public {
        _toWindow();
        vm.expectRevert(abi.encodeWithSelector(QuestScope.DelegateCannotRedeem.selector, delegate, wallet));
        _hook(_entries(2), _batch(IMultiVault.redeemBatch.selector, wallet, 2), delegate);
    }

    function testFuzz_RevertWhen_DelegateRedeemsAtAnyTime(uint64 nowTs) public {
        vm.warp(nowTs);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.DelegateCannotRedeem.selector, delegate, wallet));
        _hook(_args(quest, entryA), _redeem(wallet, tripleA), delegate);
    }

    function test_RevertWhen_DelegateCastsOnUnscheduledQuest() public {
        bytes32 unscheduled = keccak256("unscheduled quest");
        vault.setTermCreated(vault.calculateTripleId(unscheduled, bestOf, collection), true);
        bytes32 triple = vault.calculateTripleId(entryA, bestOf, unscheduled);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.QuestNotScheduled.selector, unscheduled));
        _hook(_args(unscheduled, entryA), _deposit(wallet, triple), delegate);
    }

    function test_RevertWhen_DelegateCastsBeforeTheWindow() public {
        vm.warp(START + DELAY - 1);
        vm.expectRevert(
            abi.encodeWithSelector(
                QuestScope.OutsideDelegationWindow.selector, quest, START + DELAY, END, START + DELAY - 1
            )
        );
        _delegatedDeposit(delegate);
    }

    function test_Delegate_CastsAtTheWindowOpening() public {
        vm.warp(START + DELAY);
        _delegatedDeposit(delegate);
    }

    function test_Delegate_CastsAtTheEnd() public {
        vm.warp(END);
        _delegatedDeposit(delegate);
    }

    function test_RevertWhen_DelegateCastsAfterTheEnd() public {
        vm.warp(END + 1);
        vm.expectRevert(
            abi.encodeWithSelector(QuestScope.OutsideDelegationWindow.selector, quest, START + DELAY, END, END + 1)
        );
        _delegatedDeposit(delegate);
    }

    function testFuzz_Delegate_PassesIffInWindow(uint64 nowTs) public {
        vm.warp(nowTs);
        bool open = nowTs >= START + DELAY && nowTs <= END;
        if (!open) {
            vm.expectRevert(
                abi.encodeWithSelector(QuestScope.OutsideDelegationWindow.selector, quest, START + DELAY, END, nowTs)
            );
        }
        _delegatedDeposit(delegate);
        assertEq(_flag(), open);
    }

    /// G5 for any delay and schedule the constructor and the admin accept.
    function testFuzz_Window_FollowsDelayAndSchedule(uint64 delay, uint64 start, uint64 length, uint64 offset) public {
        delay = uint64(bound(delay, 1, 365 days));
        start = uint64(bound(start, 1, type(uint64).max / 4));
        length = uint64(bound(length, uint256(delay) + 1, 365 days * 2));
        uint64 end = start + length;
        QuestScope fresh = new QuestScope(IMultiVault(address(vault)), bestOf, collection, delay, admin);
        vm.prank(admin);
        fresh.setSchedule(quest, start, end);
        uint256 nowTs = bound(offset, start, uint256(end) + 1 days);
        vm.warp(nowTs);
        bool open = nowTs >= uint256(start) + delay && nowTs <= end;
        if (!open) {
            vm.expectRevert(
                abi.encodeWithSelector(
                    QuestScope.OutsideDelegationWindow.selector, quest, uint256(start) + delay, end, nowTs
                )
            );
        }
        vm.prank(manager);
        fresh.beforeHook(
            _terms(), _args(quest, entryA), singleMode, _deposit(wallet, tripleA), bytes32(0), address(0), delegate
        );
    }

    function test_RevertWhen_DelegateCastsAfterTheOwnerVoted() public {
        _ownerDeposit();
        _toWindow();
        vm.expectRevert(abi.encodeWithSelector(QuestScope.VoiceAlreadyCast.selector, quest, wallet));
        _delegatedDeposit(delegate);
    }

    function test_RevertWhen_DelegateCastsTwice() public {
        _toWindow();
        _delegatedDeposit(delegate);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.VoiceAlreadyCast.selector, quest, wallet));
        _delegatedDeposit(delegate);
    }

    function test_RevertWhen_AnotherDelegateCastsAfterTheFirst() public {
        _toWindow();
        _delegatedDeposit(delegate);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.VoiceAlreadyCast.selector, quest, wallet));
        _delegatedDeposit(otherDelegate);
    }

    /// ADR 0042: redemptions never clear the flag; a delegate stays refused after the owner withdrew.
    function test_RevertWhen_DelegateCastsAfterOwnerWithdrewEverything() public {
        _ownerDeposit();
        _hook(_args(quest, entryA), _redeem(wallet, tripleA), wallet);
        _toWindow();
        vm.expectRevert(abi.encodeWithSelector(QuestScope.VoiceAlreadyCast.selector, quest, wallet));
        _delegatedDeposit(delegate);
    }

    function test_Flag_IsPerQuest() public {
        _toWindow();
        _delegatedDeposit(delegate);
        bytes32 triple = vault.calculateTripleId(entryA, bestOf, otherQuest);
        _hook(_args(otherQuest, entryA), _deposit(wallet, triple), delegate);
        assertTrue(scope.castFlag(manager, otherQuest, wallet));
    }

    function test_Flag_IsPerWallet() public {
        _toWindow();
        _delegatedDeposit(delegate);
        assertFalse(scope.castFlag(manager, quest, otherWallet));
        _hookAs(
            manager, abi.encode(otherWallet, collection), _args(quest, entryA), _deposit(otherWallet, tripleA), delegate
        );
        assertTrue(scope.castFlag(manager, quest, otherWallet));
    }

    /// The flag is keyed by the calling DelegationManager, as the framework's stateful enforcers.
    function test_Flag_IsPerDelegationManager() public {
        _toWindow();
        _delegatedDeposit(delegate);
        assertFalse(scope.castFlag(otherManager, quest, wallet));
        _hookAs(otherManager, _terms(), _args(quest, entryA), _deposit(wallet, tripleA), delegate);
        assertTrue(scope.castFlag(otherManager, quest, wallet));
    }

    ////////////////////////////// Curve (ADR 0061, Q4) //////////////////////////////

    function test_RevertWhen_DelegateDepositsOnAnotherCurve() public {
        _toWindow();
        vm.expectRevert(abi.encodeWithSelector(QuestScope.CurveNotDefault.selector, 2, CURVE_ID));
        _hook(_args(quest, entryA), _depositOn(tripleA, 2), delegate);
    }

    function test_RevertWhen_DelegateBatchHasAnotherCurve() public {
        _toWindow();
        vm.expectRevert(abi.encodeWithSelector(QuestScope.CurveNotDefault.selector, 7, CURVE_ID));
        _hook(_entries(2), _batchOn(7), delegate);
    }

    function testFuzz_RevertWhen_DelegateDepositsOffTheDefaultCurve(uint256 curveId) public {
        vm.assume(curveId != CURVE_ID);
        _toWindow();
        vm.expectRevert(abi.encodeWithSelector(QuestScope.CurveNotDefault.selector, curveId, CURVE_ID));
        _hook(_args(quest, entryA), _depositOn(tripleA, curveId), delegate);
    }

    function test_Delegate_DepositsOnTheDefaultCurveInABatch() public {
        _toWindow();
        _hook(_entries(2), _batchOn(CURVE_ID), delegate);
        assertTrue(_flag());
    }

    /// The default curve is read live: when governance changes it, delegates follow.
    function test_Delegate_FollowsTheLiveDefaultCurve() public {
        vault.setDefaultCurveId(2);
        _toWindow();
        _hook(_args(quest, entryA), _depositOn(tripleA, 2), delegate);
        assertTrue(_flag());
    }

    /// The owner is not pinned to a curve.
    function test_Owner_DepositsOnAnyCurve() public {
        _hook(_args(quest, entryA), _depositOn(tripleA, 2), wallet);
        _hook(_entries(2), _batchOn(7), wallet);
        assertTrue(_flag());
    }

    function test_RevertWhen_DelegateBatchHasFewerCurvesThanTerms() public {
        _toWindow();
        bytes32[] memory termIds = new bytes32[](2);
        termIds[0] = tripleA;
        termIds[1] = tripleA;
        uint256[] memory curveIds = new uint256[](1);
        curveIds[0] = CURVE_ID;
        bytes memory exec = _exec(
            2 * STAKE,
            abi.encodeCall(IMultiVault.depositBatch, (wallet, termIds, curveIds, new uint256[](2), new uint256[](2)))
        );
        vm.expectRevert(abi.encodeWithSelector(QuestScope.CurveCountMismatch.selector, 1, 2));
        _hook(_entries(2), exec, delegate);
    }
}
