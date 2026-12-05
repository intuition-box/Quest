// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {Script, console2} from "forge-std/Script.sol";

import {QuestScope} from "../src/QuestScope.sol";
import {IMultiVault} from "../src/interfaces/IMultiVault.sol";

/// @notice Deploys `QuestScope`. Every key and parameter comes from the environment
///         (`contracts/.env.example`); a missing variable stops the script before anything is
///         broadcast. The `best of` and collection atoms must already exist on the vault: no id is invented here.
contract DeployQuestScope is Script {
    /// @notice The RPC's chain is not `EXPECTED_CHAIN_ID`.
    error WrongChain(uint256 expected, uint256 actual);
    /// @notice `MULTIVAULT_ADDRESS` holds no code on this chain.
    error NoCodeAt(address account);
    /// @notice A deployment term id is not a created atom on the vault.
    error NotAnAtom(string name, bytes32 termId);

    /// @notice Seconds from a quest's start to its delegation window (ADR 0043: 5 days).
    uint64 public constant DELEGATION_DELAY = 5 days;

    /// @notice Reads the environment and deploys `QuestScope` with it.
    /// @return scope The deployed caveat.
    function run() external returns (QuestScope scope) {
        // vm.env* reverts when a variable is unset: the loud failure security.md asks for.
        scope = deploy(
            vm.envUint("DEPLOYER_PRIVATE_KEY"),
            vm.envUint("EXPECTED_CHAIN_ID"),
            IMultiVault(vm.envAddress("MULTIVAULT_ADDRESS")),
            vm.envBytes32("BEST_OF_TERM_ID"),
            vm.envBytes32("COLLECTION_TERM_ID"),
            // The quest admin wallet (ADR 0049); the constructor refuses the zero address.
            vm.envAddress("QUEST_ADMIN_ADDRESS")
        );
    }

    /// @notice Checks the parameters against the chain, then deploys `QuestScope`.
    /// @param deployerKey The deploying account's private key.
    /// @param expectedChainId The chain the deployment must land on (13579 or 1155).
    /// @param vault The MultiVault v1.1.0 of that chain.
    /// @param bestOf The `best of` predicate atom id, read on chain or via GraphQL.
    /// @param collection The `Intuition.box Quest` collection atom id, read the same way.
    /// @param admin The quest admin wallet.
    /// @return scope The deployed caveat.
    function deploy(
        uint256 deployerKey,
        uint256 expectedChainId,
        IMultiVault vault,
        bytes32 bestOf,
        bytes32 collection,
        address admin
    ) public returns (QuestScope scope) {
        if (block.chainid != expectedChainId) revert WrongChain(expectedChainId, block.chainid);
        if (address(vault).code.length == 0) revert NoCodeAt(address(vault));
        // `isAtom` also refuses triple ids and unknown ids.
        if (!vault.isAtom(bestOf)) revert NotAnAtom("BEST_OF_TERM_ID", bestOf);
        if (!vault.isAtom(collection)) revert NotAnAtom("COLLECTION_TERM_ID", collection);

        vm.startBroadcast(deployerKey);
        scope = new QuestScope(vault, bestOf, collection, DELEGATION_DELAY, admin);
        vm.stopBroadcast();

        console2.log("chain id", block.chainid);
        console2.log("QuestScope", address(scope));
        console2.log("MultiVault", address(vault));
        console2.log("admin", admin);
    }
}
