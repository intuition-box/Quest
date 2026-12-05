// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {Test} from "forge-std/Test.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {ModeLib} from "@erc7579/lib/ModeLib.sol";

import {QuestScope} from "../src/QuestScope.sol";
import {IMultiVault} from "../src/interfaces/IMultiVault.sol";
import {MockMultiVault} from "./mocks/MockMultiVault.sol";

/// @notice Drives random owner and delegate executions on one voice, random clock moves and
///         random schedule rewrites, each hook run as the DelegationManager runs it, and records
///         ghosts for the properties of ADR 0042, 0043, 0048 and 0049.
contract QuestScopeHandler is Test {
    uint256 internal constant CURVE_ID = 1;
    uint64 internal constant FIRST_START = 1_000_000;

    MockMultiVault internal vault;
    QuestScope internal scope;
    address internal manager;
    address internal admin;
    address internal wallet;
    bytes32 internal quest;
    bytes32 internal entry;
    address[3] internal delegates;

    /// @notice Whether the cast flag was ever observed set (ghost).
    bool public flagSeen;
    /// @notice Accepted delegated redemptions (ghost; ADR 0048 says none).
    uint256 public delegatedRedemptionsAccepted;
    /// @notice Accepted delegated deposits made while the flag was already set (ghost; ADR 0042 says none).
    uint256 public castsOverAFlag;
    /// @notice Accepted delegated deposits outside `[start + delay, end]` (ghost; ADR 0043 says none).
    uint256 public castsOutsideWindow;
    /// @notice Accepted schedule rewrites once the stored start had passed (ghost; ADR 0049 says none).
    uint256 public schedulesMovedAfterStart;
    /// @notice Accepted executions and rewrites (ghosts): the campaign is not vacuous.
    uint256 public ownerExecutions;
    uint256 public delegatedCasts;
    uint256 public scheduleWrites;

    constructor(
        MockMultiVault _vault,
        QuestScope _scope,
        address _manager,
        address _admin,
        address _wallet,
        bytes32 _quest,
        bytes32 _entry
    ) {
        vault = _vault;
        scope = _scope;
        manager = _manager;
        admin = _admin;
        wallet = _wallet;
        quest = _quest;
        entry = _entry;
        delegates = [makeAddr("delegate1"), makeAddr("delegate2"), makeAddr("delegate3")];
    }

    /// @notice Moves the clock anywhere from before the first start to well after any end.
    function warp(uint256 seed) external {
        vm.warp(bound(seed, FIRST_START - 2 days, FIRST_START + 40 days));
    }

    /// @notice The admin (re)writes the quest's schedule.
    function setSchedule(uint256 startSeed, uint256 lengthSeed) external {
        uint64 start = uint64(bound(startSeed, FIRST_START - 1 days, FIRST_START + 20 days));
        uint64 end = start + uint64(bound(lengthSeed, scope.DELEGATION_DELAY() + 1, 15 days));
        (uint64 storedStart, uint64 storedEnd) = scope.schedule(quest);
        // forge-lint: disable-next-line(block-timestamp) - ghost mirrors the contract's rule
        bool locked = storedEnd != 0 && block.timestamp >= storedStart;
        vm.prank(admin);
        try scope.setSchedule(quest, start, end) {
            ++scheduleWrites;
            if (locked) ++schedulesMovedAfterStart;
        } catch {}
    }

    /// @notice The owner deposits or redeems through its self-delegation.
    function ownerExecutes(bool redeem, bool against) external {
        if (_run(wallet, redeem, against)) ++ownerExecutions;
        _observe();
    }

    /// @notice A delegate deposits or tries to redeem on the owner's voice.
    function delegateExecutes(uint8 actorSeed, bool redeem, bool against) external {
        bool flagBefore = scope.castFlag(manager, quest, wallet);
        (uint64 start, uint64 end) = scope.schedule(quest);
        if (_run(delegates[actorSeed % 3], redeem, against)) {
            if (redeem) ++delegatedRedemptionsAccepted;
            else ++delegatedCasts;
            if (flagBefore) ++castsOverAFlag;
            // forge-lint: disable-next-line(block-timestamp) - ghost mirrors the contract's rule
            if (end == 0 || block.timestamp < uint256(start) + scope.DELEGATION_DELAY() || block.timestamp > end) {
                ++castsOutsideWindow;
            }
        }
        _observe();
    }

    function _run(address redeemer, bool redeem, bool against) internal returns (bool accepted) {
        bytes32 termId = vault.calculateTripleId(entry, scope.BEST_OF_ID(), quest);
        if (against) termId = vault.getCounterIdFromTripleId(termId);
        bytes memory callData = redeem
            ? abi.encodeCall(IMultiVault.redeem, (wallet, termId, CURVE_ID, 1, uint256(0)))
            : abi.encodeCall(IMultiVault.deposit, (wallet, termId, CURVE_ID, uint256(0)));
        bytes memory execution = abi.encodePacked(address(vault), redeem ? 0 : uint256(1e15), callData);
        bytes32[] memory entries = new bytes32[](1);
        entries[0] = entry;
        vm.prank(manager);
        try scope.beforeHook(
            abi.encode(wallet, keccak256("collection")),
            abi.encode(quest, entries),
            ModeLib.encodeSimpleSingle(),
            execution,
            bytes32(0),
            address(0),
            redeemer
        ) {
            accepted = true;
        } catch {}
    }

    function _observe() internal {
        if (scope.castFlag(manager, quest, wallet)) flagSeen = true;
    }
}

/// @notice Invariants of the MVP caveat: the cast flag never clears (ADR 0042), a delegate never
///         redeems (ADR 0048, G4), never casts over a flag (G3) or outside the window (G5), and a
///         schedule never moves once its quest started (ADR 0049).
contract QuestScopeInvariantTest is StdInvariant, Test {
    QuestScopeHandler internal handler;
    QuestScope internal scope;
    address internal manager = makeAddr("delegationManager");
    address internal wallet = makeAddr("ownerWallet");
    bytes32 internal quest = keccak256("quest fixture");

    function setUp() public {
        MockMultiVault vault = new MockMultiVault();
        bytes32 bestOf = keccak256("best of");
        address admin = makeAddr("questAdmin");
        scope = new QuestScope(IMultiVault(address(vault)), bestOf, keccak256("collection"), 5 days, admin);
        vault.setTermCreated(vault.calculateTripleId(quest, bestOf, keccak256("collection")), true);
        handler = new QuestScopeHandler(vault, scope, manager, admin, wallet, quest, keccak256("entry fixture"));
        targetContract(address(handler));
    }

    function invariant_FlagNeverClears() public view {
        if (handler.flagSeen()) assertTrue(scope.castFlag(manager, quest, wallet));
    }

    function invariant_DelegateNeverRedeems() public view {
        assertEq(handler.delegatedRedemptionsAccepted(), 0);
    }

    function invariant_NoDelegatedCastOverAFlag() public view {
        assertEq(handler.castsOverAFlag(), 0);
        assertLe(handler.delegatedCasts(), 1);
    }

    function invariant_NoDelegatedCastOutsideTheWindow() public view {
        assertEq(handler.castsOutsideWindow(), 0);
    }

    function invariant_ScheduleNeverMovesAfterStart() public view {
        assertEq(handler.schedulesMovedAfterStart(), 0);
    }

    /// The handler reaches every guarded path, so the invariants above are not vacuous.
    function test_Handler_ReachesEveryPath() public {
        uint64 start = 1_000_000 - 1 days;
        handler.warp(0); // FIRST_START - 2 days
        handler.setSchedule(start, 0); // shortest window: [start + 5 days, start + 5 days + 1]
        assertEq(handler.scheduleWrites(), 1);
        handler.delegateExecutes(0, false, false); // before the window: refused
        assertEq(handler.delegatedCasts(), 0);
        handler.warp(start + 5 days);
        handler.delegateExecutes(0, true, false); // a redemption: refused
        handler.delegateExecutes(0, false, false); // cast
        handler.delegateExecutes(1, false, false); // over the flag: refused
        handler.ownerExecutes(true, false);
        handler.setSchedule(start + 2 days, 0); // after the start: refused
        assertEq(handler.delegatedCasts(), 1);
        assertEq(handler.ownerExecutions(), 1);
        assertEq(handler.scheduleWrites(), 1);
        assertTrue(handler.flagSeen());
    }
}
