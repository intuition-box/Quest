// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

/// @title IMultiVault
/// @notice The part of the Intuition MultiVault v1.1.0 that `QuestVoteEnforcer`, its tests and its
///         deployment script use.
/// @dev Signatures from the `intuition` skill ABI fragments, checked against the testnet vault
///      0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91 (chain 13579, spec ADR 0003): `cast call` on
///      its reads on 2026-12-05 and 2026-12-06, and the fork suite exercises every one on a fork
///      of it. `getVaultType` was probed on 0x2Ece and on mainnet 0x6E35 (facts in SECURITY_REVIEW.md).
///      `getBondingCurveConfig` returns a static tuple, ABI-identical to two return values.
interface IMultiVault {
    /// @notice Deterministic atom id from its data bytes.
    /// @param data The atom data.
    /// @return The atom id.
    function calculateAtomId(bytes memory data) external pure returns (bytes32);

    /// @notice Deterministic triple id from its subject, predicate and object ids.
    /// @param subjectId The subject term id.
    /// @param predicateId The predicate term id.
    /// @param objectId The object term id.
    /// @return The triple id.
    function calculateTripleId(bytes32 subjectId, bytes32 predicateId, bytes32 objectId) external pure returns (bytes32);

    /// @notice The counter-triple (AGAINST vault) id of a triple id.
    /// @param tripleId The positive triple id.
    /// @return The counter-triple id.
    function getCounterIdFromTripleId(bytes32 tripleId) external pure returns (bytes32);

    /// @notice Whether a term (atom, triple or counter-triple) has been created.
    /// @param termId The term id.
    /// @return True when created.
    function isTermCreated(bytes32 termId) external view returns (bool);

    /// @notice The vault type of a created term: 0 atom, 1 triple, 2 counter-triple.
    /// @dev Reverts for a term that was never created (selector 0xbdd4a699, seen on 0x2Ece and 0x6E35).
    /// @param termId The term id.
    /// @return The vault type.
    function getVaultType(bytes32 termId) external view returns (uint8);

    /// @notice Whether a term id is a created atom (false for triples and unknown ids).
    /// @param atomId The term id.
    /// @return True when it is an atom.
    function isAtom(bytes32 atomId) external view returns (bool);

    /// @notice Shares `account` holds in the vault of `termId` on curve `curveId`.
    /// @param account The share holder.
    /// @param termId The term id.
    /// @param curveId The bonding curve id.
    /// @return The share balance.
    function getShares(address account, bytes32 termId, uint256 curveId) external view returns (uint256);

    /// @notice The curve registry and the default curve id (governance-configurable).
    /// @return registry The curve registry.
    /// @return defaultCurveId The default curve id.
    function getBondingCurveConfig() external view returns (address registry, uint256 defaultCurveId);

    /// @notice Cost of creating one atom.
    /// @return The cost in wei.
    function getAtomCost() external view returns (uint256);

    /// @notice Cost of creating one triple.
    /// @return The cost in wei.
    function getTripleCost() external view returns (uint256);

    /// @notice Creates atoms from their data.
    /// @param atomDatas The atom data.
    /// @param assets The TRUST sent for each atom.
    /// @return The atom ids.
    function createAtoms(bytes[] calldata atomDatas, uint256[] calldata assets)
        external
        payable
        returns (bytes32[] memory);

    /// @notice Creates triples from their components.
    /// @param subjectIds The subject ids.
    /// @param predicateIds The predicate ids.
    /// @param objectIds The object ids.
    /// @param assets The TRUST sent for each triple.
    /// @return The triple ids.
    function createTriples(
        bytes32[] calldata subjectIds,
        bytes32[] calldata predicateIds,
        bytes32[] calldata objectIds,
        uint256[] calldata assets
    ) external payable returns (bytes32[] memory);

    /// @notice Deposits TRUST into a term vault, minting shares to `receiver`.
    /// @param receiver Who gets the shares.
    /// @param termId The term id.
    /// @param curveId The bonding curve id.
    /// @param minShares Slippage bound.
    /// @return The shares minted.
    function deposit(address receiver, bytes32 termId, uint256 curveId, uint256 minShares)
        external
        payable
        returns (uint256);

    /// @notice Redeems `receiver`'s shares, sending the TRUST to `receiver`.
    /// @param receiver Whose shares are burned and who gets the TRUST.
    /// @param termId The term id.
    /// @param curveId The bonding curve id.
    /// @param shares The shares to burn.
    /// @param minAssets Slippage bound.
    /// @return The TRUST sent.
    function redeem(address receiver, bytes32 termId, uint256 curveId, uint256 shares, uint256 minAssets)
        external
        returns (uint256);

    /// @notice Deposits into several term vaults for one receiver.
    /// @param receiver Who gets the shares.
    /// @param termIds The term ids.
    /// @param curveIds The curve id of each term.
    /// @param assets The TRUST for each term; their sum is `msg.value`.
    /// @param minShares Slippage bound of each term.
    /// @return The shares minted per term.
    function depositBatch(
        address receiver,
        bytes32[] calldata termIds,
        uint256[] calldata curveIds,
        uint256[] calldata assets,
        uint256[] calldata minShares
    ) external payable returns (uint256[] memory);

    /// @notice Redeems from several term vaults for one receiver.
    /// @param receiver Whose shares are burned and who gets the TRUST.
    /// @param termIds The term ids.
    /// @param curveIds The curve id of each term.
    /// @param shares The shares to burn per term.
    /// @param minAssets Slippage bound of each term.
    /// @return The TRUST sent per term.
    function redeemBatch(
        address receiver,
        bytes32[] calldata termIds,
        uint256[] calldata curveIds,
        uint256[] calldata shares,
        uint256[] calldata minAssets
    ) external returns (uint256[] memory);

    /// @notice Lets `sender` deposit and/or redeem with the caller as receiver.
    /// @param sender The approved account.
    /// @param approvalType 0 NONE, 1 DEPOSIT, 2 REDEMPTION, 3 BOTH.
    function approve(address sender, uint8 approvalType) external;
}
