// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {Script, console2} from "forge-std/Script.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";

import {QuestVoteEnforcer} from "../src/QuestVoteEnforcer.sol";
import {IMultiVault} from "../src/interfaces/IMultiVault.sol";

/// @notice Deploys `QuestVoteEnforcer` (spec ADRs 0005, 0014). Every key and parameter comes from
///         the environment (`contracts/.env.example`); a missing variable stops the script before
///         anything is broadcast. The four atoms must already exist on the vault: no id is
///         invented here (spec ADR 0008).
contract DeployQuestVoteEnforcer is Script {
    /// @notice The RPC's chain is not `EXPECTED_CHAIN_ID`.
    error WrongChain(uint256 expected, uint256 actual);
    /// @notice `MULTIVAULT_ADDRESS` holds no code on this chain.
    error NoCodeAt(address account);
    /// @notice A deployment term id is not a created atom on the vault.
    error NotAnAtom(string name, bytes32 termId);
    /// @notice On mainnet the offsets must be 3 days and 1 day (spec ADRs 0005, 0009).
    error MainnetOffsets(uint64 opens, uint64 closes);

    /// @notice Intuition mainnet.
    uint256 public constant MAINNET_CHAIN_ID = 1155;
    /// @notice Mainnet `DELEGATE_OPENS`.
    uint64 public constant MAINNET_OPENS = 3 days;
    /// @notice Mainnet `DELEGATE_CLOSES`.
    uint64 public constant MAINNET_CLOSES = 1 days;

    /// @notice Reads the environment and deploys `QuestVoteEnforcer` with it.
    /// @return enforcer The deployed enforcer.
    function run() external returns (QuestVoteEnforcer enforcer) {
        // vm.env* reverts when a variable is unset: the loud failure security.md asks for.
        QuestVoteEnforcer.Config memory config = QuestVoteEnforcer.Config({
            multiVault: IMultiVault(vm.envAddress("MULTIVAULT_ADDRESS")),
            collectionId: vm.envBytes32("COLLECTION_TERM_ID"),
            bestOfId: vm.envBytes32("BEST_OF_TERM_ID"),
            startsOnId: vm.envBytes32("STARTS_ON_TERM_ID"),
            endsOnId: vm.envBytes32("ENDS_ON_TERM_ID"),
            delegateOpens: SafeCast.toUint64(vm.envUint("DELEGATE_OPENS_SECONDS")),
            delegateCloses: SafeCast.toUint64(vm.envUint("DELEGATE_CLOSES_SECONDS"))
        });
        enforcer = deploy(
            vm.envUint("DEPLOYER_PRIVATE_KEY"),
            vm.envUint("EXPECTED_CHAIN_ID"),
            config,
            vm.envAddress("ENFORCER_OWNER_ADDRESS"),
            vm.envAddress("QUEST_ADMIN_ADDRESSES", ",")
        );
    }

    /// @notice Checks the parameters against the chain, then deploys `QuestVoteEnforcer`.
    /// @param deployerKey The deploying account's private key.
    /// @param expectedChainId The chain the deployment must land on (13579 or 1155).
    /// @param config The enforcer's deployment parameters.
    /// @param owner The account that keeps the admin list (the co-founder's wallet).
    /// @param admins The quest admin wallets listed from the start.
    /// @return enforcer The deployed enforcer.
    function deploy(
        uint256 deployerKey,
        uint256 expectedChainId,
        QuestVoteEnforcer.Config memory config,
        address owner,
        address[] memory admins
    ) public returns (QuestVoteEnforcer enforcer) {
        if (block.chainid != expectedChainId) revert WrongChain(expectedChainId, block.chainid);
        if (
            block.chainid == MAINNET_CHAIN_ID
                && (config.delegateOpens != MAINNET_OPENS || config.delegateCloses != MAINNET_CLOSES)
        ) revert MainnetOffsets(config.delegateOpens, config.delegateCloses);
        IMultiVault vault = config.multiVault;
        if (address(vault).code.length == 0) revert NoCodeAt(address(vault));
        // `isAtom` also refuses triple ids and unknown ids.
        if (!vault.isAtom(config.collectionId)) revert NotAnAtom("COLLECTION_TERM_ID", config.collectionId);
        if (!vault.isAtom(config.bestOfId)) revert NotAnAtom("BEST_OF_TERM_ID", config.bestOfId);
        if (!vault.isAtom(config.startsOnId)) revert NotAnAtom("STARTS_ON_TERM_ID", config.startsOnId);
        if (!vault.isAtom(config.endsOnId)) revert NotAnAtom("ENDS_ON_TERM_ID", config.endsOnId);

        vm.startBroadcast(deployerKey);
        enforcer = new QuestVoteEnforcer(config, owner, admins);
        vm.stopBroadcast();

        console2.log("chain id", block.chainid);
        console2.log("QuestVoteEnforcer", address(enforcer));
        console2.log("MultiVault", address(vault));
        console2.log("owner", owner);
        for (uint256 i; i < admins.length; ++i) {
            console2.log("admin", admins[i]);
        }
    }
}
