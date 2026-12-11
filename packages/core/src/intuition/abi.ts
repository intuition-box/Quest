import { parseAbi } from "viem";

/**
 * Intuition V2 MultiVault ABI (subset used by this app).
 * Fragments verified against the V2 contracts (intuition skill).
 * All term / atom / triple IDs are bytes32.
 */
export const multivaultV2Abi = parseAbi([
  // costs & config
  "function getAtomCost() view returns (uint256)",
  "function getTripleCost() view returns (uint256)",
  "function getBondingCurveConfig() view returns ((address registry, uint256 defaultCurveId))",
  "function getGeneralConfig() view returns ((address admin, address protocolMultisig, uint256 feeDenominator, address trustBonding, uint256 minDeposit, uint256 minShare, uint256 atomDataMaxLength, uint256 feeThreshold))",
  "function getVaultFees() view returns ((uint256 entryFee, uint256 exitFee, uint256 protocolFee))",

  // terms
  "function atom(bytes32 atomId) view returns (bytes)",
  "function isAtom(bytes32 atomId) view returns (bool)",
  "function isTriple(bytes32 id) view returns (bool)",
  "function isTermCreated(bytes32 id) view returns (bool)",
  "function triple(bytes32 tripleId) view returns (bytes32, bytes32, bytes32)",
  "function getCounterIdFromTripleId(bytes32 tripleId) pure returns (bytes32)",
  "function getVaultType(bytes32 termId) view returns (uint8)",
  "function calculateAtomId(bytes data) pure returns (bytes32)",
  "function calculateTripleId(bytes32 subjectId, bytes32 predicateId, bytes32 objectId) pure returns (bytes32)",

  // vault state
  "function getVault(bytes32 termId, uint256 curveId) view returns (uint256 totalAssets, uint256 totalShares)",
  "function getShares(address account, bytes32 termId, uint256 curveId) view returns (uint256)",
  "function maxRedeem(address sender, bytes32 termId, uint256 curveId) view returns (uint256)",
  "function currentSharePrice(bytes32 termId, uint256 curveId) view returns (uint256)",
  "function convertToAssets(bytes32 termId, uint256 curveId, uint256 shares) view returns (uint256)",
  "function previewDeposit(bytes32 termId, uint256 curveId, uint256 assets) view returns (uint256 shares, uint256 assetsAfterFees)",
  "function previewRedeem(bytes32 termId, uint256 curveId, uint256 shares) view returns (uint256 assetsAfterFees, uint256 sharesUsed)",

  // writes
  "function createAtoms(bytes[] atomDatas, uint256[] assets) payable returns (bytes32[])",
  "function createTriples(bytes32[] subjectIds, bytes32[] predicateIds, bytes32[] objectIds, uint256[] assets) payable returns (bytes32[])",
  "function deposit(address receiver, bytes32 termId, uint256 curveId, uint256 minShares) payable returns (uint256)",
  "function redeem(address receiver, bytes32 termId, uint256 curveId, uint256 shares, uint256 minAssets) returns (uint256)",
  "function depositBatch(address receiver, bytes32[] termIds, uint256[] curveIds, uint256[] assets, uint256[] minShares) payable returns (uint256[])",
  "function redeemBatch(address receiver, bytes32[] termIds, uint256[] curveIds, uint256[] shares, uint256[] minAssets) returns (uint256[])",
  "function approve(address sender, uint8 approvalType)",
]);

/** getVaultType() result */
export const VaultType = { ATOM: 0, TRIPLE: 1, COUNTER_TRIPLE: 2 } as const;
