import { signUserOperation } from "@metamask/smart-accounts-kit/actions";
import {
  decodeEventLog,
  encodeFunctionData,
  isAddressEqual,
  parseAbi,
  type Account,
  type Address,
  type Chain,
  type Hex,
  type Log,
  type PublicClient,
  type Transport,
  type WalletClient,
} from "viem";
import {
  entryPoint07Abi,
  getUserOperationHash,
  toPackedUserOperation,
  type UserOperation,
} from "viem/account-abstraction";

import { FRAMEWORK, votingEnvironment } from "./framework";
import { refusal, type Preflight } from "./vote";
import type { WalletCall } from "./voting-account";

/**
 * The voting account's own operations, the ones only it can make: disabling
 * a delegation it gave (ADR 0012) and sending its budget back to the wallet
 * (ADR 0012). A HybridDeleGator executes only for the EntryPoint
 * (`onlyEntryPointOrSelf`); no bundler runs on 13579, so the wallet signs the
 * account's user operation and sends `EntryPoint.handleOps` itself, as its
 * own beneficiary. The operation asks no fee: the voting account prefunds
 * nothing and its TRUST stays whole; the wallet pays its own transaction's gas.
 */

/** `DeleGatorCore.execute(ModeCode, bytes)`, `onlyEntryPointOrSelf`. */
export const accountAbi = parseAbi([
  "function execute(bytes32 mode, bytes executionCalldata)",
]);

/**
 * Gas limits, set rather than estimated: there is no bundler to estimate them.
 * A one-delegation revocation used 149,222 gas in all (`handleOps` included)
 * on a 13579 fork (ADR 0012); unused gas costs nothing, since the operation
 * pays no fee.
 */
const VERIFICATION_GAS = 200_000n;
/** The EntryPoint's own work around the operation: the outer transaction's margin. */
const HANDLE_OPS_OVERHEAD = 150_000n;

/**
 * The unsigned user operation by which `votingAccount` runs `callData` (an
 * `execute`), at its EntryPoint nonce (key 0), with zero fees.
 */
export async function buildAccountUserOp(
  client: Pick<PublicClient, "readContract">,
  {
    chainId,
    votingAccount,
    callData,
    callGasLimit,
  }: {
    chainId: number;
    votingAccount: Address;
    callData: Hex;
    callGasLimit: bigint;
  },
): Promise<UserOperation<"0.7">> {
  votingEnvironment(chainId);
  const nonce = await client.readContract({
    address: FRAMEWORK.entryPoint,
    abi: entryPoint07Abi,
    functionName: "getNonce",
    args: [votingAccount, 0n],
  });
  return {
    sender: votingAccount,
    nonce,
    callData,
    callGasLimit,
    verificationGasLimit: VERIFICATION_GAS,
    preVerificationGas: 0n,
    maxFeePerGas: 0n,
    maxPriorityFeePerGas: 0n,
    signature: "0x",
  };
}

/**
 * The wallet signs its voting account's user operation: the HybridDeleGator
 * checks its EOA owner's signature over the EIP-712 `PackedUserOperation`
 * payload on the account's own domain (the SDK's `signUserOperation`).
 */
export async function signAccountUserOp(
  wallet: WalletClient<Transport, Chain | undefined, Account>,
  {
    chainId,
    userOperation,
  }: { chainId: number; userOperation: UserOperation<"0.7"> },
): Promise<UserOperation<"0.7">> {
  const { signature: _unsigned, ...unsigned } = userOperation;
  const signature = await signUserOperation(wallet, {
    account: wallet.account,
    userOperation: unsigned,
    entryPoint: { address: FRAMEWORK.entryPoint },
    chainId,
    address: userOperation.sender,
    name: "HybridDeleGator",
  });
  return { ...userOperation, signature };
}

/**
 * The wallet's own `handleOps` transaction for a signed operation, the
 * wallet as beneficiary. Its gas is given: an estimate cannot see that the
 * EntryPoint must forward the operation's full limits.
 */
export function buildHandleOpsCall({
  userOperation,
  beneficiary,
}: {
  userOperation: UserOperation<"0.7">;
  beneficiary: Address;
}): WalletCall & { data: Hex; gas: bigint } {
  if (userOperation.signature === "0x")
    throw new Error("The user operation is not signed");
  return {
    to: FRAMEWORK.entryPoint,
    data: encodeFunctionData({
      abi: entryPoint07Abi,
      functionName: "handleOps",
      args: [[toPackedUserOperation(userOperation)], beneficiary],
    }),
    value: 0n,
    gas:
      userOperation.verificationGasLimit +
      userOperation.callGasLimit +
      HANDLE_OPS_OVERHEAD,
  };
}

/** The operation's hash as EntryPoint v0.7 computes it: the key of its receipt events. */
export function accountUserOpHash(
  chainId: number,
  userOperation: UserOperation<"0.7">,
): Hex {
  return getUserOperationHash({
    chainId,
    entryPointAddress: FRAMEWORK.entryPoint,
    entryPointVersion: "0.7",
    userOperation,
  });
}

const failure = (reason: string): Preflight => ({
  ok: false,
  reason,
  message: reason,
});

/**
 * Whether the operation landed, from the `handleOps` receipt. The outer
 * transaction succeeds even when the account's call reverts: the EntryPoint
 * reports it in `UserOperationEvent.success` and `UserOperationRevertReason`.
 */
export function accountOpOutcome(
  logs: readonly Log[],
  userOpHash: Hex,
): Preflight {
  let success: boolean | null = null;
  let revert: Hex | null = null;
  for (const log of logs) {
    if (!isAddressEqual(log.address, FRAMEWORK.entryPoint)) continue;
    let event;
    try {
      event = decodeEventLog({
        abi: entryPoint07Abi,
        data: log.data,
        topics: log.topics,
      });
    } catch {
      continue; // another EntryPoint event (Deposited, BeforeExecution): not an outcome
    }
    if (
      event.eventName === "UserOperationEvent" &&
      event.args.userOpHash === userOpHash
    )
      success = event.args.success;
    if (
      event.eventName === "UserOperationRevertReason" &&
      event.args.userOpHash === userOpHash
    ) {
      revert = event.args.revertReason;
    }
  }
  if (success === null)
    return failure("No UserOperationEvent for this operation");
  if (success) return { ok: true };
  return revert
    ? refusal(revert)
    : failure("The voting account’s call reverted");
}
