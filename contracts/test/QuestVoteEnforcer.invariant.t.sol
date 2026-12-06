// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {Test} from "forge-std/Test.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {ModeLib} from "@erc7579/lib/ModeLib.sol";

import {QuestVoteEnforcer} from "../src/QuestVoteEnforcer.sol";
import {IMultiVault} from "../src/interfaces/IMultiVault.sol";
import {MockMultiVault} from "./mocks/MockMultiVault.sol";

/// @notice Drives random owner and delegated executions through three delegations of one wallet
///         on two quests, random clock moves, admin listing changes and cap choices, each hook run
///         as the DelegationManager runs it, and records ghosts for the properties of spec ADRs
///         0004 and 0005.
contract QuestVoteEnforcerHandler is Test {
    uint256 internal constant CURVE_ID = 1;
    uint256 internal constant CAP = 1 ether;

    MockMultiVault internal vault;
    QuestVoteEnforcer internal enforcer;
    address internal manager;
    address internal enforcerOwner;
    address internal admin;
    address internal wallet;
    bytes32[2] internal quests;
    bytes32[2] internal entryTriples;
    bytes32 internal entry;
    uint256 internal start;
    uint256 internal end;
    bytes32[3] internal hashes;
    address[3] internal delegates;

    /// @notice Accepted delegated executions per (delegation, quest) (ghost; ADR 0004 says at most one).
    mapping(bytes32 => mapping(bytes32 => uint256)) public delegatedUses;
    /// @notice Accepted delegated executions that broke a rule (ghosts; ADR 0005 says none).
    uint256 public delegatedRedemptionsAccepted;
    uint256 public delegatedOutsideWindow;
    uint256 public delegatedAboveCap;
    uint256 public delegatedWithUnlistedAdmin;
    uint256 public flagsSetByOwner;
    /// @notice Accepted executions (ghosts): the campaign is not vacuous.
    uint256 public ownerExecutions;
    uint256 public delegatedVotes;

    constructor(
        MockMultiVault _vault,
        QuestVoteEnforcer _enforcer,
        address _manager,
        address _enforcerOwner,
        address _admin,
        address _wallet,
        bytes32[2] memory _quests,
        bytes32 _entry,
        uint256 _start,
        uint256 _end
    ) {
        vault = _vault;
        enforcer = _enforcer;
        manager = _manager;
        enforcerOwner = _enforcerOwner;
        admin = _admin;
        wallet = _wallet;
        quests = _quests;
        entry = _entry;
        start = _start;
        end = _end;
        for (uint256 i; i < 2; ++i) {
            entryTriples[i] = _vault.calculateTripleId(_entry, _enforcer.BEST_OF_ID(), _quests[i]);
        }
        hashes = [keccak256("delegation 1"), keccak256("delegation 2"), keccak256("delegation 3")];
        delegates = [makeAddr("delegate1"), makeAddr("delegate2"), makeAddr("subDelegate")];
    }

    /// @notice Moves the clock from before the start to after the end.
    function warp(uint256 seed) external {
        uint256 opens = start + enforcer.DELEGATE_OPENS();
        uint256 closes = end - enforcer.DELEGATE_CLOSES();
        // One warp in four goes anywhere from a day before the start to a day after the end; the
        // others stay inside the window, so every run also reaches accepted delegated votes.
        if (seed % 4 == 0) vm.warp(bound(seed, start - 1 days, end + 1 days));
        else vm.warp(bound(seed, opens, closes));
    }

    /// @notice The enforcer's owner lists or delists the schedule admin.
    function setAdminListed(uint256 seed) external {
        // Delisted on one call in eight, listed otherwise: both states recur in every long run.
        bool listed = seed % 8 != 0;
        if (enforcer.isAdmin(admin) == listed) return;
        vm.prank(enforcerOwner);
        enforcer.setAdmin(admin, listed);
    }

    /// @notice A delegated execution: any delegation, quest, redeemer, value, deposit or redemption.
    function delegated(uint256 hashSeed, uint256 questSeed, uint256 redeemerSeed, uint256 value, uint256 kindSeed)
        external
    {
        bytes32 hash = hashes[hashSeed % 3];
        uint256 q = questSeed % 2;
        // A redemption on one call in eight; values up to 1.5 caps, so a third exceed the cap.
        bool redeem = kindSeed % 8 == 0;
        value = bound(value, 0, CAP + CAP / 2);
        bool listed = enforcer.isAdmin(admin);
        if (!_hook(hash, q, _exec(q, value, redeem), delegates[redeemerSeed % 3])) return;
        ++delegatedVotes;
        ++delegatedUses[hash][quests[q]];
        if (redeem) ++delegatedRedemptionsAccepted;
        // forge-lint: disable-next-line(block-timestamp) - ghost mirrors the contract's rule
        if (block.timestamp < start + enforcer.DELEGATE_OPENS() || block.timestamp + enforcer.DELEGATE_CLOSES() > end) {
            ++delegatedOutsideWindow;
        }
        if (value > CAP && !redeem) ++delegatedAboveCap;
        if (!listed) ++delegatedWithUnlistedAdmin;
    }

    /// @notice An owner execution through any delegation: always accepted, never sets a flag.
    function owner(uint256 hashSeed, uint256 questSeed, uint256 value, bool redeem) external {
        bytes32 hash = hashes[hashSeed % 3];
        uint256 q = questSeed % 2;
        bool before = enforcer.isUsed(manager, hash, quests[q]);
        assertTrue(_hook(hash, q, _exec(q, bound(value, 0, 10 * CAP), redeem), wallet), "owner refused");
        ++ownerExecutions;
        if (!before && enforcer.isUsed(manager, hash, quests[q])) ++flagsSetByOwner;
    }

    /// @notice Total accepted delegated executions on one (delegation, quest) pair.
    function usesOf(uint256 h, uint256 q) external view returns (uint256) {
        return delegatedUses[hashes[h]][quests[q]];
    }

    function _exec(uint256 q, uint256 value, bool redeem) internal view returns (bytes memory) {
        return redeem
            ? abi.encodePacked(
                address(vault), uint256(0), abi.encodeCall(IMultiVault.redeem, (wallet, entryTriples[q], CURVE_ID, 1, 0))
            )
            : abi.encodePacked(
                address(vault), value, abi.encodeCall(IMultiVault.deposit, (wallet, entryTriples[q], CURVE_ID, 0))
            );
    }

    /// Runs the hook as the DelegationManager; true when it accepts.
    function _hook(bytes32 hash, uint256 q, bytes memory exec, address redeemer) internal returns (bool) {
        bytes memory terms = abi.encode(wallet, enforcer.COLLECTION_ID(), CAP);
        bytes memory args = _args(quests[q]);
        vm.prank(manager);
        try enforcer.beforeHook(terms, args, ModeLib.encodeSimpleSingle(), exec, hash, address(0), redeemer) {
            return true;
        } catch {
            return false;
        }
    }

    function _args(bytes32 questId) internal view returns (bytes memory) {
        bytes32[] memory entries = new bytes32[](1);
        entries[0] = entry;
        return abi.encode(
            QuestVoteEnforcer.Args({
                questId: questId,
                entryIds: entries,
                startsOn: QuestVoteEnforcer.ScheduleWitness({timestamp: bytes(vm.toString(start)), admin: admin}),
                endsOn: QuestVoteEnforcer.ScheduleWitness({timestamp: bytes(vm.toString(end)), admin: admin})
            })
        );
    }
}

/// @notice Invariants of `QuestVoteEnforcer` over random call sequences (spec ADRs 0004, 0005).
contract QuestVoteEnforcerInvariantTest is StdInvariant, Test {
    uint64 internal constant OPENS = 3 days;
    uint64 internal constant CLOSES = 1 days;
    uint256 internal constant START = 1_765_152_000;
    uint256 internal constant END = START + 7 days;

    QuestVoteEnforcerHandler internal handler;

    function setUp() public {
        MockMultiVault vault = new MockMultiVault();
        bytes32 bestOf = keccak256("best of");
        bytes32 collection = keccak256("Intuition.box Quest");
        bytes32 startsOn = keccak256("starts_on");
        bytes32 endsOn = keccak256("ends_on");
        address enforcerOwner = makeAddr("enforcerOwner");
        address admin = makeAddr("questAdmin");
        address[] memory admins = new address[](1);
        admins[0] = admin;
        QuestVoteEnforcer enforcer = new QuestVoteEnforcer(
            QuestVoteEnforcer.Config({
                multiVault: IMultiVault(address(vault)),
                collectionId: collection,
                bestOfId: bestOf,
                startsOnId: startsOn,
                endsOnId: endsOn,
                delegateOpens: OPENS,
                delegateCloses: CLOSES
            }),
            enforcerOwner,
            admins
        );

        bytes32[2] memory quests = [keccak256("quest 1"), keccak256("quest 2")];
        for (uint256 i; i < 2; ++i) {
            vault.setTermCreated(vault.calculateTripleId(quests[i], bestOf, collection), true);
            _date(vault, quests[i], startsOn, START, admin);
            _date(vault, quests[i], endsOn, END, admin);
        }
        // Inside the delegation window, so short sequences already reach the delegated path.
        vm.warp(START + OPENS);

        handler = new QuestVoteEnforcerHandler(
            vault,
            enforcer,
            makeAddr("delegationManager"),
            enforcerOwner,
            admin,
            makeAddr("ownerWallet"),
            quests,
            keccak256("entry"),
            START,
            END
        );
        targetContract(address(handler));
    }

    function _date(MockMultiVault vault, bytes32 quest, bytes32 predicate, uint256 timestamp, address holder)
        internal
    {
        bytes32 atom = vault.calculateAtomId(bytes(vm.toString(timestamp)));
        vault.setTermCreated(atom, true);
        bytes32 triple = vault.calculateTripleId(quest, predicate, atom);
        vault.setTermCreated(triple, true);
        vault.setVaultType(triple, 1);
        vault.setShares(holder, triple, 1, 1);
    }

    /// A delegation is used at most once per quest, whoever redeems it (ADR 0004).
    function invariant_OneUsePerDelegationAndQuest() public view {
        for (uint256 h; h < 3; ++h) {
            for (uint256 q; q < 2; ++q) {
                assertLe(handler.usesOf(h, q), 1);
            }
        }
    }

    /// A delegate never redeems (ADR 0004).
    function invariant_NoDelegatedRedemption() public view {
        assertEq(handler.delegatedRedemptionsAccepted(), 0);
    }

    /// A delegate votes only inside `[start + DELEGATE_OPENS, end - DELEGATE_CLOSES]` (ADR 0005).
    function invariant_NoDelegatedVoteOutsideTheWindow() public view {
        assertEq(handler.delegatedOutsideWindow(), 0);
    }

    /// A delegate never sends more than the cap (ADR 0005).
    function invariant_NoDelegatedVoteAboveTheCap() public view {
        assertEq(handler.delegatedAboveCap(), 0);
    }

    /// A schedule counts only while its holder is a listed admin (ADR 0005).
    function invariant_NoDelegatedVoteOnAnUnlistedSchedule() public view {
        assertEq(handler.delegatedWithUnlistedAdmin(), 0);
    }

    /// The owner's path never writes a use flag (ADR 0005 check 4).
    function invariant_OwnerNeverSetsAFlag() public view {
        assertEq(handler.flagsSetByOwner(), 0);
    }

    /// Every run of the campaign reaches both paths: the invariants above are not vacuous.
    function afterInvariant() public view {
        assertGt(handler.delegatedVotes(), 0, "no delegated vote accepted in this run");
        assertGt(handler.ownerExecutions(), 0, "no owner execution in this run");
    }

    /// The handler is not vacuous: from setUp, each path accepts an execution.
    function test_HandlerReachesBothPaths() public {
        handler.owner(0, 0, 1 ether, false);
        handler.delegated(0, 0, 0, 0.5 ether, 1);
        assertEq(handler.ownerExecutions(), 1);
        assertEq(handler.delegatedVotes(), 1);
        assertEq(handler.usesOf(0, 0), 1);
    }
}
