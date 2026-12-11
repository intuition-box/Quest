import type { Delegation } from "@metamask/smart-accounts-kit";
import { getDelegationHashOffchain } from "@metamask/smart-accounts-kit/utils";
import {
  bytesToHex,
  encodeAbiParameters,
  encodeFunctionData,
  hashTypedData,
  hexToBytes,
  keccak256,
  parseAbi,
  stringToHex,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import {
  toPackedUserOperation,
  type UserOperation,
} from "viem/account-abstraction";

import { buildAccountUserOp } from "./account-operation";
import { delegationTypedData, type SignedDelegation } from "./signing";

/**
 * The browser key (ADR 0028): a P-256 key the browser keeps, non-extractable,
 * registered as a second signer of the voting account (HybridDeleGator
 * `addKey`). It signs what the voting account signs: delegations and its user
 * operations, with no wallet popup. The wallet (the account's owner) stays a
 * signer and removes the key at any time.
 *
 * Signature format, `HybridDeleGator._isValidSignature` for 96 bytes:
 * `abi.encode(keccak256(keyId), r, s)` over `sha256(hash)`, with `s ≤ n/2`.
 */

/** The curve's order and its half: the verifier refuses a high `s` (malleability). */
const P256_N =
  0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const P256_N_DIV_2 = P256_N / 2n;

export const hybridKeyAbi = parseAbi([
  "function addKey(string keyId, uint256 x, uint256 y)",
  "function removeKey(string keyId)",
  "function getKey(string keyId) view returns (uint256 x, uint256 y)",
  "function getPackedUserOperationTypedDataHash((address sender, uint256 nonce, bytes initCode, bytes callData, bytes32 accountGasLimits, uint256 preVerificationGas, bytes32 gasFees, bytes paymasterAndData, bytes signature) userOp) view returns (bytes32)",
  "function isValidSignature(bytes32 hash, bytes signature) view returns (bytes4)",
]);

/** A browser key: its private half never leaves WebCrypto. */
export type BrowserKey = {
  /** The id the voting account registers it under: unique per key. */
  keyId: string;
  x: bigint;
  y: bigint;
  privateKey: CryptoKey;
};

/**
 * Verification gas of a user operation the key signs. 13579 and 1155 have the
 * P-256 precompile (RIP-7212, `0x100`) and the framework's verifier uses it: a
 * whole `isValidSignature` with the key is about 40k gas on a fork with the
 * precompile (`anvil --odyssey`), so the limit of a wallet-signed operation is
 * enough. A plain anvil fork lacks the precompile, runs the Solidity verifier
 * (about 253k) and exceeds this limit: fork tests need `--odyssey`.
 */
const KEY_VERIFICATION_GAS = 200_000n;

/** Call gas for `addKey` (a curve check and three storage writes) and `removeKey`. */
const KEY_CALL_GAS = 300_000n;

/** A new key, its private half non-extractable: the page can sign with it, never read it. */
export async function createBrowserKey(): Promise<BrowserKey> {
  const pair = await globalThis.crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign", "verify"],
  );
  const raw = new Uint8Array(
    await globalThis.crypto.subtle.exportKey("raw", pair.publicKey),
  );
  // uncompressed point: 0x04 || x || y
  const x = BigInt(bytesToHex(raw.slice(1, 33)));
  const y = BigInt(bytesToHex(raw.slice(33, 65)));
  return {
    keyId: `quest-browser-${bytesToHex(raw.slice(1, 9)).slice(2)}`,
    x,
    y,
    privateKey: pair.privateKey,
  };
}

/** The 96-byte signature the voting account accepts for `hash`, made by the browser key. */
export async function signHashWithKey(
  key: Pick<BrowserKey, "keyId" | "privateKey">,
  hash: Hex,
): Promise<Hex> {
  // WebCrypto hashes the message with SHA-256 first: the verifier checks sha256(hash)
  const sig = new Uint8Array(
    await globalThis.crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      key.privateKey,
      new Uint8Array(hexToBytes(hash)),
    ),
  );
  const r = BigInt(bytesToHex(sig.slice(0, 32)));
  let s = BigInt(bytesToHex(sig.slice(32, 64)));
  if (s > P256_N_DIV_2) s = P256_N - s;
  return encodeAbiParameters(
    [{ type: "bytes32" }, { type: "uint256" }, { type: "uint256" }],
    [keccak256(stringToHex(key.keyId)), r, s],
  );
}

/** A delegation the voting account gives, signed by the browser key instead of the wallet. */
export async function signDelegationWithKey(
  key: Pick<BrowserKey, "keyId" | "privateKey">,
  delegation: Delegation,
  chainId: number,
): Promise<SignedDelegation> {
  const signature = await signHashWithKey(
    key,
    hashTypedData(delegationTypedData(delegation, chainId)),
  );
  return {
    ...delegation,
    signature,
    hash: getDelegationHashOffchain(delegation),
  };
}

/** The voting account's user operation, signed by the browser key (the account computes the payload's hash). */
export async function signAccountUserOpWithKey(
  client: Pick<PublicClient, "readContract">,
  key: Pick<BrowserKey, "keyId" | "privateKey">,
  userOperation: UserOperation<"0.7">,
): Promise<UserOperation<"0.7">> {
  // the limits are part of what is signed: raised before hashing
  const op = {
    ...userOperation,
    verificationGasLimit:
      KEY_VERIFICATION_GAS > userOperation.verificationGasLimit
        ? KEY_VERIFICATION_GAS
        : userOperation.verificationGasLimit,
  };
  const hash = await client.readContract({
    address: op.sender,
    abi: hybridKeyAbi,
    functionName: "getPackedUserOperationTypedDataHash",
    args: [toPackedUserOperation({ ...op, signature: "0x" })],
  });
  return { ...op, signature: await signHashWithKey(key, hash) };
}

/** The unsigned user operation that registers `key` on the voting account; the wallet signs it. */
export function buildAddKeyUserOp(
  client: Pick<PublicClient, "readContract">,
  {
    chainId,
    votingAccount,
    key,
  }: {
    chainId: number;
    votingAccount: Address;
    key: Pick<BrowserKey, "keyId" | "x" | "y">;
  },
): Promise<UserOperation<"0.7">> {
  // `addKey` is onlyEntryPointOrSelf: the EntryPoint calls it directly
  const callData = encodeFunctionData({
    abi: hybridKeyAbi,
    functionName: "addKey",
    args: [key.keyId, key.x, key.y],
  });
  return buildAccountUserOp(client, {
    chainId,
    votingAccount,
    callData,
    callGasLimit: KEY_CALL_GAS,
  });
}

/** The unsigned user operation that removes the key `keyId` from the voting account. */
export function buildRemoveKeyUserOp(
  client: Pick<PublicClient, "readContract">,
  {
    chainId,
    votingAccount,
    keyId,
  }: { chainId: number; votingAccount: Address; keyId: string },
): Promise<UserOperation<"0.7">> {
  const callData = encodeFunctionData({
    abi: hybridKeyAbi,
    functionName: "removeKey",
    args: [keyId],
  });
  return buildAccountUserOp(client, {
    chainId,
    votingAccount,
    callData,
    callGasLimit: KEY_CALL_GAS,
  });
}

/** Whether the voting account has `key` registered, at these coordinates. */
export async function isKeyRegistered(
  client: Pick<PublicClient, "readContract" | "getCode">,
  votingAccount: Address,
  key: Pick<BrowserKey, "keyId" | "x" | "y">,
): Promise<boolean> {
  const code = await client.getCode({ address: votingAccount });
  if (!code || code === "0x") return false;
  const [x, y] = await client.readContract({
    address: votingAccount,
    abi: hybridKeyAbi,
    functionName: "getKey",
    args: [key.keyId],
  });
  return x === key.x && y === key.y;
}
