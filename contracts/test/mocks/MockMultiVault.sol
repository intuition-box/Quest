// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

/// @title MockMultiVault
/// @notice Offline stand-in for the MultiVault reads `QuestVoteEnforcer` makes. Ids follow a
///         prefixed keccak scheme of its own: the enforcer treats ids as opaque and only passes
///         them back to the same vault, so the live id algorithm is not needed here. Which terms
///         exist, their vault type, share balances and the default curve id are test fixtures.
///         The enforcer never calls the vault's write methods, so the mock has none: the fork
///         suite runs them on the real vault.
contract MockMultiVault {
    mapping(bytes32 => bool) private _created;
    mapping(bytes32 => uint8) private _vaultType;
    mapping(address => mapping(bytes32 => mapping(uint256 => uint256))) private _shares;
    uint256 private _defaultCurveId = 1;

    /// @notice Mock atom id: a prefixed keccak of the data.
    function calculateAtomId(bytes memory data) public pure returns (bytes32) {
        return keccak256(abi.encodePacked("MOCK_ATOM", data));
    }

    /// @notice Mock triple id: a prefixed keccak of the three ids.
    function calculateTripleId(bytes32 subjectId, bytes32 predicateId, bytes32 objectId) public pure returns (bytes32) {
        return keccak256(abi.encodePacked("MOCK_TRIPLE", subjectId, predicateId, objectId));
    }

    /// @notice Mock counter-triple id: a prefixed keccak of the triple id.
    function getCounterIdFromTripleId(bytes32 tripleId) public pure returns (bytes32) {
        return keccak256(abi.encodePacked("MOCK_COUNTER", tripleId));
    }

    /// @notice Whether the fixture marked the term as created.
    function isTermCreated(bytes32 termId) external view returns (bool) {
        return _created[termId];
    }

    /// @notice The fixture's vault type; reverts for an uncreated term, as the real vault does.
    function getVaultType(bytes32 termId) external view returns (uint8) {
        require(_created[termId], "MockMultiVault: term does not exist");
        return _vaultType[termId];
    }

    /// @notice The fixture's share balance.
    function getShares(address account, bytes32 termId, uint256 curveId) external view returns (uint256) {
        return _shares[account][termId][curveId];
    }

    /// @notice The curve registry (a fixed placeholder) and the default curve id.
    function getBondingCurveConfig() external view returns (address, uint256) {
        return (address(0xC047FE), _defaultCurveId);
    }

    /// @notice Test fixture: changes the default curve id (governance-configurable live).
    function setDefaultCurveId(uint256 curveId) external {
        _defaultCurveId = curveId;
    }

    /// @notice Test fixture: marks a term as created, or not.
    function setTermCreated(bytes32 termId, bool created) external {
        _created[termId] = created;
    }

    /// @notice Test fixture: sets a created term's vault type (0 atom, 1 triple, 2 counter-triple).
    function setVaultType(bytes32 termId, uint8 vaultType) external {
        _vaultType[termId] = vaultType;
    }

    /// @notice Test fixture: sets a share balance.
    function setShares(address account, bytes32 termId, uint256 curveId, uint256 shares) external {
        _shares[account][termId][curveId] = shares;
    }
}
