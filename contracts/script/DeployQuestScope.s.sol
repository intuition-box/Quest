// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {Script, console2} from "forge-std/Script.sol";

import {QuestScope} from "../src/QuestScope.sol";
import {IMultiVault} from "../src/interfaces/IMultiVault.sol";

/// @notice Deploys `QuestScope`. Every key and parameter comes from the environment
///         (`contracts/.env.example`); a missing variable stops the script before anything is
///         broadcast. The `best of` atom must already exist on the vault: no id is invented here.
contract DeployQuestScope is Script {
    /// @notice Seconds from a quest's start to its delegation window (ADR 0043: 5 days).
    uint64 public constant DELEGATION_DELAY = 5 days;

    /// @notice The RPC's chain is not `EXPECTED_CHAIN_ID`.
    error WrongChain(uint256 expected, uint256 actual);
    /// @notice `MULTIVAULT_ADDRESS` holds no code on this chain.
    error NoCodeAt(address account);
    /// @notice A deployment term id is not a created atom on the vault.
    error NotAnAtom(string name, bytes32 termId);

    /// @notice Reads the environment, checks it against the chain, deploys `QuestScope`.
    /// @return scope The deployed caveat.
    function run() external returns (QuestScope scope) {
        // vm.env* reverts when a variable is unset: the loud failure security.md asks for.
        uint256 deployerKey = vm.envUint("DEPLOYER_PRIVATE_KEY");
        uint256 expectedChainId = vm.envUint("EXPECTED_CHAIN_ID");
        IMultiVault vault = IMultiVault(vm.envAddress("MULTIVAULT_ADDRESS"));
        bytes32 bestOf = vm.envBytes32("BEST_OF_TERM_ID");
        // The quest admin wallet (ADR 0049); the constructor refuses the zero address.
        address admin = vm.envAddress("QUEST_ADMIN_ADDRESS");

        if (block.chainid != expectedChainId) revert WrongChain(expectedChainId, block.chainid);
        if (address(vault).code.length == 0) revert NoCodeAt(address(vault));
        // `isAtom` also refuses triple ids and unknown ids.
        if (!vault.isAtom(bestOf)) revert NotAnAtom("BEST_OF_TERM_ID", bestOf);

        vm.startBroadcast(deployerKey);
        scope = new QuestScope(vault, bestOf, DELEGATION_DELAY, admin);
        vm.stopBroadcast();

        console2.log("chain id", block.chainid);
        console2.log("QuestScope", address(scope));
        console2.log("MultiVault", address(vault));
        console2.log("admin", admin);
    }
}
