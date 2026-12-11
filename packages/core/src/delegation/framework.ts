import {
  getSmartAccountsEnvironment,
  type SmartAccountsEnvironment,
} from "@metamask/smart-accounts-kit";
import { overrideDeployedEnvironment } from "@metamask/smart-accounts-kit/utils";
import type { Address } from "viem";

import { intuitionMainnet, intuitionTestnet } from "../intuition/network";

/**
 * Delegation Framework v1.3.0 on the Intuition chains.
 *
 * The Smart Accounts Kit ships no deployment map for 13579 or 1155. The
 * framework is CREATE2-deployed, so its chain-1 v1.3.0 environment carries the
 * same addresses; each one used here was checked with `cast code` on both
 * chains (ADR 0012).
 */
const FRAMEWORK_VERSION = "1.3.0";
const VERIFIED_CHAINS: readonly number[] = [
  intuitionTestnet.id,
  intuitionMainnet.id,
];

const canonical = getSmartAccountsEnvironment(1, FRAMEWORK_VERSION);

const injected = new Set<number>();

/** The framework environment for an Intuition chain, injected once into the SDK. */
export function votingEnvironment(chainId: number): SmartAccountsEnvironment {
  if (!VERIFIED_CHAINS.includes(chainId)) {
    throw new Error(
      `Delegation Framework ${FRAMEWORK_VERSION} is not verified on chain ${chainId}`,
    );
  }
  if (!injected.has(chainId)) {
    overrideDeployedEnvironment(chainId, FRAMEWORK_VERSION, canonical);
    injected.add(chainId);
  }
  return getSmartAccountsEnvironment(chainId, FRAMEWORK_VERSION);
}

/** The framework contracts this layer calls, by role. */
export const FRAMEWORK: {
  delegationManager: Address;
  hybridDeleGatorImpl: Address;
  /** The delegation account's implementation (ADR 0032). */
  multiSigDeleGatorImpl: Address;
  simpleFactory: Address;
  entryPoint: Address;
  /** The code a wallet upgraded with EIP-7702 points to (ADR 0101). */
  eip7702DeleGatorImpl: Address;
  enforcers: {
    /** A delegation's expiry (ADR 0012). */
    timestamp: Address;
    /** The agent's permissions (ADR 0102): the contract, the methods, the receiver, the total spent, who redeems. */
    allowedTargets: Address;
    allowedMethods: Address;
    allowedCalldata: Address;
    nativeTokenTransferAmount: Address;
    redeemer: Address;
  };
} = {
  delegationManager: canonical.DelegationManager,
  hybridDeleGatorImpl: canonical.implementations.HybridDeleGatorImpl,
  multiSigDeleGatorImpl: canonical.implementations.MultiSigDeleGatorImpl,
  simpleFactory: canonical.SimpleFactory,
  entryPoint: canonical.EntryPoint,
  eip7702DeleGatorImpl: canonical.implementations.EIP7702StatelessDeleGatorImpl,
  enforcers: {
    timestamp: canonical.caveatEnforcers.TimestampEnforcer,
    allowedTargets: canonical.caveatEnforcers.AllowedTargetsEnforcer,
    allowedMethods: canonical.caveatEnforcers.AllowedMethodsEnforcer,
    allowedCalldata: canonical.caveatEnforcers.AllowedCalldataEnforcer,
    nativeTokenTransferAmount:
      canonical.caveatEnforcers.NativeTokenTransferAmountEnforcer,
    redeemer: canonical.caveatEnforcers.RedeemerEnforcer,
  },
};
