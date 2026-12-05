// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

/// @title MockMultiVault
/// @notice Offline stand-in for the MultiVault reads `QuestScope` makes. Ids follow a prefixed
///         keccak scheme of its own: the caveat treats ids as opaque and only passes them back to
///         the same vault, so the live id algorithm is not needed here. Which terms exist is a
///         test fixture, and so is the default curve id. The caveat never calls the vault's write methods, so the mock has none:
///         the fork suite runs them on the real vault.
contract MockMultiVault {
    mapping(bytes32 => bool) private _created;
    uint256 private _defaultCurveId = 1;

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
}
