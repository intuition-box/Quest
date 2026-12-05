// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {Test} from "forge-std/Test.sol";

import {DeployQuestScope} from "../../script/DeployQuestScope.s.sol";
import {QuestScope} from "../../src/QuestScope.sol";
import {IMultiVault} from "../../src/interfaces/IMultiVault.sol";

/// @notice The deploy script's guards on a fork of 13579 (nothing is broadcast: inside a test,
///         `vm.startBroadcast` only records). Parameters are passed to `deploy` directly, not
///         through process-wide environment variables, so tests running in parallel cannot race.
contract DeployQuestScopeTest is Test {
    string internal constant DEFAULT_RPC = "https://testnet.rpc.intuition.systems/http";
    uint256 internal constant DEFAULT_FORK_BLOCK = 9_537_405;
    // Testnet vault (ADR 0028) and the app's `best of` atom (see the fork suite for the sources).
    IMultiVault internal constant VAULT = IMultiVault(0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91);
    bytes32 internal constant BEST_OF = 0xda00c8b305eda3350956f78c2d14b6cd7d794cadac6d2bb23d4d425abf002313;
    bytes32 internal constant COLLECTION = 0xae2a10b4b578a90f843ca9b13ec2d6ee5471e0d67d9290852717e60ecab68659;

    DeployQuestScope internal script;
    uint256 internal key;
    address internal admin = makeAddr("questAdmin");

    function setUp() public {
        vm.createSelectFork(
            vm.envOr("INTUITION_TESTNET_RPC", DEFAULT_RPC), vm.envOr("INTUITION_FORK_BLOCK", DEFAULT_FORK_BLOCK)
        );
        script = new DeployQuestScope();
        (, key) = makeAddrAndKey("deployer");
    }

    function test_Deploy_SetsVaultBestOfDelayAndAdmin() public {
        QuestScope scope = script.deploy(key, 13579, VAULT, BEST_OF, COLLECTION, admin);
        assertEq(address(scope.MULTI_VAULT()), address(VAULT));
        assertEq(scope.BEST_OF_ID(), BEST_OF);
        assertEq(scope.COLLECTION_ID(), COLLECTION);
        assertEq(scope.DELEGATION_DELAY(), 5 days);
        assertEq(scope.owner(), admin);
    }

    function test_RevertWhen_DeployOnAnotherChain() public {
        vm.expectRevert(abi.encodeWithSelector(DeployQuestScope.WrongChain.selector, 1155, 13579));
        script.deploy(key, 1155, VAULT, BEST_OF, COLLECTION, admin);
    }

    function test_RevertWhen_DeployVaultHasNoCode() public {
        IMultiVault empty = IMultiVault(makeAddr("noCode"));
        vm.expectRevert(abi.encodeWithSelector(DeployQuestScope.NoCodeAt.selector, address(empty)));
        script.deploy(key, 13579, empty, BEST_OF, COLLECTION, admin);
    }

    function test_RevertWhen_DeployBestOfIsNotAnAtom() public {
        bytes32 notAnAtom = keccak256("not an atom");
        vm.expectRevert(abi.encodeWithSelector(DeployQuestScope.NotAnAtom.selector, "BEST_OF_TERM_ID", notAnAtom));
        script.deploy(key, 13579, VAULT, notAnAtom, COLLECTION, admin);
    }

    function test_RevertWhen_DeployCollectionIsNotAnAtom() public {
        bytes32 notAnAtom = keccak256("not an atom");
        vm.expectRevert(abi.encodeWithSelector(DeployQuestScope.NotAnAtom.selector, "COLLECTION_TERM_ID", notAnAtom));
        script.deploy(key, 13579, VAULT, BEST_OF, notAnAtom, admin);
    }
}
