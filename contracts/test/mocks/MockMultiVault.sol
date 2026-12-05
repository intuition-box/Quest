// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

/// @title MockMultiVault
/// @notice Offline stand-in for the MultiVault surface `QuestScope` uses. Ids follow a prefixed
///         keccak scheme of its own: the caveat treats ids as opaque and only passes them back to
///         the same vault, so the live id algorithm is not needed here. Deposits mint one share
///         per wei; redemptions burn shares and pay the receiver 99% of them in wei (a 1% exit
///         fee), so the tests see fees without a bonding curve.
contract MockMultiVault {
    /// @notice The receiver holds fewer shares than the redemption burns.
    error InsufficientShares(uint256 held, uint256 burned);
    /// @notice The batch assets do not add up to `msg.value`.
    error ValueMismatch(uint256 assets, uint256 value);
    /// @notice The native transfer to the receiver failed.
    error PayoutFailed();

    mapping(address => mapping(bytes32 => mapping(uint256 => uint256))) private _shares;

    address private _curveRegistry = address(0xC047FE);
    uint256 private _defaultCurveId = 1;

    function calculateTripleId(bytes32 subjectId, bytes32 predicateId, bytes32 objectId) public pure returns (bytes32) {
        return keccak256(abi.encodePacked("MOCK_TRIPLE", subjectId, predicateId, objectId));
    }

    function getCounterIdFromTripleId(bytes32 tripleId) public pure returns (bytes32) {
        return keccak256(abi.encodePacked("MOCK_COUNTER", tripleId));
    }

    function getShares(address account, bytes32 termId, uint256 curveId) external view returns (uint256) {
        return _shares[account][termId][curveId];
    }

    function getBondingCurveConfig() external view returns (address, uint256) {
        return (_curveRegistry, _defaultCurveId);
    }

    function deposit(address receiver, bytes32 termId, uint256 curveId, uint256) external payable returns (uint256) {
        _shares[receiver][termId][curveId] += msg.value;
        return msg.value;
    }

    function redeem(address receiver, bytes32 termId, uint256 curveId, uint256 shares, uint256)
        external
        returns (uint256 assets)
    {
        assets = _burn(receiver, termId, curveId, shares);
        _pay(receiver, assets);
    }

    function depositBatch(
        address receiver,
        bytes32[] calldata termIds,
        uint256[] calldata curveIds,
        uint256[] calldata assets,
        uint256[] calldata
    ) external payable returns (uint256[] memory shares) {
        uint256 total;
        shares = new uint256[](termIds.length);
        for (uint256 i; i < termIds.length; ++i) {
            _shares[receiver][termIds[i]][curveIds[i]] += assets[i];
            shares[i] = assets[i];
            total += assets[i];
        }
        if (total != msg.value) revert ValueMismatch(total, msg.value);
    }

    function redeemBatch(
        address receiver,
        bytes32[] calldata termIds,
        uint256[] calldata curveIds,
        uint256[] calldata shares,
        uint256[] calldata
    ) external returns (uint256[] memory assets) {
        uint256 total;
        assets = new uint256[](termIds.length);
        for (uint256 i; i < termIds.length; ++i) {
            assets[i] = _burn(receiver, termIds[i], curveIds[i], shares[i]);
            total += assets[i];
        }
        _pay(receiver, total);
    }

    /// @notice Test fixture: sets an account's share balance on a term.
    function setShares(address account, bytes32 termId, uint256 curveId, uint256 amount) external {
        _shares[account][termId][curveId] = amount;
    }

    /// @notice Test fixture: changes the default curve id (governance-configurable live).
    function setDefaultCurveId(uint256 curveId) external {
        _defaultCurveId = curveId;
    }

    function _burn(address receiver, bytes32 termId, uint256 curveId, uint256 shares) private returns (uint256) {
        uint256 held = _shares[receiver][termId][curveId];
        if (shares > held) revert InsufficientShares(held, shares);
        _shares[receiver][termId][curveId] = held - shares;
        return shares * 99 / 100;
    }

    function _pay(address receiver, uint256 amount) private {
        (bool ok,) = receiver.call{value: amount}("");
        if (!ok) revert PayoutFailed();
    }
}
