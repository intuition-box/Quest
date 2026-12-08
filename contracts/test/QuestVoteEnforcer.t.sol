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
import {IDelegationManager} from "@delegation-framework/interfaces/IDelegationManager.sol";

import {QuestVoteEnforcer} from "../src/QuestVoteEnforcer.sol";
import {IMultiVault} from "../src/interfaces/IMultiVault.sol";
import {MockMultiVault} from "./mocks/MockMultiVault.sol";

/// @notice Unit suite for `QuestVoteEnforcer` against `MockMultiVault`. The test drives the hook
///         as the DelegationManager does (`msg.sender` = the manager, `_delegationHash` = the
///         link's hash); chain-level behaviour (relays, revocation, expiry, the vault itself) is
///         in the fork suite. Spec: `spec/plan/quest-delegation.md`, ADRs 0002, 0004, 0005, 0008.
contract QuestVoteEnforcerTest is Test {
    MockMultiVault internal vault;
    QuestVoteEnforcer internal enforcer;

    address internal enforcerOwner = makeAddr("enforcerOwner");
    address internal admin = makeAddr("questAdmin");
    address internal otherAdmin = makeAddr("otherQuestAdmin");
    address internal stranger = makeAddr("stranger");
    address internal manager = makeAddr("delegationManager");
    address internal otherManager = makeAddr("otherDelegationManager");
    address internal wallet = makeAddr("ownerWallet");
    address internal delegate = makeAddr("delegateWallet");
    /// The owner's delegation manager (spec ADR 0032); `va` is the owner's voting account.
    address internal dm = makeAddr("ownerDelegationManager");
    address internal va;

    uint256 internal constant CURVE_ID = 1;
    uint256 internal constant STAKE = 1e16;
    uint256 internal constant CAP = 1 ether;
    uint64 internal constant OPENS = 3 days;
    uint64 internal constant CLOSES = 1 days;
    uint256 internal constant START = 1_765_152_000;
    uint256 internal constant END = START + 7 days;

    bytes32 internal constant HASH = keccak256("delegation hash");
    bytes32 internal constant LINK = keccak256("the delegate's manager link");
    bytes32 internal constant OTHER_HASH = keccak256("other delegation hash");

    bytes32 internal bestOf = keccak256("best of");
    bytes32 internal collection = keccak256("Intuition.box Quest");
    bytes32 internal startsOn = keccak256("starts_on");
    bytes32 internal endsOn = keccak256("ends_on");
    bytes32 internal quest = keccak256("quest fixture");
    bytes32 internal otherQuest = keccak256("other quest fixture");
    bytes32 internal outsideQuest = keccak256("quest outside the collection");
    bytes32 internal topic = keccak256("topic domain fixture");
    bytes32 internal entryA = keccak256("entry A fixture");
    bytes32 internal entryB = keccak256("entry B fixture");

    bytes32 internal tripleA;
    bytes32 internal tripleB;
    bytes32 internal counterA;

    ModeCode internal singleMode;

    function setUp() public {
        vault = new MockMultiVault();
        enforcer = new QuestVoteEnforcer(_config(), enforcerOwner, _admins1(admin));

        // `quest` and `otherQuest` are in the collection; `outsideQuest` is not. `quest` is also in `topic`.
        vault.setTermCreated(vault.calculateTripleId(quest, bestOf, collection), true);
        vault.setTermCreated(vault.calculateTripleId(otherQuest, bestOf, collection), true);
        vault.setTermCreated(vault.calculateTripleId(quest, bestOf, topic), true);
        tripleA = vault.calculateTripleId(entryA, bestOf, quest);
        tripleB = vault.calculateTripleId(entryB, bestOf, quest);
        counterA = vault.getCounterIdFromTripleId(tripleA);

        _schedule(quest, START, END, admin);
        _schedule(otherQuest, START, END, admin);
        singleMode = ModeLib.encodeSimpleSingle();
        va = enforcer.votingAccountOf(wallet);
    }

    ////////////////////////////// Fixtures //////////////////////////////

    function _config() internal view returns (QuestVoteEnforcer.Config memory) {
        return QuestVoteEnforcer.Config({
            multiVault: IMultiVault(address(vault)),
            collectionId: collection,
            bestOfId: bestOf,
            startsOnId: startsOn,
            endsOnId: endsOn,
            delegateOpens: OPENS,
            delegateCloses: CLOSES
        });
    }

    function _admins1(address a) internal pure returns (address[] memory list) {
        list = new address[](1);
        list[0] = a;
    }

    /// Creates `(questId, predicate, "<timestamp>")` held by `holder` on the default curve.
    function _date(bytes32 questId, bytes32 predicate, uint256 timestamp, address holder) internal {
        bytes memory data = bytes(vm.toString(timestamp));
        bytes32 atom = vault.calculateAtomId(data);
        vault.setTermCreated(atom, true);
        bytes32 triple = vault.calculateTripleId(questId, predicate, atom);
        vault.setTermCreated(triple, true);
        vault.setVaultType(triple, 1);
        vault.setShares(holder, triple, CURVE_ID, 1);
    }

    function _schedule(bytes32 questId, uint256 start, uint256 end, address holder) internal {
        _date(questId, startsOn, start, holder);
        _date(questId, endsOn, end, holder);
    }

    function _terms() internal view returns (bytes memory) {
        return abi.encode(wallet, collection, CAP);
    }

    function _termsWith(bytes32 domainId, uint256 cap) internal view returns (bytes memory) {
        return abi.encode(wallet, domainId, cap);
    }

    /// A manager link's terms (spec ADR 0033): the wallet, the domain, the cap and the owner's
    /// delegation manager.
    function _managerTerms(bytes32 domainId, uint256 cap) internal view returns (bytes memory) {
        return abi.encode(wallet, domainId, cap, dm);
    }

    /// A delegation's terms naming the delegate's manager link (spec ADR 0039).
    function _linkedTerms(bytes32 link) internal view returns (bytes memory) {
        return abi.encode(wallet, collection, CAP, address(0), link);
    }

    function _mockLink(bytes32 link, bool disabled) internal {
        vm.mockCall(manager, abi.encodeCall(IDelegationManager.disabledDelegations, (link)), abi.encode(disabled));
    }

    /// Drives the hook as the DelegationManager does for a manager link: its delegator is `delegator`.
    function _hookLink(bytes memory terms, bytes memory args, bytes memory exec, address delegator, address redeemer)
        internal
    {
        vm.prank(manager);
        enforcer.beforeHook(terms, args, singleMode, exec, HASH, delegator, redeemer);
    }

    function _witness(uint256 timestamp, address holder)
        internal
        pure
        returns (QuestVoteEnforcer.ScheduleWitness memory)
    {
        return QuestVoteEnforcer.ScheduleWitness({timestamp: bytes(vm.toString(timestamp)), admin: holder});
    }

    function _argsFull(
        bytes32 questId,
        bytes32[] memory entries,
        QuestVoteEnforcer.ScheduleWitness memory s,
        QuestVoteEnforcer.ScheduleWitness memory e
    ) internal pure returns (bytes memory) {
        return abi.encode(QuestVoteEnforcer.Args({questId: questId, entryIds: entries, startsOn: s, endsOn: e}));
    }

    function _one(bytes32 entry) internal pure returns (bytes32[] memory entries) {
        entries = new bytes32[](1);
        entries[0] = entry;
    }

    /// Args for one entry of `questId`, with the quest's admin-held schedule.
    function _args(bytes32 questId, bytes32 entry) internal view returns (bytes memory) {
        return _argsFull(questId, _one(entry), _witness(START, admin), _witness(END, admin));
    }

    /// Owner args: no schedule witness at all.
    function _ownerArgs(bytes32 questId, bytes32 entry) internal pure returns (bytes memory) {
        QuestVoteEnforcer.ScheduleWitness memory none;
        return _argsFull(questId, _one(entry), none, none);
    }

    function _argsN(uint256 count) internal view returns (bytes memory) {
        bytes32[] memory entries = new bytes32[](count);
        for (uint256 i; i < count; ++i) {
            entries[i] = entryA;
        }
        return _argsFull(quest, entries, _witness(START, admin), _witness(END, admin));
    }

    function _exec(uint256 value, bytes memory callData) internal view returns (bytes memory) {
        return abi.encodePacked(address(vault), value, callData);
    }

    function _deposit(address receiver, bytes32 termId, uint256 value) internal view returns (bytes memory) {
        return _exec(value, abi.encodeCall(IMultiVault.deposit, (receiver, termId, CURVE_ID, 0)));
    }

    function _depositOn(bytes32 termId, uint256 curveId) internal view returns (bytes memory) {
        return _exec(STAKE, abi.encodeCall(IMultiVault.deposit, (wallet, termId, curveId, 0)));
    }

    function _redeem(address receiver, bytes32 termId) internal view returns (bytes memory) {
        return _exec(0, abi.encodeCall(IMultiVault.redeem, (receiver, termId, CURVE_ID, STAKE, 0)));
    }

    function _batch(bytes4 selector, address receiver, uint256 count) internal view returns (bytes memory) {
        bytes32[] memory termIds = new bytes32[](count);
        uint256[] memory curveIds = new uint256[](count);
        uint256[] memory amounts = new uint256[](count);
        for (uint256 i; i < count; ++i) {
            termIds[i] = tripleA;
            curveIds[i] = CURVE_ID;
            amounts[i] = STAKE;
        }
        uint256 value = selector == IMultiVault.depositBatch.selector ? STAKE * count : 0;
        return _exec(value, abi.encodeWithSelector(selector, receiver, termIds, curveIds, amounts, new uint256[](count)));
    }

    /// A two-term deposit batch on tripleA whose curve array is `curveIds`.
    function _batchCurves(uint256[] memory curveIds) internal view returns (bytes memory) {
        bytes32[] memory termIds = new bytes32[](2);
        termIds[0] = tripleA;
        termIds[1] = tripleA;
        uint256[] memory amounts = new uint256[](2);
        amounts[0] = STAKE;
        amounts[1] = STAKE;
        return _exec(
            2 * STAKE, abi.encodeCall(IMultiVault.depositBatch, (wallet, termIds, curveIds, amounts, new uint256[](2)))
        );
    }

    function _hook(bytes memory terms, bytes memory args, bytes memory exec, address redeemer) internal {
        _hookAs(manager, HASH, terms, args, exec, redeemer);
    }

    function _hookAs(
        address caller,
        bytes32 delegationHash,
        bytes memory terms,
        bytes memory args,
        bytes memory exec,
        address redeemer
    ) internal {
        vm.prank(caller);
        enforcer.beforeHook(terms, args, singleMode, exec, delegationHash, address(0), redeemer);
    }

    function _delegateVote() internal {
        _hook(_terms(), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), delegate);
    }

    function _toWindow() internal {
        vm.warp(START + OPENS);
    }

    ////////////////////////////// Mock fidelity //////////////////////////////

    /// The mock reverts like the real vault on an unknown id (0xbdd4a699, pinned on the fork).
    function test_Mock_GetVaultTypeRevertsLikeTheVaultOnAnUnknownId() public {
        bytes32 unknown = keccak256("never created");
        assertEq(MockMultiVault.MultiVaultCore_TermDoesNotExist.selector, bytes4(0xbdd4a699));
        vm.expectRevert(abi.encodeWithSelector(MockMultiVault.MultiVaultCore_TermDoesNotExist.selector, unknown));
        vault.getVaultType(unknown);
    }

    ////////////////////////////// Constructor //////////////////////////////

    function test_Constructor_SetsImmutablesOwnerAndAdmins() public view {
        assertEq(address(enforcer.MULTI_VAULT()), address(vault));
        assertEq(enforcer.COLLECTION_ID(), collection);
        assertEq(enforcer.BEST_OF_ID(), bestOf);
        assertEq(enforcer.STARTS_ON_ID(), startsOn);
        assertEq(enforcer.ENDS_ON_ID(), endsOn);
        assertEq(enforcer.DELEGATE_OPENS(), OPENS);
        assertEq(enforcer.DELEGATE_CLOSES(), CLOSES);
        assertEq(enforcer.owner(), enforcerOwner);
        assertTrue(enforcer.isAdmin(admin));
        assertFalse(enforcer.isAdmin(otherAdmin));
    }

    function test_Constructor_EmitsAdminSetForEachInitialAdmin() public {
        address[] memory list = new address[](2);
        list[0] = admin;
        list[1] = otherAdmin;
        vm.expectEmit(true, true, true, true);
        emit QuestVoteEnforcer.AdminSet(admin, true);
        vm.expectEmit(true, true, true, true);
        emit QuestVoteEnforcer.AdminSet(otherAdmin, true);
        QuestVoteEnforcer e = new QuestVoteEnforcer(_config(), enforcerOwner, list);
        assertTrue(e.isAdmin(otherAdmin));
    }

    function test_Constructor_AcceptsNoInitialAdmin() public {
        QuestVoteEnforcer e = new QuestVoteEnforcer(_config(), enforcerOwner, new address[](0));
        assertFalse(e.isAdmin(admin));
    }

    function test_RevertWhen_ConstructorVaultIsZero() public {
        QuestVoteEnforcer.Config memory c = _config();
        c.multiVault = IMultiVault(address(0));
        vm.expectRevert(QuestVoteEnforcer.ZeroAddress.selector);
        new QuestVoteEnforcer(c, enforcerOwner, _admins1(admin));
    }

    function test_RevertWhen_ConstructorCollectionIsZero() public {
        QuestVoteEnforcer.Config memory c = _config();
        c.collectionId = bytes32(0);
        vm.expectRevert(QuestVoteEnforcer.ZeroTermId.selector);
        new QuestVoteEnforcer(c, enforcerOwner, _admins1(admin));
    }

    function test_RevertWhen_ConstructorBestOfIsZero() public {
        QuestVoteEnforcer.Config memory c = _config();
        c.bestOfId = bytes32(0);
        vm.expectRevert(QuestVoteEnforcer.ZeroTermId.selector);
        new QuestVoteEnforcer(c, enforcerOwner, _admins1(admin));
    }

    function test_RevertWhen_ConstructorStartsOnIsZero() public {
        QuestVoteEnforcer.Config memory c = _config();
        c.startsOnId = bytes32(0);
        vm.expectRevert(QuestVoteEnforcer.ZeroTermId.selector);
        new QuestVoteEnforcer(c, enforcerOwner, _admins1(admin));
    }

    function test_RevertWhen_ConstructorEndsOnIsZero() public {
        QuestVoteEnforcer.Config memory c = _config();
        c.endsOnId = bytes32(0);
        vm.expectRevert(QuestVoteEnforcer.ZeroTermId.selector);
        new QuestVoteEnforcer(c, enforcerOwner, _admins1(admin));
    }

    function test_RevertWhen_ConstructorOwnerIsZero() public {
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableInvalidOwner.selector, address(0)));
        new QuestVoteEnforcer(_config(), address(0), _admins1(admin));
    }

    function test_RevertWhen_ConstructorHasTooManyAdmins() public {
        uint256 max = enforcer.MAX_INITIAL_ADMINS();
        address[] memory list = new address[](max + 1);
        for (uint256 i; i < list.length; ++i) {
            list[i] = address(uint160(0x1000 + i));
        }
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.TooManyAdmins.selector, max + 1, max));
        new QuestVoteEnforcer(_config(), enforcerOwner, list);
    }

    function test_RevertWhen_ConstructorAdminIsZero() public {
        vm.expectRevert(QuestVoteEnforcer.ZeroAddress.selector);
        new QuestVoteEnforcer(_config(), enforcerOwner, _admins1(address(0)));
    }

    function test_RevertWhen_ConstructorAdminIsListedTwice() public {
        address[] memory list = new address[](2);
        list[0] = admin;
        list[1] = admin;
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.AdminUnchanged.selector, admin, true));
        new QuestVoteEnforcer(_config(), enforcerOwner, list);
    }

    ////////////////////////////// Admin list (ADRs 0005, 0008) //////////////////////////////

    function test_SetAdmin_AddsAndEmits() public {
        vm.expectEmit(true, true, true, true, address(enforcer));
        emit QuestVoteEnforcer.AdminSet(otherAdmin, true);
        vm.prank(enforcerOwner);
        enforcer.setAdmin(otherAdmin, true);
        assertTrue(enforcer.isAdmin(otherAdmin));
    }

    function test_SetAdmin_RemovesAndEmits() public {
        vm.expectEmit(true, true, true, true, address(enforcer));
        emit QuestVoteEnforcer.AdminSet(admin, false);
        vm.prank(enforcerOwner);
        enforcer.setAdmin(admin, false);
        assertFalse(enforcer.isAdmin(admin));
    }

    function test_RevertWhen_SetAdminByNonOwner() public {
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, admin));
        vm.prank(admin);
        enforcer.setAdmin(otherAdmin, true);
    }

    function test_RevertWhen_SetAdminZero() public {
        vm.expectRevert(QuestVoteEnforcer.ZeroAddress.selector);
        vm.prank(enforcerOwner);
        enforcer.setAdmin(address(0), true);
    }

    function test_RevertWhen_SetAdminUnchanged() public {
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.AdminUnchanged.selector, admin, true));
        vm.prank(enforcerOwner);
        enforcer.setAdmin(admin, true);
    }

    function test_RevertWhen_RenounceOwnership() public {
        vm.expectRevert(QuestVoteEnforcer.RenounceDisabled.selector);
        vm.prank(enforcerOwner);
        enforcer.renounceOwnership();
        assertEq(enforcer.owner(), enforcerOwner);
    }

    function test_OwnershipTransfersInTwoSteps() public {
        address next = makeAddr("nextOwner");
        vm.prank(enforcerOwner);
        enforcer.transferOwnership(next);
        assertEq(enforcer.owner(), enforcerOwner);
        vm.prank(next);
        enforcer.acceptOwnership();
        assertEq(enforcer.owner(), next);
        vm.prank(next);
        enforcer.setAdmin(otherAdmin, true);
        assertTrue(enforcer.isAdmin(otherAdmin));
    }

    ////////////////////////////// Decoding //////////////////////////////

    function test_GetTermsInfo_DecodesTerms() public view {
        QuestVoteEnforcer.Terms memory t = enforcer.getTermsInfo(_terms());
        assertEq(t.wallet, wallet);
        assertEq(t.domainId, collection);
        assertEq(t.capPerQuest, CAP);
        assertEq(t.manager, address(0), "a 96-byte link is not a manager link");
    }

    function test_GetTermsInfo_DecodesManagerTerms() public view {
        QuestVoteEnforcer.Terms memory t = enforcer.getTermsInfo(_managerTerms(collection, CAP));
        assertEq(t.wallet, wallet);
        assertEq(t.domainId, collection);
        assertEq(t.capPerQuest, CAP);
        assertEq(t.manager, dm);
    }

    function test_RevertWhen_TermsHaveLengthBetweenTheTwoKinds() public {
        bytes memory terms = abi.encodePacked(_terms(), bytes31(0));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTermsLength.selector, 127));
        enforcer.getTermsInfo(terms);
    }

    function test_RevertWhen_TermsAreLongerThanALinkCheckedDelegation() public {
        bytes memory terms = abi.encodePacked(_linkedTerms(LINK), bytes32(0));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTermsLength.selector, 192));
        enforcer.getTermsInfo(terms);
    }

    function test_RevertWhen_TermsHaveLengthBetweenAManagerLinkAndALinkCheckedDelegation() public {
        bytes memory terms = abi.encodePacked(_managerTerms(collection, CAP), bytes31(0));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTermsLength.selector, 159));
        enforcer.getTermsInfo(terms);
    }

    ////////////////////////////// The delegate's manager link (spec ADR 0039) //////////////////////////////

    function test_DecodesLinkCheckedTerms() public view {
        QuestVoteEnforcer.Terms memory t = enforcer.getTermsInfo(_linkedTerms(LINK));
        assertEq(t.wallet, wallet);
        assertEq(t.domainId, collection);
        assertEq(t.capPerQuest, CAP);
        assertEq(t.manager, address(0));
        assertEq(t.delegateLink, LINK);
    }

    function test_DecodesShorterTermsWithNoDelegateLink() public view {
        assertEq(enforcer.getTermsInfo(_terms()).delegateLink, bytes32(0));
        assertEq(enforcer.getTermsInfo(_managerTerms(collection, CAP)).delegateLink, bytes32(0));
    }

    /// A live delegate link: the delegated vote passes and uses the delegation as before.
    function test_DelegateLink_LiveLetsTheVotePass() public {
        _toWindow();
        _mockLink(LINK, false);
        vm.expectCall(manager, abi.encodeCall(IDelegationManager.disabledDelegations, (LINK)));
        _hook(_linkedTerms(LINK), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), delegate);
        assertTrue(enforcer.isUsed(manager, HASH, quest));
    }

    /// The delegate disabled its manager link: every redemption through this link stops.
    function test_RevertWhen_DelegateLinkIsDisabled() public {
        _toWindow();
        _mockLink(LINK, true);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegateLinkDisabled.selector, LINK));
        _hook(_linkedTerms(LINK), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), delegate);
    }

    /// The check does not depend on who redeems, nor on the window.
    function testFuzz_RevertWhen_DelegateLinkIsDisabled_AnyRedeemer(address redeemer, uint256 at) public {
        vm.warp(bound(at, 1, type(uint64).max));
        _mockLink(LINK, true);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegateLinkDisabled.selector, LINK));
        _hook(_linkedTerms(LINK), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), redeemer);
    }

    /// A zero link checks nothing: the manager is not called (it has no code in this suite).
    function test_DelegateLink_ZeroChecksNothing() public {
        _toWindow();
        _hook(_linkedTerms(bytes32(0)), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), delegate);
        assertTrue(enforcer.isUsed(manager, HASH, quest));
    }

    /// The link is checked on the calling manager: another manager's state does not count.
    function test_DelegateLink_IsReadFromTheCallingManager() public {
        _toWindow();
        _mockLink(LINK, false);
        vm.mockCall(otherManager, abi.encodeCall(IDelegationManager.disabledDelegations, (LINK)), abi.encode(true));
        _hook(_linkedTerms(LINK), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), delegate);
    }

    /// A 160-byte manager link keeps the voting-account check.
    function test_RevertWhen_LinkedManagerLinkIsNotFromTheVotingAccount() public {
        _mockLink(LINK, false);
        bytes memory terms = abi.encode(wallet, collection, CAP, dm, LINK);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.ManagerLinkNotFromVotingAccount.selector, dm, va));
        _hookLink(terms, _args(quest, entryA), _deposit(wallet, tripleA, STAKE), dm, dm);
    }

    /// A 160-byte manager link with a live or a zero delegate link is an own vote as at 128 bytes:
    /// no window, no cap, no flag.
    function test_LinkedManagerLink_OwnVotePassesWithALiveOrZeroLink() public {
        vm.warp(1);
        _mockLink(LINK, false);
        bytes memory live = abi.encode(wallet, collection, CAP, dm, LINK);
        bytes memory zero = abi.encode(wallet, collection, CAP, dm, bytes32(0));
        _hookLink(live, _args(quest, entryA), _deposit(wallet, tripleA, CAP + 1), va, dm);
        _hookLink(zero, _args(quest, entryA), _deposit(wallet, tripleA, CAP + 1), va, dm);
        assertFalse(enforcer.isUsed(manager, HASH, quest));
    }

    /// A manager link may carry a delegate link too; a disabled one stops the own vote.
    function test_RevertWhen_ManagerLinkCarriesADisabledDelegateLink() public {
        _mockLink(LINK, true);
        bytes memory terms = abi.encode(wallet, collection, CAP, dm, LINK);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegateLinkDisabled.selector, LINK));
        _hookLink(terms, _args(quest, entryA), _deposit(wallet, tripleA, STAKE), va, dm);
    }

    function test_RevertWhen_ManagerTermsNameNoManager() public {
        bytes memory terms = abi.encode(wallet, collection, CAP, address(0));
        vm.expectRevert(QuestVoteEnforcer.ZeroAddress.selector);
        enforcer.getTermsInfo(terms);
    }

    function test_RevertWhen_TermsHaveTheWrongLength() public {
        bytes memory terms = abi.encode(wallet, collection);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTermsLength.selector, 64));
        enforcer.getTermsInfo(terms);
    }

    function test_GetArgsInfo_DecodesArgs() public view {
        QuestVoteEnforcer.Args memory a = enforcer.getArgsInfo(_args(quest, entryA));
        assertEq(a.questId, quest);
        assertEq(a.entryIds.length, 1);
        assertEq(a.entryIds[0], entryA);
        assertEq(a.startsOn.timestamp, bytes(vm.toString(START)));
        assertEq(a.startsOn.admin, admin);
        assertEq(a.endsOn.timestamp, bytes(vm.toString(END)));
        assertEq(a.endsOn.admin, admin);
    }

    ////////////////////////////// Timestamp parsing (ADRs 0002, 0008) //////////////////////////////

    function test_ParseTimestamp_ReadsTheAppFormat() public view {
        assertEq(enforcer.parseTimestamp(bytes("1765152000")), 1_765_152_000);
        assertEq(enforcer.parseTimestamp(bytes("0")), 0);
        assertEq(enforcer.parseTimestamp(bytes("999999999999")), 999_999_999_999);
    }

    function testFuzz_ParseTimestamp_RoundTripsEveryDecimal(uint256 value) public view {
        value = bound(value, 0, 999_999_999_999);
        assertEq(enforcer.parseTimestamp(bytes(vm.toString(value))), value);
    }

    function test_RevertWhen_TimestampIsEmpty() public {
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTimestamp.selector, bytes("")));
        enforcer.parseTimestamp(bytes(""));
    }

    function test_RevertWhen_TimestampIsTooLong() public {
        bytes memory data = bytes("1000000000000");
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTimestamp.selector, data));
        enforcer.parseTimestamp(data);
    }

    function test_RevertWhen_TimestampIsAnIpfsDate() public {
        bytes memory data = bytes("ipfs://bafkreia5pxdiyuoulazen3inje7h75qgtkdmrr4dny653bujkmz7vwbbna");
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTimestamp.selector, data));
        enforcer.parseTimestamp(data);
    }

    function test_RevertWhen_TimestampIsAnIsoDate() public {
        bytes memory data = bytes("2026-12-08");
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTimestamp.selector, data));
        enforcer.parseTimestamp(data);
    }

    /// Any byte outside '0'-'9', anywhere in an otherwise valid text, is refused. The bad byte
    /// is drawn from the 246 non-digits directly (no `assume`).
    function testFuzz_RevertWhen_TimestampHasANonDigit(uint8 position, uint8 badSeed) public {
        uint256 index = bound(badSeed, 0, 245);
        bytes1 bad = bytes1(uint8(index < 0x30 ? index : index + 10));
        bytes memory data = bytes("1765152000");
        data[bound(position, 0, data.length - 1)] = bad;
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTimestamp.selector, data));
        enforcer.parseTimestamp(data);
    }

    /// Exhaustive: each of the 246 non-digit bytes is refused, alone and after a valid digit.
    function test_ParseTimestamp_RejectsEachOfThe246NonDigits() public {
        uint256 rejected;
        for (uint256 b; b < 256; ++b) {
            if (b >= 0x30 && b <= 0x39) continue;
            bytes memory alone = abi.encodePacked(bytes1(uint8(b)));
            bytes memory trailing = abi.encodePacked("1", bytes1(uint8(b)));
            vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTimestamp.selector, alone));
            enforcer.parseTimestamp(alone);
            vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTimestamp.selector, trailing));
            enforcer.parseTimestamp(trailing);
            ++rejected;
        }
        assertEq(rejected, 246);
    }

    /// Oracle: every string of 1 to 12 digits, leading zeros included, parses to what Foundry's
    /// independent decimal parser (`vm.parseUint`) reads, and stays below 10^length (the
    /// overflow bound: at most 10^12 - 1).
    function testFuzz_ParseTimestamp_MatchesTheDecimalOracle(uint256 lengthSeed, uint256 digitsSeed) public view {
        uint256 length = bound(lengthSeed, 1, 12);
        bytes memory data = new bytes(length);
        for (uint256 i; i < length; ++i) {
            data[i] = bytes1(uint8(0x30 + uint256(keccak256(abi.encode(digitsSeed, i))) % 10));
        }
        uint256 parsed = enforcer.parseTimestamp(data);
        assertEq(parsed, vm.parseUint(string(data)), "differs from the oracle");
        assertLt(parsed, 10 ** length, "above the length bound");
    }

    /// Totality on arbitrary bytes: the parser either returns the oracle's value for a 1-12
    /// digit text, or reverts with exactly `InvalidTimestamp(data)`; never another error.
    function testFuzz_ParseTimestamp_IsTotalOnArbitraryBytes(bytes memory data) public view {
        bool wellFormed = data.length >= 1 && data.length <= 12;
        for (uint256 i; wellFormed && i < data.length; ++i) {
            wellFormed = data[i] >= 0x30 && data[i] <= 0x39;
        }
        try enforcer.parseTimestamp(data) returns (uint256 parsed) {
            assertTrue(wellFormed, "accepted a malformed text");
            assertEq(parsed, vm.parseUint(string(data)));
        } catch (bytes memory reason) {
            assertFalse(wellFormed, "refused a well-formed text");
            assertEq(reason, abi.encodeWithSelector(QuestVoteEnforcer.InvalidTimestamp.selector, data));
        }
    }

    /// Any all-digit text longer than 12 bytes is refused: the length bound, not the digit check.
    function testFuzz_RevertWhen_TimestampIsLongerThanTheBound(uint256 extra) public {
        uint256 length = bound(extra, 13, 80);
        bytes memory data = new bytes(length);
        for (uint256 i; i < length; ++i) {
            data[i] = "9";
        }
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTimestamp.selector, data));
        enforcer.parseTimestamp(data);
    }

    ////////////////////////////// Check 1: the execution //////////////////////////////

    function test_RevertWhen_ModeIsBatch() public {
        ModeCode mode = ModeLib.encode(CALLTYPE_BATCH, EXECTYPE_DEFAULT, MODE_DEFAULT, ModePayload.wrap(0x00));
        bytes memory terms = _terms();
        bytes memory args = _ownerArgs(quest, entryA);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidExecutionMode.selector, mode));
        vm.prank(manager);
        enforcer.beforeHook(terms, args, mode, exec, HASH, address(0), wallet);
    }

    function test_RevertWhen_ModeIsTry() public {
        ModeCode mode = ModeLib.encode(CALLTYPE_SINGLE, EXECTYPE_TRY, MODE_DEFAULT, ModePayload.wrap(0x00));
        bytes memory terms = _terms();
        bytes memory args = _ownerArgs(quest, entryA);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidExecutionMode.selector, mode));
        vm.prank(manager);
        enforcer.beforeHook(terms, args, mode, exec, HASH, address(0), wallet);
    }

    function test_RevertWhen_TargetIsNotTheVault() public {
        address other = makeAddr("otherTarget");
        bytes memory exec =
            abi.encodePacked(other, STAKE, abi.encodeCall(IMultiVault.deposit, (wallet, tripleA, CURVE_ID, 0)));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTarget.selector, other));
        _hook(_terms(), _ownerArgs(quest, entryA), exec, wallet);
    }

    function test_RevertWhen_MethodIsNotAVote() public {
        bytes memory exec = _exec(0, abi.encodeCall(IMultiVault.approve, (delegate, 3)));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidMethod.selector, IMultiVault.approve.selector));
        _hook(_terms(), _ownerArgs(quest, entryA), exec, wallet);
    }

    function test_RevertWhen_DepositReceiverIsNotTheWallet() public {
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidReceiver.selector, delegate, wallet));
        _hook(_terms(), _ownerArgs(quest, entryA), _deposit(delegate, tripleA, STAKE), wallet);
    }

    function test_RevertWhen_RedeemReceiverIsNotTheWallet() public {
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidReceiver.selector, delegate, wallet));
        _hook(_terms(), _ownerArgs(quest, entryA), _redeem(delegate, tripleA), wallet);
    }

    function test_RevertWhen_BatchReceiverIsNotTheWallet() public {
        bytes memory exec = _batch(IMultiVault.depositBatch.selector, delegate, 1);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidReceiver.selector, delegate, wallet));
        _hook(_terms(), _ownerArgs(quest, entryA), exec, wallet);
    }

    function test_RevertWhen_BatchIsEmpty() public {
        bytes memory exec = _batch(IMultiVault.depositBatch.selector, wallet, 0);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.TermCountOutOfRange.selector, 0));
        _hook(_terms(), _argsN(0), exec, wallet);
    }

    function testFuzz_RevertWhen_BatchHasMoreThan32Terms(uint256 count) public {
        count = bound(count, 33, 64);
        bytes memory exec = _batch(IMultiVault.depositBatch.selector, wallet, count);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.TermCountOutOfRange.selector, count));
        _hook(_terms(), _argsN(count), exec, wallet);
    }

    function test_Owner_BatchOf32TermsPasses() public {
        _hook(_terms(), _argsN(32), _batch(IMultiVault.depositBatch.selector, wallet, 32), wallet);
    }

    function test_RevertWhen_ArgsNameFewerEntriesThanTermIds() public {
        bytes memory exec = _batch(IMultiVault.depositBatch.selector, wallet, 2);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.ArgsLengthMismatch.selector, 1, 2));
        _hook(_terms(), _ownerArgs(quest, entryA), exec, wallet);
    }

    ////////////////////////////// Check 2: entries //////////////////////////////

    function test_Owner_CounterTriplePasses() public {
        _hook(_terms(), _ownerArgs(quest, entryA), _deposit(wallet, counterA, STAKE), wallet);
    }

    function test_RevertWhen_TermIsNotTheEntryTriple() public {
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotAQuestEntry.selector, tripleB, entryA, quest));
        _hook(_terms(), _ownerArgs(quest, entryA), _deposit(wallet, tripleB, STAKE), wallet);
    }

    function testFuzz_RevertWhen_TermIsArbitrary(bytes32 termId) public {
        vm.assume(termId != tripleA && termId != counterA);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotAQuestEntry.selector, termId, entryA, quest));
        _hook(_terms(), _ownerArgs(quest, entryA), _deposit(wallet, termId, STAKE), wallet);
    }

    ////////////////////////////// Check 3: collection and domain (ADRs 0004, 0008) //////////////////////////////

    function test_RevertWhen_QuestIsNotInTheCollection() public {
        bytes32 term = vault.calculateTripleId(entryA, bestOf, outsideQuest);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.QuestNotInCollection.selector, outsideQuest));
        _hook(_termsWith(outsideQuest, CAP), _ownerArgs(outsideQuest, entryA), _deposit(wallet, term, STAKE), wallet);
    }

    function test_Owner_DomainEqualToTheQuestPasses() public {
        _hook(_termsWith(quest, CAP), _ownerArgs(quest, entryA), _deposit(wallet, tripleA, STAKE), wallet);
    }

    /// Depth 2 and below are not open yet (ADR 0031): a domain other than the collection or the
    /// quest is refused even when `(quest, best of, domain)` exists.
    function test_RevertWhen_DomainIsATopicHoldingTheQuest() public {
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.QuestNotInDomain.selector, quest, topic));
        _hook(_termsWith(topic, CAP), _ownerArgs(quest, entryA), _deposit(wallet, tripleA, STAKE), wallet);
    }

    function test_RevertWhen_QuestIsOutsideTheDomain() public {
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.QuestNotInDomain.selector, quest, otherQuest));
        _hook(_termsWith(otherQuest, CAP), _ownerArgs(quest, entryA), _deposit(wallet, tripleA, STAKE), wallet);
    }

    ////////////////////////////// Check 4: the owner //////////////////////////////

    /// The owner passes with no schedule, before any window, above the cap, on another curve, and
    /// leaves no use flag and no event (ADR 0005 check 4).
    function test_Owner_DepositsWithNoScheduleNoCapNoCurveAndNoFlag() public {
        vm.warp(START - 10 days);
        vm.recordLogs();
        _hook(_terms(), _ownerArgs(quest, entryA), _exec(CAP * 5, abi.encodeCall(IMultiVault.deposit, (wallet, tripleA, 7, 0))), wallet);
        assertEq(vm.getRecordedLogs().length, 0, "owner path emitted");
        assertFalse(enforcer.isUsed(manager, HASH, quest));
    }

    function test_Owner_RedeemsAndRedeemsInBatch() public {
        _hook(_terms(), _ownerArgs(quest, entryA), _redeem(wallet, tripleA), wallet);
        _hook(_terms(), _argsN(3), _batch(IMultiVault.redeemBatch.selector, wallet, 3), wallet);
    }

    function test_Owner_VotesAgainAfterADelegateUsedTheDelegation() public {
        _toWindow();
        _delegateVote();
        _hook(_terms(), _ownerArgs(quest, entryB), _deposit(wallet, tripleB, STAKE), wallet);
        _hook(_terms(), _ownerArgs(quest, entryA), _redeem(wallet, tripleA), wallet);
    }

    ////////////////////////////// Check 5: delegated, deposit only, curve, cap //////////////////////////////

    function test_Delegate_VotesInTheWindowAndUsesTheDelegation() public {
        _toWindow();
        vm.expectEmit(true, true, true, true, address(enforcer));
        emit QuestVoteEnforcer.DelegationUsed(manager, HASH, quest, wallet, delegate);
        _delegateVote();
        assertTrue(enforcer.isUsed(manager, HASH, quest));
        assertFalse(enforcer.isUsed(manager, HASH, otherQuest));
        assertFalse(enforcer.isUsed(otherManager, HASH, quest));
    }

    function test_Delegate_DepositsInBatchWithASplit() public {
        _toWindow();
        bytes32[] memory termIds = new bytes32[](2);
        termIds[0] = tripleA;
        termIds[1] = vault.getCounterIdFromTripleId(tripleB);
        uint256[] memory curveIds = new uint256[](2);
        curveIds[0] = CURVE_ID;
        curveIds[1] = CURVE_ID;
        uint256[] memory amounts = new uint256[](2);
        amounts[0] = 0.6 ether;
        amounts[1] = 0.4 ether;
        bytes memory exec =
            _exec(CAP, abi.encodeCall(IMultiVault.depositBatch, (wallet, termIds, curveIds, amounts, new uint256[](2))));
        bytes32[] memory entries = new bytes32[](2);
        entries[0] = entryA;
        entries[1] = entryB;
        _hook(_terms(), _argsFull(quest, entries, _witness(START, admin), _witness(END, admin)), exec, delegate);
        assertTrue(enforcer.isUsed(manager, HASH, quest));
    }

    function test_RevertWhen_DelegateRedeems() public {
        _toWindow();
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegateCannotRedeem.selector, delegate, wallet));
        _hook(_terms(), _args(quest, entryA), _redeem(wallet, tripleA), delegate);
    }

    function test_RevertWhen_DelegateRedeemsInBatch() public {
        _toWindow();
        bytes memory exec = _batch(IMultiVault.redeemBatch.selector, wallet, 1);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegateCannotRedeem.selector, delegate, wallet));
        _hook(_terms(), _args(quest, entryA), exec, delegate);
    }

    function test_RevertWhen_DelegateDepositsOnAnotherCurve() public {
        _toWindow();
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CurveNotDefault.selector, 2, CURVE_ID));
        _hook(_terms(), _args(quest, entryA), _depositOn(tripleA, 2), delegate);
    }

    function test_RevertWhen_DelegateBatchHasANonDefaultCurve() public {
        _toWindow();
        uint256[] memory curveIds = new uint256[](2);
        curveIds[0] = CURVE_ID;
        curveIds[1] = 2;
        bytes32[] memory entries = new bytes32[](2);
        entries[0] = entryA;
        entries[1] = entryA;
        bytes memory args = _argsFull(quest, entries, _witness(START, admin), _witness(END, admin));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CurveNotDefault.selector, 2, CURVE_ID));
        _hook(_terms(), args, _batchCurves(curveIds), delegate);
    }

    function test_RevertWhen_DelegateBatchHasFewerCurvesThanTerms() public {
        _toWindow();
        uint256[] memory curveIds = new uint256[](1);
        curveIds[0] = CURVE_ID;
        bytes32[] memory entries = new bytes32[](2);
        entries[0] = entryA;
        entries[1] = entryA;
        bytes memory args = _argsFull(quest, entries, _witness(START, admin), _witness(END, admin));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CurveCountMismatch.selector, 1, 2));
        _hook(_terms(), args, _batchCurves(curveIds), delegate);
    }

    /// The default curve is read live: a governance change applies to the next vote.
    function test_Delegate_FollowsALiveDefaultCurveChange() public {
        _toWindow();
        vault.setDefaultCurveId(2);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CurveNotDefault.selector, CURVE_ID, 2));
        _hook(_terms(), _args(quest, entryA), exec, delegate);
    }

    function test_Delegate_DepositsExactlyTheCap() public {
        _toWindow();
        _hook(_terms(), _args(quest, entryA), _deposit(wallet, tripleA, CAP), delegate);
    }

    function testFuzz_RevertWhen_DelegateDepositsAboveTheCap(uint256 value) public {
        value = bound(value, CAP + 1, type(uint256).max);
        _toWindow();
        bytes memory exec = _deposit(wallet, tripleA, value);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CapExceeded.selector, value, CAP));
        _hook(_terms(), _args(quest, entryA), exec, delegate);
    }

    function testFuzz_Delegate_DepositsUpToTheCap(uint256 value) public {
        value = bound(value, 0, CAP);
        _toWindow();
        _hook(_terms(), _args(quest, entryA), _deposit(wallet, tripleA, value), delegate);
        assertTrue(enforcer.isUsed(manager, HASH, quest));
    }

    ////////////////////////////// Check 5: delegated, the schedule (ADR 0002) //////////////////////////////

    function test_RevertWhen_StartsOnTimestampIsNotDecimal() public {
        _toWindow();
        QuestVoteEnforcer.ScheduleWitness memory bad =
            QuestVoteEnforcer.ScheduleWitness({timestamp: bytes("2026-12-08"), admin: admin});
        bytes memory args = _argsFull(quest, _one(entryA), bad, _witness(END, admin));
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTimestamp.selector, bytes("2026-12-08")));
        _hook(_terms(), args, exec, delegate);
    }

    function test_RevertWhen_DelegateGivesNoSchedule() public {
        _toWindow();
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTimestamp.selector, bytes("")));
        _hook(_terms(), _ownerArgs(quest, entryA), exec, delegate);
    }

    function test_RevertWhen_TimestampAtomDoesNotExist() public {
        _toWindow();
        uint256 other = START - 1;
        bytes32 atom = vault.calculateAtomId(bytes(vm.toString(other)));
        bytes memory args = _argsFull(quest, _one(entryA), _witness(other, admin), _witness(END, admin));
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.ScheduleAtomMissing.selector, atom));
        _hook(_terms(), args, exec, delegate);
    }

    /// The timestamp atom exists but no `(quest, starts_on, atom)` triple was created.
    function test_RevertWhen_StartsOnTripleDoesNotExist() public {
        _toWindow();
        uint256 other = START - 1;
        bytes32 atom = vault.calculateAtomId(bytes(vm.toString(other)));
        vault.setTermCreated(atom, true);
        bytes memory args = _argsFull(quest, _one(entryA), _witness(other, admin), _witness(END, admin));
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.ScheduleTripleMissing.selector, quest, startsOn, atom)
        );
        _hook(_terms(), args, exec, delegate);
    }

    /// The witness for ends_on is checked against the `ends_on` predicate, not `starts_on`: the
    /// start date's atom passed as the end is refused.
    function test_RevertWhen_EndsOnWitnessIsTheStartDate() public {
        _toWindow();
        bytes32 atom = vault.calculateAtomId(bytes(vm.toString(START)));
        bytes memory args = _argsFull(quest, _one(entryA), _witness(START, admin), _witness(START, admin));
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.ScheduleTripleMissing.selector, quest, endsOn, atom));
        _hook(_terms(), args, exec, delegate);
    }

    /// Another quest's schedule cannot be borrowed: the triple is recomputed from the args' quest.
    function test_RevertWhen_ScheduleBelongsToAnotherQuest() public {
        _toWindow();
        uint256 otherStart = START - 2 days;
        _date(otherQuest, startsOn, otherStart, admin);
        bytes32 atom = vault.calculateAtomId(bytes(vm.toString(otherStart)));
        bytes memory args = _argsFull(quest, _one(entryA), _witness(otherStart, admin), _witness(END, admin));
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.ScheduleTripleMissing.selector, quest, startsOn, atom)
        );
        _hook(_terms(), args, exec, delegate);
    }

    /// Defense in depth (SECURITY_REVIEW.md): a vault reporting the recomputed id as a counter-triple is refused.
    function test_RevertWhen_ScheduleTripleIsNotPositive() public {
        _toWindow();
        bytes32 atom = vault.calculateAtomId(bytes(vm.toString(START)));
        bytes32 triple = vault.calculateTripleId(quest, startsOn, atom);
        vault.setVaultType(triple, 2);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.ScheduleTripleNotPositive.selector, triple));
        _hook(_terms(), _args(quest, entryA), exec, delegate);
    }

    function test_RevertWhen_ScheduleHolderIsNotAListedAdmin() public {
        _toWindow();
        _schedule(quest, START, END, stranger);
        bytes memory args = _argsFull(quest, _one(entryA), _witness(START, stranger), _witness(END, admin));
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotAnAdmin.selector, stranger));
        _hook(_terms(), args, exec, delegate);
    }

    function test_RevertWhen_EndsOnHolderIsNotAListedAdmin() public {
        _toWindow();
        bytes memory args = _argsFull(quest, _one(entryA), _witness(START, admin), _witness(END, stranger));
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotAnAdmin.selector, stranger));
        _hook(_terms(), args, exec, delegate);
    }

    /// A listed admin who holds no shares on the triple does not make it count.
    function test_RevertWhen_ListedAdminHoldsNoShares() public {
        _toWindow();
        vm.prank(enforcerOwner);
        enforcer.setAdmin(otherAdmin, true);
        bytes32 triple = vault.calculateTripleId(quest, startsOn, vault.calculateAtomId(bytes(vm.toString(START))));
        bytes memory args = _argsFull(quest, _one(entryA), _witness(START, otherAdmin), _witness(END, admin));
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.ScheduleNotHeld.selector, triple, otherAdmin));
        _hook(_terms(), args, exec, delegate);
    }

    /// Shares on a non-default curve do not count (SECURITY_REVIEW.md).
    function test_RevertWhen_AdminHoldsSharesOnAnotherCurveOnly() public {
        _toWindow();
        bytes32 triple = vault.calculateTripleId(quest, startsOn, vault.calculateAtomId(bytes(vm.toString(START))));
        vault.setShares(admin, triple, CURVE_ID, 0);
        vault.setShares(admin, triple, 2, 1 ether);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.ScheduleNotHeld.selector, triple, admin));
        _hook(_terms(), _args(quest, entryA), exec, delegate);
    }

    /// Removing an admin withdraws the authority of the schedules it holds, live.
    function test_RevertWhen_ScheduleAdminWasRemoved() public {
        _toWindow();
        vm.prank(enforcerOwner);
        enforcer.setAdmin(admin, false);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotAnAdmin.selector, admin));
        _hook(_terms(), _args(quest, entryA), exec, delegate);
    }

    ////////////////////////////// Check 5: delegated, the window //////////////////////////////

    function test_Delegate_VotesAtTheOpening() public {
        vm.warp(START + OPENS);
        _delegateVote();
    }

    function test_Delegate_VotesAtTheClosing() public {
        vm.warp(END - CLOSES);
        _delegateVote();
    }

    function test_RevertWhen_DelegateVotesOneSecondBeforeTheOpening() public {
        vm.warp(START + OPENS - 1);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.OutsideDelegationWindow.selector, quest, START, END, START + OPENS - 1)
        );
        _hook(_terms(), _args(quest, entryA), exec, delegate);
    }

    function test_RevertWhen_DelegateVotesOneSecondAfterTheClosing() public {
        vm.warp(END - CLOSES + 1);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.OutsideDelegationWindow.selector, quest, START, END, END - CLOSES + 1)
        );
        _hook(_terms(), _args(quest, entryA), exec, delegate);
    }

    /// An end earlier than DELEGATE_CLOSES reverts with the window error, never an underflow panic.
    function test_RevertWhen_EndIsBeforeTheClosingOffset() public {
        bytes32 early = keccak256("early quest");
        vault.setTermCreated(vault.calculateTripleId(early, bestOf, collection), true);
        bytes32 term = vault.calculateTripleId(entryA, bestOf, early);
        _schedule(early, 0, CLOSES - 1, admin);
        vm.warp(OPENS);
        bytes memory args = _argsFull(early, _one(entryA), _witness(0, admin), _witness(CLOSES - 1, admin));
        bytes memory exec = _deposit(wallet, term, STAKE);
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.OutsideDelegationWindow.selector, early, 0, CLOSES - 1, OPENS)
        );
        _hook(_terms(), args, exec, delegate);
    }

    /// The window is exactly `[start + DELEGATE_OPENS, end - DELEGATE_CLOSES]`.
    function testFuzz_Delegate_WindowEdges(uint256 timestamp) public {
        timestamp = bound(timestamp, START - 1 days, END + 1 days);
        vm.warp(timestamp);
        bool inside = timestamp >= START + OPENS && timestamp <= END - CLOSES;
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        bytes memory args = _args(quest, entryA);
        if (!inside) {
            vm.expectRevert(
                abi.encodeWithSelector(QuestVoteEnforcer.OutsideDelegationWindow.selector, quest, START, END, timestamp)
            );
        }
        _hook(_terms(), args, exec, delegate);
        assertEq(enforcer.isUsed(manager, HASH, quest), inside);
    }

    ////////////////////////////// Window properties //////////////////////////////

    /// Distinct delegation hash per probe, so a probe never meets an earlier probe's use flag.
    uint256 internal _windowCalls;

    /// Schedules a fresh quest of the collection with `[start, end]` held by the admin.
    function _freshQuest(uint256 start, uint256 end) internal returns (bytes32 q, bytes32 term) {
        q = keccak256(abi.encode("window quest", start, end));
        vault.setTermCreated(vault.calculateTripleId(q, bestOf, collection), true);
        term = vault.calculateTripleId(entryA, bestOf, q);
        _schedule(q, start, end, admin);
    }

    /// Runs one delegated deposit at `t` under a fresh delegation hash. True when accepted; any
    /// refusal must be exactly the window error (never a panic or another check).
    function _accepts(bytes32 q, bytes32 term, uint256 start, uint256 end, uint256 t) internal returns (bool) {
        vm.warp(t);
        bytes memory args = _argsFull(q, _one(entryA), _witness(start, admin), _witness(end, admin));
        bytes memory exec = _deposit(wallet, term, STAKE);
        bytes32 hash = keccak256(abi.encode("window hash", ++_windowCalls));
        vm.prank(manager);
        try enforcer.beforeHook(_terms(), args, singleMode, exec, hash, address(0), delegate) {
            return true;
        } catch (bytes memory reason) {
            assertEq(
                reason, abi.encodeWithSelector(QuestVoteEnforcer.OutsideDelegationWindow.selector, q, start, end, t)
            );
            return false;
        }
    }

    /// For any schedule (empty windows and ends earlier than DELEGATE_CLOSES included) and any
    /// time, a delegate is accepted exactly when `start + DELEGATE_OPENS <= t <= end - DELEGATE_CLOSES`
    /// (ADR 0005), written here with the subtraction moved, on purpose, to the other side.
    function testFuzz_Window_AcceptsExactlyTheSpecInterval(uint256 start, uint256 duration, uint256 t) public {
        start = bound(start, 0, 99_999_999_999);
        uint256 end = start + bound(duration, 0, 60 days);
        t = bound(t, start > 5 days ? start - 5 days : 0, end + 5 days);
        (bytes32 q, bytes32 term) = _freshQuest(start, end);
        bool inside = t >= start + OPENS && (end >= CLOSES && t <= end - CLOSES);
        assertEq(_accepts(q, term, start, end, t), inside);
    }

    /// No off-by-one at either edge: for any schedule with a non-empty window, the opening and the
    /// closing second are accepted and the seconds just outside are refused.
    function testFuzz_Window_BothEdgesAreInclusive(uint256 start, uint256 duration) public {
        start = bound(start, 1, 99_999_999_999);
        uint256 end = start + OPENS + CLOSES + bound(duration, 0, 60 days);
        (bytes32 q, bytes32 term) = _freshQuest(start, end);
        assertFalse(_accepts(q, term, start, end, start + OPENS - 1), "accepted before the opening");
        assertTrue(_accepts(q, term, start, end, start + OPENS), "refused the opening second");
        assertTrue(_accepts(q, term, start, end, end - CLOSES), "refused the closing second");
        assertFalse(_accepts(q, term, start, end, end - CLOSES + 1), "accepted after the closing");
    }

    /// The accepted times form one interval: between two accepted times, every time is accepted
    /// (the edges are monotonic: no hole, no second window).
    function testFuzz_Window_IsAnInterval(uint256 a, uint256 b, uint256 c) public {
        (bytes32 q, bytes32 term) = _freshQuest(START, END);
        uint256 lo = bound(a, START - 1 days, END + 1 days);
        uint256 hi = bound(b, lo, END + 1 days);
        uint256 mid = bound(c, lo, hi);
        bool loIn = _accepts(q, term, START, END, lo);
        bool hiIn = _accepts(q, term, START, END, hi);
        bool midIn = _accepts(q, term, START, END, mid);
        if (loIn && hiIn) assertTrue(midIn, "hole inside the window");
    }

    /// Translation: moving the whole schedule later by `shift` moves the accepted times by
    /// exactly `shift` (each edge follows its own date, monotonically).
    function testFuzz_Window_MovesWithTheSchedule(uint256 shift, uint256 t) public {
        shift = bound(shift, 1, 10 days);
        t = bound(t, START - 1 days, END + 1 days);
        (bytes32 q1, bytes32 term1) = _freshQuest(START, END);
        (bytes32 q2, bytes32 term2) = _freshQuest(START + shift, END + shift);
        assertEq(_accepts(q2, term2, START + shift, END + shift, t + shift), _accepts(q1, term1, START, END, t));
    }

    ////////////////////////////// Check 5: once per quest (ADR 0004) //////////////////////////////

    function test_RevertWhen_DelegationIsUsedTwiceOnAQuest() public {
        _toWindow();
        _delegateVote();
        bytes memory exec = _deposit(wallet, tripleB, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationAlreadyUsed.selector, HASH, quest));
        _hook(_terms(), _args(quest, entryB), exec, delegate);
    }

    /// Whoever redeems through the same link (a sub-delegate through a relay) meets the same flag.
    function test_RevertWhen_AnotherRedeemerUsesTheSameDelegationOnTheQuest() public {
        _toWindow();
        _delegateVote();
        bytes memory exec = _deposit(wallet, tripleB, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationAlreadyUsed.selector, HASH, quest));
        _hook(_terms(), _args(quest, entryB), exec, makeAddr("subDelegate"));
    }

    function test_Delegate_UsesTheSameDelegationOnAnotherQuest() public {
        _toWindow();
        _delegateVote();
        bytes32 term = vault.calculateTripleId(entryA, bestOf, otherQuest);
        _hook(_terms(), _args(otherQuest, entryA), _deposit(wallet, term, STAKE), delegate);
        assertTrue(enforcer.isUsed(manager, HASH, otherQuest));
    }

    function test_Delegate_AnotherDelegationOfTheSameWalletIsIndependent() public {
        _toWindow();
        _delegateVote();
        _hookAs(manager, OTHER_HASH, _terms(), _args(quest, entryB), _deposit(wallet, tripleB, STAKE), delegate);
        assertTrue(enforcer.isUsed(manager, OTHER_HASH, quest));
    }

    /// Flags are namespaced by the calling manager: a caller other than the DelegationManager
    /// writes only its own namespace.
    function test_Delegate_FlagsAreNamespacedByManager() public {
        _toWindow();
        _hookAs(stranger, HASH, _terms(), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), delegate);
        assertTrue(enforcer.isUsed(stranger, HASH, quest));
        assertFalse(enforcer.isUsed(manager, HASH, quest));
        _delegateVote();
    }

    ////////////////////////////// Domain on the delegated path //////////////////////////////

    function test_Delegate_DomainEqualToTheQuestPasses() public {
        _toWindow();
        _hook(_termsWith(quest, CAP), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), delegate);
    }

    function test_RevertWhen_DelegateVotesOutsideTheDomain() public {
        _toWindow();
        bytes32 term = vault.calculateTripleId(entryA, bestOf, otherQuest);
        bytes memory exec = _deposit(wallet, term, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.QuestNotInDomain.selector, otherQuest, quest));
        _hook(_termsWith(quest, CAP), _args(otherQuest, entryA), exec, delegate);
    }

    /// The domain escape (ADR 0031): anyone can create `(otherQuest, best of, quest)`; a delegation
    /// scoped to `quest` (depth 1) still refuses a vote on `otherQuest`.
    function test_RevertWhen_DelegateLinksAnotherQuestUnderTheDomain() public {
        _toWindow();
        vault.setTermCreated(vault.calculateTripleId(otherQuest, bestOf, quest), true);
        bytes32 term = vault.calculateTripleId(entryA, bestOf, otherQuest);
        bytes memory exec = _deposit(wallet, term, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.QuestNotInDomain.selector, otherQuest, quest));
        _hook(_termsWith(quest, CAP), _args(otherQuest, entryA), exec, delegate);
    }


    ////////////////////////////// The voting account (spec ADR 0033) //////////////////////////////

    /// The address the Smart Accounts Kit derives (`getCounterfactualAccountData`, Hybrid, salt
    /// `0x`, the canonical SimpleFactory and HybridDeleGatorImpl), computed by the SDK on 2026-12-08.
    function test_VotingAccountOf_MatchesTheSmartAccountsKit() public view {
        assertEq(
            enforcer.votingAccountOf(0x1111111111111111111111111111111111111111),
            0x13eFc9C5c3B853C894802Cf71B658ec586D2d909
        );
        assertEq(
            enforcer.votingAccountOf(0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74),
            0xb6387Fa120e00122ae0A861D85bdfcE8FF933f96
        );
    }

    /// The init code is what the SimpleFactory deploys at `votingAccountOf` with salt `0x`.
    function testFuzz_VotingAccountInitCode_DeploysAtVotingAccountOf(address owner) public view {
        bytes32 initCodeHash = keccak256(enforcer.votingAccountInitCode(owner));
        assertEq(
            vm.computeCreate2Address(bytes32(0), initCodeHash, 0x69Aa2f9fe1572F1B640E1bbc512f5c3a734fc77c),
            enforcer.votingAccountOf(owner)
        );
    }

    ////////////////////////////// The manager link (spec ADR 0033) //////////////////////////////

    function test_RevertWhen_ManagerLinkIsNotFromTheVotingAccount() public {
        _toWindow();
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.ManagerLinkNotFromVotingAccount.selector, dm, va));
        _hookLink(_managerTerms(collection, CAP), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), dm, delegate);
    }

    /// A browser key cannot sign a manager link for itself: only the wallet's voting account can.
    function testFuzz_RevertWhen_ManagerLinkDelegatorIsAnyoneElse(address delegator) public {
        vm.assume(delegator != va);
        _toWindow();
        bytes memory terms = _managerTerms(collection, CAP);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.ManagerLinkNotFromVotingAccount.selector, delegator, va)
        );
        _hookLink(terms, _ownerArgs(quest, entryA), exec, delegator, dm);
    }

    /// Own vote: the redeemer is the delegation manager the link names. No window, no cap, no flag.
    function test_OwnVote_PassesBeforeTheWindowAboveTheCapWithNoFlagNorEvent() public {
        vm.warp(START - 10 days);
        vm.recordLogs();
        _hookLink(_managerTerms(collection, CAP), _ownerArgs(quest, entryA), _deposit(wallet, tripleA, CAP * 5), va, dm);
        assertEq(vm.getRecordedLogs().length, 0, "own vote emitted");
        assertFalse(enforcer.isUsed(manager, HASH, quest));
    }

    function test_OwnVote_RepeatsOnTheSameQuest() public {
        bytes memory terms = _managerTerms(collection, CAP);
        _hookLink(terms, _ownerArgs(quest, entryA), _deposit(wallet, tripleA, STAKE), va, dm);
        _hookLink(terms, _ownerArgs(quest, entryB), _deposit(wallet, tripleB, STAKE), va, dm);
    }

    function test_OwnVote_DepositsAgainstAndOnAnyCurve() public {
        bytes memory terms = _managerTerms(collection, CAP);
        _hookLink(terms, _ownerArgs(quest, entryA), _deposit(wallet, counterA, STAKE), va, dm);
        _hookLink(terms, _ownerArgs(quest, entryA), _depositOn(tripleA, 7), va, dm);
    }

    function test_RevertWhen_OwnVoteRedeems() public {
        bytes memory terms = _managerTerms(collection, CAP);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegateCannotRedeem.selector, dm, wallet));
        _hookLink(terms, _ownerArgs(quest, entryA), _redeem(wallet, tripleA), va, dm);
    }

    function test_RevertWhen_OwnVoteCreditsAnotherReceiver() public {
        bytes memory terms = _managerTerms(collection, CAP);
        bytes memory exec = _deposit(stranger, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidReceiver.selector, stranger, wallet));
        _hookLink(terms, _ownerArgs(quest, entryA), exec, va, dm);
    }

    function test_RevertWhen_OwnVoteIsOutsideTheDomain() public {
        bytes memory terms = _managerTerms(otherQuest, CAP);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.QuestNotInDomain.selector, quest, otherQuest));
        _hookLink(terms, _ownerArgs(quest, entryA), _deposit(wallet, tripleA, STAKE), va, dm);
    }

    function test_RevertWhen_OwnVoteIsOnATermOutsideTheQuest() public {
        bytes32 term = keccak256("not an entry");
        bytes memory terms = _managerTerms(collection, CAP);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotAQuestEntry.selector, term, entryA, quest));
        _hookLink(terms, _ownerArgs(quest, entryA), _deposit(wallet, term, STAKE), va, dm);
    }

    /// A delegate's vote through the manager link: every check but the use flag (spec ADR 0033).
    function test_ManagerLink_DelegatedVotePassesTwiceOnAQuestWithNoFlagNorEvent() public {
        _toWindow();
        bytes memory terms = _managerTerms(collection, CAP);
        vm.recordLogs();
        _hookLink(terms, _args(quest, entryA), _deposit(wallet, tripleA, STAKE), va, delegate);
        _hookLink(terms, _args(quest, entryA), _deposit(wallet, tripleA, STAKE), va, stranger);
        assertEq(vm.getRecordedLogs().length, 0, "manager link emitted");
        assertFalse(enforcer.isUsed(manager, HASH, quest));
    }

    function test_RevertWhen_ManagerLinkDelegatedVoteExceedsTheCap() public {
        _toWindow();
        bytes memory terms = _managerTerms(collection, CAP);
        bytes memory exec = _deposit(wallet, tripleA, CAP + 1);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CapExceeded.selector, CAP + 1, CAP));
        _hookLink(terms, _args(quest, entryA), exec, va, delegate);
    }

    function test_RevertWhen_ManagerLinkDelegatedVoteIsBeforeTheWindow() public {
        vm.warp(START + OPENS - 1);
        bytes memory terms = _managerTerms(collection, CAP);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(
            abi.encodeWithSelector(
                QuestVoteEnforcer.OutsideDelegationWindow.selector, quest, START, END, START + OPENS - 1
            )
        );
        _hookLink(terms, _args(quest, entryA), exec, va, delegate);
    }

    function test_RevertWhen_ManagerLinkDelegatedVoteRedeems() public {
        _toWindow();
        bytes memory terms = _managerTerms(collection, CAP);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegateCannotRedeem.selector, delegate, wallet));
        _hookLink(terms, _args(quest, entryA), _redeem(wallet, tripleA), va, delegate);
    }

    function test_RevertWhen_ManagerLinkDelegatedVoteIsOnAnotherCurve() public {
        _toWindow();
        bytes memory terms = _managerTerms(collection, CAP);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CurveNotDefault.selector, 7, CURVE_ID));
        _hookLink(terms, _args(quest, entryA), _depositOn(tripleA, 7), va, delegate);
    }

    /// A standard link keeps its flag whoever its delegator is: the delegation manager signs them.
    function test_Delegation_FromTheManagerKeepsItsFlag() public {
        _toWindow();
        _hookLink(_terms(), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), dm, delegate);
        assertTrue(enforcer.isUsed(manager, HASH, quest));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationAlreadyUsed.selector, HASH, quest));
        _hookLink(_terms(), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), dm, delegate);
    }

    /// The delegation manager redeeming a standard link is a delegate, not the owner: the window applies.
    function test_RevertWhen_ManagerRedeemsAStandardLinkBeforeTheWindow() public {
        vm.warp(START);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.OutsideDelegationWindow.selector, quest, START, END, START)
        );
        _hookLink(_terms(), _args(quest, entryA), exec, dm, dm);
    }
}
