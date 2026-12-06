// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {Test} from "forge-std/Test.sol";

import {DeployQuestVoteEnforcer} from "../../script/DeployQuestVoteEnforcer.s.sol";
import {QuestVoteEnforcer} from "../../src/QuestVoteEnforcer.sol";
import {IMultiVault} from "../../src/interfaces/IMultiVault.sol";

/// @notice The deploy script's guards on a fork of 13579 (nothing is broadcast: inside a test,
///         `vm.startBroadcast` only records). Runs only when `INTUITION_TESTNET_RPC` is set, like
///         the fork suite. Ids and offsets are the testnet values of spec ADRs 0008 and 0009.
contract DeployQuestVoteEnforcerForkTest is Test {
    IMultiVault internal constant VAULT = IMultiVault(0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91);
    bytes32 internal constant COLLECTION = 0xae2a10b4b578a90f843ca9b13ec2d6ee5471e0d67d9290852717e60ecab68659;
    bytes32 internal constant BEST_OF = 0xda00c8b305eda3350956f78c2d14b6cd7d794cadac6d2bb23d4d425abf002313;
    bytes32 internal constant STARTS_ON = 0x2cb1ffb607e726d6e4b375acc63c114b6b9f84d8eae1a2da64cfa6d5de308d5c;
    bytes32 internal constant ENDS_ON = 0xe8fc2097d0de4dbc436cd0a1a3e89e9e7da875cf9d86c99a5ced86b15f5477d6;
    uint64 internal constant OPENS = 10 minutes;
    uint64 internal constant CLOSES = 5 minutes;

    DeployQuestVoteEnforcer internal script;
    uint256 internal key;
    address internal coFounder = makeAddr("coFounder");
    address internal admin1 = makeAddr("questAdmin1");
    address internal admin2 = makeAddr("questAdmin2");

    function setUp() public {
        string memory rpc = vm.envOr("INTUITION_TESTNET_RPC", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        uint256 forkBlock = vm.envOr("INTUITION_FORK_BLOCK", uint256(0));
        if (forkBlock == 0) vm.createSelectFork(rpc);
        else vm.createSelectFork(rpc, forkBlock);
        script = new DeployQuestVoteEnforcer();
        (, key) = makeAddrAndKey("deployer");
    }

    function _config() internal pure returns (QuestVoteEnforcer.Config memory) {
        return QuestVoteEnforcer.Config({
            multiVault: VAULT,
            collectionId: COLLECTION,
            bestOfId: BEST_OF,
            startsOnId: STARTS_ON,
            endsOnId: ENDS_ON,
            delegateOpens: OPENS,
            delegateCloses: CLOSES
        });
    }

    function _admins() internal view returns (address[] memory list) {
        list = new address[](2);
        list[0] = admin1;
        list[1] = admin2;
    }

    function test_Deploy_SetsEveryParameter() public {
        QuestVoteEnforcer e = script.deploy(key, 13579, _config(), coFounder, _admins());
        assertEq(address(e.MULTI_VAULT()), address(VAULT));
        assertEq(e.COLLECTION_ID(), COLLECTION);
        assertEq(e.BEST_OF_ID(), BEST_OF);
        assertEq(e.STARTS_ON_ID(), STARTS_ON);
        assertEq(e.ENDS_ON_ID(), ENDS_ON);
        assertEq(e.DELEGATE_OPENS(), OPENS);
        assertEq(e.DELEGATE_CLOSES(), CLOSES);
        assertEq(e.owner(), coFounder);
        assertTrue(e.isAdmin(admin1) && e.isAdmin(admin2));
    }

    /// `run` reads every value from the environment (the only test here that sets variables).
    function test_Run_ReadsEveryValueFromTheEnvironment() public {
        vm.setEnv("DEPLOYER_PRIVATE_KEY", vm.toString(key));
        vm.setEnv("EXPECTED_CHAIN_ID", "13579");
        vm.setEnv("MULTIVAULT_ADDRESS", vm.toString(address(VAULT)));
        vm.setEnv("COLLECTION_TERM_ID", vm.toString(COLLECTION));
        vm.setEnv("BEST_OF_TERM_ID", vm.toString(BEST_OF));
        vm.setEnv("STARTS_ON_TERM_ID", vm.toString(STARTS_ON));
        vm.setEnv("ENDS_ON_TERM_ID", vm.toString(ENDS_ON));
        vm.setEnv("DELEGATE_OPENS_SECONDS", "600");
        vm.setEnv("DELEGATE_CLOSES_SECONDS", "300");
        vm.setEnv("ENFORCER_OWNER_ADDRESS", vm.toString(coFounder));
        vm.setEnv("QUEST_ADMIN_ADDRESSES", string.concat(vm.toString(admin1), ",", vm.toString(admin2)));
        QuestVoteEnforcer e = script.run();
        assertEq(e.DELEGATE_OPENS(), OPENS);
        assertEq(e.DELEGATE_CLOSES(), CLOSES);
        assertEq(e.STARTS_ON_ID(), STARTS_ON);
        assertEq(e.owner(), coFounder);
        assertTrue(e.isAdmin(admin1) && e.isAdmin(admin2));
    }

    function test_RevertWhen_DeployOnAnotherChain() public {
        QuestVoteEnforcer.Config memory c = _config();
        address[] memory a = _admins();
        vm.expectRevert(abi.encodeWithSelector(DeployQuestVoteEnforcer.WrongChain.selector, 1155, 13579));
        script.deploy(key, 1155, c, coFounder, a);
    }

    /// On chain 1155 the testnet minutes are refused.
    function test_RevertWhen_MainnetOffsetsAreNotThreeDaysAndOneDay() public {
        vm.chainId(1155);
        QuestVoteEnforcer.Config memory c = _config();
        address[] memory a = _admins();
        vm.expectRevert(abi.encodeWithSelector(DeployQuestVoteEnforcer.MainnetOffsets.selector, OPENS, CLOSES));
        script.deploy(key, 1155, c, coFounder, a);
    }

    function test_RevertWhen_MainnetClosingIsNotOneDay() public {
        vm.chainId(1155);
        QuestVoteEnforcer.Config memory c = _config();
        c.delegateOpens = 3 days;
        address[] memory a = _admins();
        vm.expectRevert(abi.encodeWithSelector(DeployQuestVoteEnforcer.MainnetOffsets.selector, 3 days, CLOSES));
        script.deploy(key, 1155, c, coFounder, a);
    }

    function test_RevertWhen_VaultHasNoCode() public {
        QuestVoteEnforcer.Config memory c = _config();
        c.multiVault = IMultiVault(makeAddr("noCode"));
        address[] memory a = _admins();
        vm.expectRevert(abi.encodeWithSelector(DeployQuestVoteEnforcer.NoCodeAt.selector, address(c.multiVault)));
        script.deploy(key, 13579, c, coFounder, a);
    }

    function test_RevertWhen_CollectionIsNotAnAtom() public {
        QuestVoteEnforcer.Config memory c = _config();
        c.collectionId = keccak256("not an atom");
        address[] memory a = _admins();
        vm.expectRevert(
            abi.encodeWithSelector(DeployQuestVoteEnforcer.NotAnAtom.selector, "COLLECTION_TERM_ID", c.collectionId)
        );
        script.deploy(key, 13579, c, coFounder, a);
    }

    function test_RevertWhen_BestOfIsNotAnAtom() public {
        QuestVoteEnforcer.Config memory c = _config();
        c.bestOfId = keccak256("not an atom");
        address[] memory a = _admins();
        vm.expectRevert(abi.encodeWithSelector(DeployQuestVoteEnforcer.NotAnAtom.selector, "BEST_OF_TERM_ID", c.bestOfId));
        script.deploy(key, 13579, c, coFounder, a);
    }

    /// A triple id (here the `starts_on` triple of an existing quest) is not an atom.
    function test_RevertWhen_StartsOnIsATriple() public {
        QuestVoteEnforcer.Config memory c = _config();
        c.startsOnId = 0x3c8927e703ba773d07b32ad55defd32eb0ad9b563b0abbcb56a6ed4e1bf6391e;
        address[] memory a = _admins();
        vm.expectRevert(
            abi.encodeWithSelector(DeployQuestVoteEnforcer.NotAnAtom.selector, "STARTS_ON_TERM_ID", c.startsOnId)
        );
        script.deploy(key, 13579, c, coFounder, a);
    }

    function test_RevertWhen_EndsOnIsNotAnAtom() public {
        QuestVoteEnforcer.Config memory c = _config();
        c.endsOnId = keccak256("not an atom");
        address[] memory a = _admins();
        vm.expectRevert(abi.encodeWithSelector(DeployQuestVoteEnforcer.NotAnAtom.selector, "ENDS_ON_TERM_ID", c.endsOnId));
        script.deploy(key, 13579, c, coFounder, a);
    }
}
