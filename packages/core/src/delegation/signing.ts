import type { Delegation } from "@metamask/smart-accounts-kit";
import {
  getDelegationHashOffchain,
  SIGNABLE_DELEGATION_TYPED_DATA,
  toDelegationStruct,
} from "@metamask/smart-accounts-kit/utils";
import {
  bytesToHex,
  type Account,
  type Chain,
  type Hex,
  type Transport,
  type WalletClient,
} from "viem";

import { FRAMEWORK } from "./framework";

/**
 * Signing a delegation or a relay (spec/plan/quest-delegation.md
 * "Delegations"): the wallet signs the EIP-712 payload on the
 * DelegationManager's domain of this chain, with a salt of its own.
 */

export type SignedDelegation = Delegation & { hash: Hex };

/** A fresh 256-bit salt: `disableDelegation` blacklists a hash forever. */
export function freshSalt(): Hex {
  return bytesToHex(globalThis.crypto.getRandomValues(new Uint8Array(32)));
}

/** The EIP-712 payload the wallet signs for a delegation on `chainId`. */
export function delegationTypedData(delegation: Delegation, chainId: number) {
  return {
    domain: {
      name: "DelegationManager",
      version: "1",
      chainId,
      verifyingContract: FRAMEWORK.delegationManager,
    },
    types: SIGNABLE_DELEGATION_TYPED_DATA,
    primaryType: "Delegation",
    message: toDelegationStruct({ ...delegation, signature: "0x" }),
  } as const;
}

/**
 * The wallet signs a delegation's EIP-712 payload. For a delegation its voting
 * account gives, the HybridDeleGator accepts its EOA owner's ECDSA signature
 * (ERC-1271); for a relay the wallet is the delegator itself. Either way the
 * wallet popup is the only signer.
 */
export async function signDelegation(
  wallet: WalletClient<Transport, Chain | undefined, Account>,
  delegation: Delegation,
  chainId: number,
): Promise<SignedDelegation> {
  const signature = await wallet.signTypedData({
    account: wallet.account,
    ...delegationTypedData(delegation, chainId),
  });
  return {
    ...delegation,
    signature,
    hash: getDelegationHashOffchain(delegation),
  };
}
