import { Implementation } from "@metamask/smart-accounts-kit";
import { getCounterfactualAccountData } from "@metamask/smart-accounts-kit/utils";
import {
  decodeFunctionData,
  encodeFunctionData,
  keccak256,
  parseAbi,
  stringToHex,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";

import { FRAMEWORK, votingEnvironment } from "./framework";
import type { WalletCall } from "./voting-account";

/**
 * The delegation account (DA): a `MultiSigDeleGator` with threshold 1, created
 * with the wallet as its only signer; the browser key is added after
 * (spec/plan/delegation-account.md, "Accounts"; ADR 0032). It holds nothing:
 * it signs delegations and relays and redeems them.
 *
 * DAs are versioned (ADR 0036): v`n` sits at the SimpleFactory CREATE2 address
 * under `keccak256("quest.delegation-manager.v<n>")`, so a wallet whose DA was
 * taken by a stolen key moves to v`n+1` at a clean address. v1 is known before
 * its owner onboards.
 */

/**
 * `MultiSigDeleGator` v1.3.0, the functions this layer calls. Signer changes
 * are `onlyEntryPointOrSelf`: they are the callData of the DA's own user
 * operation.
 */
export const multiSigDeleGatorAbi = parseAbi([
  "function initialize(address[] _signers, uint256 _threshold)",
  "function addSigner(address _newSigner)",
  "function removeSigner(address _oldSigner)",
  "function replaceSigner(address _oldSigner, address _newSigner)",
  "function isSigner(address _addr) view returns (bool)",
  "function getSigners() view returns (address[])",
  "event AddedSigner(address indexed signer)",
  "event ReplacedSigner(address indexed oldSigner, address indexed newSigner)",
  "event RemovedSigner(address indexed signer)",
]);

/** `SimpleFactory.deploy`: CREATE2 of `_bytecode` under `_salt`. */
const simpleFactoryAbi = parseAbi([
  "function deploy(bytes _bytecode, bytes32 _salt) returns (address)",
]);

/** The DA signs alone with any one of its signers (ADR 0032). */
const THRESHOLD = 1n;

/** The CREATE2 salt of DA v`version` (ADR 0036). */
export function managerSalt(version: number): Hex {
  if (!Number.isInteger(version) || version < 1) {
    throw new Error(
      `A delegation account version is an integer from 1, got ${version}`,
    );
  }
  return keccak256(stringToHex(`quest.delegation-manager.v${version}`));
}

export type DelegationAccount = {
  wallet: Address;
  version: number;
  address: Address;
  salt: Hex;
  /** ERC1967Proxy creation code to `MultiSigDeleGatorImpl`, initialized with `[wallet]`, threshold 1. */
  initCode: Hex;
};

/** Counterfactual DA v`version` of `wallet`: its address before any code exists. */
export async function deriveDelegationAccount(
  chainId: number,
  wallet: Address,
  version = 1,
): Promise<DelegationAccount> {
  const salt = managerSalt(version);
  const env = votingEnvironment(chainId);
  const { address, factoryData } = await getCounterfactualAccountData({
    factory: env.SimpleFactory,
    implementations: env.implementations,
    implementation: Implementation.MultiSig,
    deployParams: [[wallet], THRESHOLD],
    deploySalt: salt,
  });
  // The SDK returns `deploy(initCode, salt)` calldata; the init code is its first argument.
  const [initCode] = decodeFunctionData({
    abi: simpleFactoryAbi,
    data: factoryData,
  }).args;
  return { wallet, version, address, salt, initCode };
}

/** Deploys the DA through the framework's SimpleFactory, sent by the wallet. */
export function buildDeployManagerCall(
  dm: DelegationAccount,
): WalletCall & { data: Hex } {
  return {
    to: FRAMEWORK.simpleFactory,
    data: encodeFunctionData({
      abi: simpleFactoryAbi,
      functionName: "deploy",
      args: [dm.initCode, dm.salt],
    }),
    value: 0n,
  };
}

/** The DA's user operation callData that adds a signer (the key of a new browser). */
export function addSignerCallData(signer: Address): Hex {
  return encodeFunctionData({
    abi: multiSigDeleGatorAbi,
    functionName: "addSigner",
    args: [signer],
  });
}

/** The DA's user operation callData that removes a signer (a copied key). */
export function removeSignerCallData(signer: Address): Hex {
  return encodeFunctionData({
    abi: multiSigDeleGatorAbi,
    functionName: "removeSigner",
    args: [signer],
  });
}

/** The DA's user operation callData that swaps a lost key for a new one. */
export function replaceSignerCallData(
  oldSigner: Address,
  newSigner: Address,
): Hex {
  return encodeFunctionData({
    abi: multiSigDeleGatorAbi,
    functionName: "replaceSigner",
    args: [oldSigner, newSigner],
  });
}

export type ManagerState = {
  deployed: boolean;
  walletIsSigner: boolean;
  /** False when no key was asked about. */
  keyIsSigner: boolean;
};

/** Reads whether a DA exists and whether the wallet and the browser key sign for it. */
export async function readManagerState(
  client: Pick<PublicClient, "getCode" | "readContract">,
  { dm, wallet, key }: { dm: Address; wallet: Address; key?: Address },
): Promise<ManagerState> {
  const code = await client.getCode({ address: dm });
  if (!code || code === "0x")
    return { deployed: false, walletIsSigner: false, keyIsSigner: false };
  const isSigner = (addr: Address) =>
    client.readContract({
      address: dm,
      abi: multiSigDeleGatorAbi,
      functionName: "isSigner",
      args: [addr],
    });
  const [walletIsSigner, keyIsSigner] = await Promise.all([
    isSigner(wallet),
    key ? isSigner(key) : Promise.resolve(false),
  ]);
  return { deployed: true, walletIsSigner, keyIsSigner };
}
