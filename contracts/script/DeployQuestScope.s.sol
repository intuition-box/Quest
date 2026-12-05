// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {Script, console2} from "forge-std/Script.sol";

import {QuestScope} from "../src/QuestScope.sol";
import {IMultiVault} from "../src/interfaces/IMultiVault.sol";

/// @notice Deploys `QuestScope`. Every key and parameter comes from the environment
///         (`contracts/.env.example`); a missing variable stops the script before anything is
///         broadcast. The five term ids must already exist on the vault: none is invented here.
contract DeployQuestScope is Script {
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
        bytes32 phasePredicate = vm.envBytes32("PHASE_PREDICATE_TERM_ID");
        bytes32 directVotes = vm.envBytes32("PHASE_DIRECT_VOTES_TERM_ID");
        bytes32 delegates = vm.envBytes32("PHASE_DELEGATES_TERM_ID");
        bytes32 deliberation = vm.envBytes32("PHASE_DELIBERATION_TERM_ID");

        if (block.chainid != expectedChainId) revert WrongChain(expectedChainId, block.chainid);
        if (address(vault).code.length == 0) revert NoCodeAt(address(vault));
        _requireTerm(vault, "BEST_OF_TERM_ID", bestOf);
        _requireTerm(vault, "PHASE_PREDICATE_TERM_ID", phasePredicate);
        _requireTerm(vault, "PHASE_DIRECT_VOTES_TERM_ID", directVotes);
        _requireTerm(vault, "PHASE_DELEGATES_TERM_ID", delegates);
        _requireTerm(vault, "PHASE_DELIBERATION_TERM_ID", deliberation);

        vm.startBroadcast(deployerKey);
        scope = new QuestScope(vault, bestOf, phasePredicate, directVotes, delegates, deliberation);
        vm.stopBroadcast();

        console2.log("chain id", block.chainid);
        console2.log("QuestScope", address(scope));
        console2.log("MultiVault", address(vault));
    }

    /// @dev The five ids are atoms (ADR 0008); `isAtom` also refuses triple ids.
    function _requireTerm(IMultiVault vault, string memory name, bytes32 termId) private view {
        if (!vault.isAtom(termId)) revert NotAnAtom(name, termId);
    }
}
