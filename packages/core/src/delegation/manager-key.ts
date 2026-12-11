import type { Delegation } from "@metamask/smart-accounts-kit";
import { getDelegationHashOffchain } from "@metamask/smart-accounts-kit/utils";
import { hashTypedData, type Address, type Hex } from "viem";
import {
  generatePrivateKey,
  privateKeyToAccount,
  type PrivateKeyAccount,
} from "viem/accounts";

import { delegationTypedData, type SignedDelegation } from "./signing";

/**
 * The browser key of the delegation account (ADR 0032, spec/plan/delegation-account.md
 * "Accounts"): a random secp256k1 key per browser, a signer of the wallet's
 * `MultiSigDeleGator`, and an EOA holding a small gas float to submit the
 * delegation account's user operations itself.
 *
 * Trade-off: the key is extractable, a plain private key kept in IndexedDB,
 * unlike ADR 0028's non-extractable P-256 key. ADR 0032 accepts it: the
 * delegation account holds no funds and has no power over the voting account, the float
 * is small, and the wallet removes a copied key (`removeSigner`).
 */

export type ManagerKey = {
  /** The key's EOA: the signer the delegation account registers, and the account paying its gas. */
  address: Address;
  privateKey: Hex;
};

/** A new random key. */
export function createManagerKey(): ManagerKey {
  const privateKey = generatePrivateKey();
  return { address: privateKeyToAccount(privateKey).address, privateKey };
}

/** The key as a viem account, to sign and to send transactions from its float. */
export function keyAccount(
  key: Pick<ManagerKey, "privateKey">,
): PrivateKeyAccount {
  return privateKeyToAccount(key.privateKey);
}

/**
 * A delegation the delegation account gives, signed by the key. The `MultiSigDeleGator`
 * checks ERC-1271 by `ECDSA.recover` over the hash it is given, the
 * DelegationManager's EIP-712 digest, so the key signs that digest raw (65
 * bytes, no EIP-191 prefix), not the typed data through a wallet.
 */
export async function signDelegationWithKey(
  key: Pick<ManagerKey, "privateKey">,
  delegation: Delegation,
  chainId: number,
): Promise<SignedDelegation> {
  const signature = await keyAccount(key).sign({
    hash: hashTypedData(delegationTypedData(delegation, chainId)),
  });
  return {
    ...delegation,
    signature,
    hash: getDelegationHashOffchain(delegation),
  };
}
