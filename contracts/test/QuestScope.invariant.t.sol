// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {Test} from "forge-std/Test.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {ModeLib} from "@erc7579/lib/ModeLib.sol";

import {QuestScope} from "../src/QuestScope.sol";
import {IMultiVault} from "../src/interfaces/IMultiVault.sol";
import {MockMultiVault} from "./mocks/MockMultiVault.sol";

/// @notice Drives random deposits, redemptions and phase moves on one voice, each run as the
///         DelegationManager runs it (every link's beforeHook, the call, every afterHook), and
///         records ghosts: the first holder per lock stage (ADR 0023), the shares delegates added
///         and burned per term (ADR 0025), and the net after each accepted delegated deposit
///         (ADR 0026).
contract QuestScopeHandler is Test {
    uint256 public constant BUDGET = 1 ether;
    uint256 internal constant CURVE_ID = 1;

    MockMultiVault internal vault;
    QuestScope internal scope;
    address internal manager;
    address internal wallet;
    address internal verifier;
    address internal votingAccount = makeAddr("votingAccount");
    bytes32 internal quest;
    bytes32 internal entry;
    bytes32 internal phasePredicate;
    bytes32[3] internal phaseAtoms;
    address[4] internal actors;

    /// @notice The first account the hooks accepted for the voice, per stage (ghost).
    mapping(QuestScope.Stage => address) public firstHolder;
    /// @notice Executions that went through for another account than the stage's first holder (ghost).
    uint256 public acceptedFromOthers;
    /// @notice Shares accepted delegated deposits minted, per term (ghost).
    mapping(bytes32 => uint256) public delegatedIn;
    /// @notice Shares accepted delegated redemptions burned, per term (ghost).
    mapping(bytes32 => uint256) public delegatedOut;
    /// @notice Accepted delegated deposits after which the net exceeded the budget (ghost).
    uint256 public budgetBreaches;
    /// @notice Accepted delegated redemptions after which a count exceeded the wallet's shares (ghost).
    uint256 public countAboveShares;
    /// @notice Nested identical executions that went through (ghost; finding 22 says none).
    uint256 public nestedAccepted;
    /// @notice Accepted delegated deposits and redemptions (ghosts): the campaign is not vacuous.
    uint256 public acceptedDelegatedDeposits;
    uint256 public acceptedDelegatedRedemptions;

    /// @notice The phase the verifier holds now: 0, 1 or 2 for phases 1, 2, 3.
    uint8 internal phaseIndex;

    constructor(
        MockMultiVault _vault,
        QuestScope _scope,
        address _manager,
        address _wallet,
        address _verifier,
        bytes32 _quest,
        bytes32 _entry,
        bytes32 _phasePredicate,
        bytes32[3] memory _phaseAtoms
    ) {
        vault = _vault;
        scope = _scope;
        manager = _manager;
        wallet = _wallet;
        verifier = _verifier;
        quest = _quest;
        entry = _entry;
        phasePredicate = _phasePredicate;
        phaseAtoms = _phaseAtoms;
        actors = [_wallet, makeAddr("delegate1"), makeAddr("delegate2"), makeAddr("delegate3")];
        vm.deal(votingAccount, 1_000_000 ether);
    }

    function setPhase(uint8 phaseSeed) external {
        uint8 phase = phaseSeed % 3;
        phaseIndex = phase;
        for (uint8 p; p < 3; ++p) {
            bytes32 t = vault.calculateTripleId(quest, phasePredicate, phaseAtoms[p]);
            vault.setShares(verifier, t, CURVE_ID, p == phase ? 1 : 0);
        }
    }

    function termIds() public view returns (bytes32[2] memory ids) {
        ids[0] = vault.calculateTripleId(entry, scope.BEST_OF_ID(), quest);
        ids[1] = vault.getCounterIdFromTripleId(ids[0]);
    }

    /// @notice The owner's own execution. A refused one reverts, so the campaign's metrics table
    ///         (calls minus reverts) shows how many went through.
    function voteAsOwner(bool against, bool withdraw, uint256 amountSeed) external {
        _vote(wallet, against, withdraw, amountSeed);
    }

    /// @notice A delegate's execution on the owner's voice; reverts when refused, as above.
    function voteAsDelegate(uint8 actorSeed, bool against, bool withdraw, uint256 amountSeed) external {
        _vote(actors[1 + actorSeed % 3], against, withdraw, amountSeed);
    }

    function _vote(address redeemer, bool against, bool withdraw, uint256 amountSeed) internal {
        bytes32 termId = termIds()[against ? 1 : 0];
        uint256 held = vault.getShares(wallet, termId, CURVE_ID);
        uint256 amount = withdraw ? bound(amountSeed, 0, held) : bound(amountSeed, 0, 0.6 ether);
        bytes memory callData = withdraw
            ? abi.encodeCall(IMultiVault.redeem, (wallet, termId, CURVE_ID, amount, uint256(0)))
            : abi.encodeCall(IMultiVault.deposit, (wallet, termId, CURVE_ID, uint256(0)));
        bytes memory execution = abi.encodePacked(address(vault), withdraw ? 0 : amount, callData);

        this.run(execution, redeemer);
        QuestScope.Stage stage = phaseIndex == 2 ? QuestScope.Stage.Deliberation : QuestScope.Stage.Voting;
        if (firstHolder[stage] == address(0)) firstHolder[stage] = redeemer;
        else if (redeemer != firstHolder[stage]) ++acceptedFromOthers;
        if (redeemer == wallet) return;
        uint256 moved = vault.getShares(wallet, termId, CURVE_ID);
        if (withdraw) {
            delegatedOut[termId] += amount;
            ++acceptedDelegatedRedemptions;
            if (scope.delegatedShares(manager, quest, wallet, termId, CURVE_ID) > moved) ++countAboveShares;
        } else {
            delegatedIn[termId] += moved - held;
            ++acceptedDelegatedDeposits;
            if (scope.delegatedNet(manager, quest, wallet) > BUDGET) ++budgetBreaches;
        }
    }

    /// @notice The owner sells or restakes directly on the vault, outside QuestScope (portal).
    function directMove(bool against, bool sell, uint256 amountSeed) external {
        bytes32 termId = termIds()[against ? 1 : 0];
        uint256 held = vault.getShares(wallet, termId, CURVE_ID);
        uint256 amount = sell ? bound(amountSeed, 0, held) : bound(amountSeed, 0, 0.6 ether);
        vm.deal(wallet, wallet.balance + amount);
        vm.prank(wallet);
        if (sell) vault.redeem(wallet, termId, CURVE_ID, amount, 0);
        else vault.deposit{value: amount}(wallet, termId, CURVE_ID, 0);
    }

    /// @notice A delegate's execution with an identical one nested between its two beforeHooks,
    ///         as a re-entering caveat on the leaf would run it (finding 22). Expected to revert
    ///         on every call (the metrics table shows it); a success is recorded.
    function nest(uint8 actorSeed, uint256 amountSeed) external {
        address redeemer = actors[1 + actorSeed % 3];
        bytes32 termId = termIds()[0];
        uint256 amount = bound(amountSeed, 0, 0.6 ether);
        bytes memory execution = abi.encodePacked(
            address(vault), amount, abi.encodeCall(IMultiVault.deposit, (wallet, termId, CURVE_ID, uint256(0)))
        );
        this.runNested(execution, redeemer);
        ++nestedAccepted;
    }

    /// @notice The outer leaf's beforeHook, a whole nested run, then the rest of the outer run.
    ///         Excluded from the fuzzed selectors.
    function runNested(bytes calldata execution, address redeemer) external {
        _hook(execution, redeemer, true, 0);
        this.run(execution, redeemer);
        _hook(execution, redeemer, true, 1);
        _call(execution);
        _hook(execution, redeemer, false, 1);
        _hook(execution, redeemer, false, 0);
    }

    /// @notice One execution on a two-link chain: the redeemer's leaf (no budget), then the
    ///         owner's voice delegation (the budget). Excluded from the fuzzed selectors.
    function run(bytes calldata execution, address redeemer) external {
        _hook(execution, redeemer, true, 0);
        _hook(execution, redeemer, true, 1);
        _call(execution);
        _hook(execution, redeemer, false, 1);
        _hook(execution, redeemer, false, 0);
    }

    /// The root voting account's call: packed (target, value, callData).
    function _call(bytes calldata execution) internal {
        uint256 value = uint256(bytes32(execution[20:52]));
        vm.prank(votingAccount);
        (bool ok, bytes memory ret) = address(vault).call{value: value}(execution[52:]);
        if (!ok) {
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }
    }

    /// One link's hook on a two-link chain: link 0 is the redeemer's leaf (no budget), link 1
    /// the owner's voice delegation (the budget).
    function _hook(bytes calldata execution, address redeemer, bool before, uint256 link) internal {
        bytes32[] memory entries = new bytes32[](1);
        entries[0] = entry;
        bytes memory args = abi.encode(quest, entries);
        bytes memory terms = abi.encode(wallet, keccak256("collection"), verifier, link == 0 ? 0 : BUDGET);
        vm.prank(manager);
        if (before) {
            scope.beforeHook(terms, args, ModeLib.encodeSimpleSingle(), execution, 0, votingAccount, redeemer);
        } else {
            scope.afterHook(terms, args, ModeLib.encodeSimpleSingle(), execution, 0, votingAccount, redeemer);
        }
    }
}

/// @notice Invariants: per lock stage, once a voice is used on a quest its holder never changes
///         and every accepted execution afterwards came from that holder (spec ch. 5.5 check 6,
///         G4); the deliberation lock only ever belongs to the owner (ADR 0023); per term, the
///         count plus what delegates redeemed never exceeds what delegated deposits minted, and a
///         delegated redemption leaves the count within the wallet's shares (ADR 0025, 0027);
///         the net never exceeds the budget after an accepted delegated deposit (ADR 0026); no
///         nested identical execution goes through (finding 22). The owner also sells and
///         restakes directly on the vault, which QuestScope cannot see: right after such a sale
///         the count may exceed the wallet's shares, which is why that is no invariant
///         (finding 23).
contract QuestScopeInvariantTest is Test {
    MockMultiVault internal vault;
    QuestScope internal scope;
    QuestScopeHandler internal handler;
    address internal manager = makeAddr("delegationManager");
    address internal wallet = makeAddr("ownerWallet");
    bytes32 internal quest = keccak256("quest");

    function setUp() public {
        vault = new MockMultiVault();
        bytes32 bestOf = keccak256("best of");
        bytes32 collection = keccak256("collection");
        bytes32 phasePredicate = keccak256("phase predicate");
        bytes32[3] memory phases = [keccak256("p1"), keccak256("p2"), keccak256("p3")];
        bytes32 entry = keccak256("entry");
        address verifier = makeAddr("verifier");

        scope = new QuestScope(IMultiVault(address(vault)), bestOf, phasePredicate, phases[0], phases[1], phases[2]);
        vault.setShares(verifier, vault.calculateTripleId(quest, bestOf, collection), 1, 1);
        vault.setShares(verifier, vault.calculateTripleId(entry, bestOf, quest), 1, 1);

        handler = new QuestScopeHandler(vault, scope, manager, wallet, verifier, quest, entry, phasePredicate, phases);
        handler.setPhase(1);
        targetContract(address(handler));
        bytes4[] memory selectors = new bytes4[](5);
        selectors[0] = QuestScopeHandler.setPhase.selector;
        selectors[1] = QuestScopeHandler.voteAsOwner.selector;
        selectors[2] = QuestScopeHandler.voteAsDelegate.selector;
        selectors[3] = QuestScopeHandler.directMove.selector;
        selectors[4] = QuestScopeHandler.nest.selector;
        targetSelector(StdInvariant.FuzzSelector({addr: address(handler), selectors: selectors}));
    }

    function invariant_HolderIsTheFirstAcceptedRedeemer() public view {
        QuestScope.Stage voting = QuestScope.Stage.Voting;
        QuestScope.Stage deliberation = QuestScope.Stage.Deliberation;
        assertEq(scope.lockHolder(manager, quest, wallet, voting), handler.firstHolder(voting));
        assertEq(scope.lockHolder(manager, quest, wallet, deliberation), handler.firstHolder(deliberation));
        address deliberator = scope.lockHolder(manager, quest, wallet, deliberation);
        assertTrue(deliberator == address(0) || deliberator == wallet, "deliberation lock not the owner's");
        assertEq(handler.acceptedFromOthers(), 0);
    }

    function invariant_DelegatesRedeemNoMoreThanDelegatedDeposits() public view {
        bytes32[2] memory ids = handler.termIds();
        for (uint256 i; i < 2; ++i) {
            assertLe(
                scope.delegatedShares(manager, quest, wallet, ids[i], 1) + handler.delegatedOut(ids[i]),
                handler.delegatedIn(ids[i]),
                "count plus redeemed beyond delegated deposits"
            );
        }
        assertEq(handler.countAboveShares(), 0, "a delegated redemption left the count above the shares");
    }

    function invariant_NoNestedExecution() public view {
        assertEq(handler.nestedAccepted(), 0);
    }

    /// Per run (`afterInvariant` runs after each run, not once per campaign): delegated
    /// executions were accepted exactly when a delegate holds the voting lock. "Both counts above
    /// 0 in every run" is not a property of the model: in a run where the owner votes first, or
    /// no one reaches phase 2, no delegate can move. The acceptance of both delegated paths is
    /// pinned by `test_Handler_AcceptsDelegatedDepositsAndRedemptions`; the campaign's metrics
    /// table shows how many went through.
    function afterInvariant() public view {
        address holder = handler.firstHolder(QuestScope.Stage.Voting);
        uint256 accepted = handler.acceptedDelegatedDeposits() + handler.acceptedDelegatedRedemptions();
        assertEq(holder != address(0) && holder != wallet, accepted > 0, "delegated moves without a delegate holder");
    }

    /// The handler's delegated paths accept: a delegated deposit, then a delegated redemption.
    function test_Handler_AcceptsDelegatedDepositsAndRedemptions() public {
        handler.voteAsDelegate(0, false, false, 0.4 ether);
        handler.voteAsDelegate(0, false, true, 0.1 ether);
        assertEq(handler.acceptedDelegatedDeposits(), 1);
        assertEq(handler.acceptedDelegatedRedemptions(), 1);
    }

    function invariant_NetWithinBudget() public view {
        assertEq(handler.budgetBreaches(), 0);
        assertLe(scope.delegatedNet(manager, quest, wallet), handler.BUDGET());
    }
}
