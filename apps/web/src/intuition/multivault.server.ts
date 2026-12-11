import { multivaultV2Abi } from "@intuition-box/core/intuition/abi";
import {
  formatUnits,
  isAddress,
  isHex,
  parseAbi,
  size,
  type Address,
  type Hex,
} from "viem";

import {
  IdentityVaultDetailsType,
  MultivaultConfig,
  VaultDetailsType,
} from "./vault";
import {
  getMultivaultContract,
  multiVaultContract,
  publicClient,
} from "./viem.server";

/**
 * Server-side Intuition V2 MultiVault reads.
 *
 * V1 → V2:
 *  - vault ids are bytes32 term ids (never BigInt)
 *  - vaults(id) / currentSharePrice(id) take a bonding-curve id
 *    (getBondingCurveConfig().defaultCurveId)
 *  - vaultFees(id) → getVaultFees() (global), generalConfig() → getGeneralConfig()
 *  - atomConfig()/tripleConfig() → getAtomConfig()/getTripleConfig() + getAtomCost()/getTripleCost()
 *  - V1 per-user vault state → getShares(user, id, curve) + convertToAssets(id, curve, shares)
 */

// Extra V2 view fragments not in the shared ABI (verified live on testnet).
const configAbi = parseAbi([
  "function getAtomConfig() view returns ((uint256 atomCreationProtocolFee, uint256 atomWalletDepositFee))",
  "function getTripleConfig() view returns ((uint256 tripleCreationProtocolFee, uint256 atomDepositFractionForTriple))",
]);

/** True when `id` is a bytes32 hex term id. */
export function isTermId(id: unknown): id is Hex {
  return typeof id === "string" && isHex(id) && size(id) === 32;
}

function assertTermId(id: string, label = "term id"): Hex {
  if (!isTermId(id)) {
    throw new Error(`Invalid ${label}: expected a bytes32 hex string`);
  }
  return id;
}

/** MultiVault to read from: the given address if valid, else the configured one. */
function mvFor(contract?: string) {
  return {
    address:
      contract && isAddress(contract)
        ? (contract as Address)
        : multiVaultContract.address,
    abi: multivaultV2Abi,
  } as const;
}

const ratio = (fee: bigint, denominator: bigint) =>
  denominator === 0n ? 0 : Number(fee) / Number(denominator);

async function readGlobalConfig(contract?: string) {
  const mv = mvFor(contract);
  const [general, fees, curve, atomCost, tripleCost, atomConfig, tripleConfig] =
    await Promise.all([
      publicClient.readContract({ ...mv, functionName: "getGeneralConfig" }),
      publicClient.readContract({ ...mv, functionName: "getVaultFees" }),
      publicClient.readContract({
        ...mv,
        functionName: "getBondingCurveConfig",
      }),
      publicClient.readContract({ ...mv, functionName: "getAtomCost" }),
      publicClient.readContract({ ...mv, functionName: "getTripleCost" }),
      publicClient.readContract({
        address: mv.address,
        abi: configAbi,
        functionName: "getAtomConfig",
      }),
      publicClient.readContract({
        address: mv.address,
        abi: configAbi,
        functionName: "getTripleConfig",
      }),
    ]);
  return {
    mv,
    general,
    fees,
    curveId: curve.defaultCurveId,
    atomCost,
    tripleCost,
    atomConfig,
    tripleConfig,
  };
}

async function readVault(
  mv: ReturnType<typeof mvFor>,
  termId: Hex,
  curveId: bigint,
  wallet?: Address,
) {
  const [[totalAssets, totalShares], sharePrice, userShares] =
    await Promise.all([
      publicClient.readContract({
        ...mv,
        functionName: "getVault",
        args: [termId, curveId],
      }),
      publicClient.readContract({
        ...mv,
        functionName: "currentSharePrice",
        args: [termId, curveId],
      }),
      wallet
        ? publicClient.readContract({
            ...mv,
            functionName: "getShares",
            args: [wallet, termId, curveId],
          })
        : Promise.resolve(undefined),
    ]);
  const userAssets =
    userShares === undefined
      ? undefined
      : userShares === 0n
        ? 0n
        : await publicClient.readContract({
            ...mv,
            functionName: "convertToAssets",
            args: [termId, curveId, userShares],
          });
  return { totalAssets, totalShares, sharePrice, userShares, userAssets };
}

export async function getVaultDetails(
  contract: string,
  vid: string,
  wallet?: Address,
  counterVault?: string,
) {
  const termId = assertTermId(vid, "vaultId");
  const counterId = counterVault
    ? assertTermId(counterVault, "counterVault")
    : undefined;

  const cfg = await readGlobalConfig(contract);
  const { general, fees, curveId } = cfg;
  const [vault, counter] = await Promise.all([
    readVault(cfg.mv, termId, curveId, wallet),
    counterId
      ? readVault(cfg.mv, counterId, curveId, wallet)
      : Promise.resolve(undefined),
  ]);

  const feeDenominator = general.feeDenominator;
  const fmt = (v: bigint) => formatUnits(v, 18);

  return {
    assets_sum: vault.totalAssets.toString(),
    formatted_assets_sum: fmt(vault.totalAssets),
    conviction_sum: vault.totalShares.toString(),
    formatted_conviction_sum: fmt(vault.totalShares),
    conviction_price: vault.sharePrice.toString(),
    formatted_conviction_price: fmt(vault.sharePrice),
    entry_fee: fees.entryFee.toString(),
    formatted_entry_fee: ratio(fees.entryFee, feeDenominator).toString(),
    exit_fee: fees.exitFee.toString(),
    formatted_exit_fee: ratio(fees.exitFee, feeDenominator).toString(),
    protocol_fee: fees.protocolFee.toString(),
    formatted_protocol_fee: ratio(fees.protocolFee, feeDenominator).toString(),
    admin: general.admin,
    // V2 has no protocol vault; the protocol multisig receives protocol fees.
    protocol_vault: general.protocolMultisig,
    fee_denominator: feeDenominator.toString(),
    min_deposit: general.minDeposit.toString(),
    formatted_min_deposit: fmt(general.minDeposit),
    min_share: general.minShare.toString(),
    formatted_min_share: fmt(general.minShare),
    atom_cost: cfg.atomCost.toString(),
    formatted_atom_cost: fmt(cfg.atomCost),
    triple_cost: cfg.tripleCost.toString(),
    formatted_triple_cost: fmt(cfg.tripleCost),
    atom_creation_fee: cfg.atomConfig.atomCreationProtocolFee.toString(),
    formatted_atom_creation_fee: fmt(cfg.atomConfig.atomCreationProtocolFee),
    ...(wallet
      ? {
          user_conviction: (vault.userShares ?? 0n).toString(),
          formatted_user_conviction: fmt(vault.userShares ?? 0n),
          user_assets: (vault.userAssets ?? 0n).toString(),
          formatted_user_assets: fmt(vault.userAssets ?? 0n),
        }
      : {}),
    ...(counter
      ? {
          isTriple: true,
          triple_creation_fee:
            cfg.tripleConfig.tripleCreationProtocolFee.toString(),
          formatted_triple_creation_fee: fmt(
            cfg.tripleConfig.tripleCreationProtocolFee,
          ),
          // V1 atomDepositFractionOnTripleCreation has no V2 equivalent.
          atom_deposit_fraction_for_triple:
            cfg.tripleConfig.atomDepositFractionForTriple.toString(),
          formatted_atom_deposit_fraction_for_triple: ratio(
            cfg.tripleConfig.atomDepositFractionForTriple,
            feeDenominator,
          ).toString(),
          against_assets_sum: counter.totalAssets.toString(),
          formatted_against_assets_sum: fmt(counter.totalAssets),
          against_conviction_sum: counter.totalShares.toString(),
          formatted_against_conviction_sum: fmt(counter.totalShares),
          against_conviction_price: counter.sharePrice.toString(),
          formatted_against_conviction_price: fmt(counter.sharePrice),
          ...(wallet
            ? {
                user_conviction_against: (counter.userShares ?? 0n).toString(),
                formatted_user_conviction_against: fmt(
                  counter.userShares ?? 0n,
                ),
                user_assets_against: (counter.userAssets ?? 0n).toString(),
                formatted_user_assets_against: fmt(counter.userAssets ?? 0n),
              }
            : {}),
        }
      : {}),
  } as VaultDetailsType;
}

export async function getIdentityListDetails(
  contract: string,
  vids: string[],
  wallet: Address,
): Promise<IdentityVaultDetailsType[]> {
  const cfg = await readGlobalConfig(contract);
  const { general, fees, curveId } = cfg;
  const fmt = (v: bigint) => formatUnits(v, 18);

  return Promise.all(
    vids.map(async (vid) => {
      const termId = assertTermId(vid, "vault id");
      const vault = await readVault(cfg.mv, termId, curveId, wallet);
      const userShares = vault.userShares ?? 0n;
      const userAssets = vault.userAssets ?? 0n;
      return {
        vault_id: vid,
        assets_sum: vault.totalAssets.toString(),
        formatted_assets_sum: fmt(vault.totalAssets),
        conviction_sum: vault.totalShares.toString(),
        formatted_conviction_sum: fmt(vault.totalShares),
        conviction_price: vault.sharePrice.toString(),
        formatted_conviction_price: fmt(vault.sharePrice),
        user_conviction: userShares.toString(),
        formatted_user_conviction: fmt(userShares),
        user_assets: userAssets.toString(),
        formatted_user_assets: fmt(userAssets),
        entry_fee: fees.entryFee.toString(),
        formatted_entry_fee: fmt(fees.entryFee),
        exit_fee: fees.exitFee.toString(),
        formatted_exit_fee: fmt(fees.exitFee),
        protocol_fee: fees.protocolFee.toString(),
        formatted_protocol_fee: fmt(fees.protocolFee),
        admin: general.admin,
        protocol_vault: general.protocolMultisig,
        fee_denominator: general.feeDenominator.toString(),
        formatted_fee_denominator: fmt(general.feeDenominator),
        min_deposit: general.minDeposit.toString(),
        formatted_min_deposit: fmt(general.minDeposit),
        min_share: general.minShare.toString(),
        formatted_min_share: fmt(general.minShare),
        atom_cost: cfg.atomCost.toString(),
        formatted_atom_cost: fmt(cfg.atomCost),
        atom_creation_fee: cfg.atomConfig.atomCreationProtocolFee.toString(),
        formatted_atom_creation_fee: fmt(
          cfg.atomConfig.atomCreationProtocolFee,
        ),
      } as IdentityVaultDetailsType;
    }),
  );
}

export async function getMultiVaultConfig(contract: string) {
  const { general, fees, atomCost, atomConfig } =
    await readGlobalConfig(contract);
  const fmt = (v: bigint) => formatUnits(v, 18);
  return {
    admin: general.admin,
    protocol_vault: general.protocolMultisig,
    fee_denominator: general.feeDenominator.toString(),
    formatted_fee_denominator: fmt(general.feeDenominator),
    min_deposit: general.minDeposit.toString(),
    formatted_min_deposit: fmt(general.minDeposit),
    min_share: general.minShare.toString(),
    formatted_min_share: fmt(general.minShare),
    entry_fee: fees.entryFee.toString(),
    formatted_entry_fee: fmt(fees.entryFee),
    exit_fee: fees.exitFee.toString(),
    formatted_exit_fee: fmt(fees.exitFee),
    protocol_fee: fees.protocolFee.toString(),
    formatted_protocol_fee: fmt(fees.protocolFee),
    atom_cost: atomCost.toString(),
    formatted_atom_cost: fmt(atomCost),
    atom_creation_fee: atomConfig.atomCreationProtocolFee.toString(),
    formatted_atom_creation_fee: fmt(atomConfig.atomCreationProtocolFee),
  } as MultivaultConfig;
}

/** [entryFee, exitFee, protocolFee] — global in V2. */
export async function getFees() {
  const { entryFee, exitFee, protocolFee } =
    await getMultivaultContract.read.getVaultFees();
  return [entryFee, exitFee, protocolFee];
}

/** [admin, protocolMultisig, feeDenominator, minDeposit, minShare] */
export async function getGeneralConfig() {
  const g = await getMultivaultContract.read.getGeneralConfig();
  return [
    g.admin,
    g.protocolMultisig,
    g.feeDenominator,
    g.minDeposit,
    g.minShare,
  ];
}

export async function getAtomCost() {
  return getMultivaultContract.read.getAtomCost();
}

export async function getTripleCost() {
  return getMultivaultContract.read.getTripleCost();
}

/** [atomCreationProtocolFee, atomWalletDepositFee] */
export async function getAtomConfig() {
  const c = await publicClient.readContract({
    address: multiVaultContract.address,
    abi: configAbi,
    functionName: "getAtomConfig",
  });
  return [c.atomCreationProtocolFee, c.atomWalletDepositFee];
}

/** [tripleCreationProtocolFee, atomDepositFractionForTriple] */
export async function getTripleConfig() {
  const c = await publicClient.readContract({
    address: multiVaultContract.address,
    abi: configAbi,
    functionName: "getTripleConfig",
  });
  return [c.tripleCreationProtocolFee, c.atomDepositFractionForTriple];
}

/**
 * V2 replacement for V1 triple-hash lookups: the triple id
 * is deterministic from its three bytes32 term ids; check existence with
 * {@link termExists}.
 */
export async function getTripleId(
  subjectId: Hex,
  predicateId: Hex,
  objectId: Hex,
): Promise<Hex> {
  return getMultivaultContract.read.calculateTripleId([
    assertTermId(subjectId, "subjectId"),
    assertTermId(predicateId, "predicateId"),
    assertTermId(objectId, "objectId"),
  ]);
}

export async function termExists(termId: Hex): Promise<boolean> {
  return getMultivaultContract.read.isTermCreated([assertTermId(termId)]);
}
