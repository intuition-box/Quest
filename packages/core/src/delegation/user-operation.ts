import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  encodeAbiParameters,
  encodeFunctionData,
  http,
  isAddressEqual,
  keccak256,
  parseAbi,
  toHex,
  type Account,
  type Address,
  type Chain,
  type Hex,
  type LocalAccount,
  type Log,
  type PublicClient,
  type Transport,
  type TransactionReceipt,
  type WalletClient,
} from "viem";
import {
  entryPoint07Abi,
  type PackedUserOperation,
} from "viem/account-abstraction";

import { FRAMEWORK, votingEnvironment } from "./framework";
import { refusal, type Preflight } from "./vote";
import type { WalletCall } from "./voting-account";

/**
 * A DeleGator's user operation, signed by any of its signers and sent by any
 * account (spec/plan/delegation-account.md, "Accounts"). A DeleGator executes
 * only for the EntryPoint (`onlyEntryPointOrSelf`); no bundler and no
 * paymaster run on the Intuition chains, so the submitter sends
 * `EntryPoint.handleOps` itself, as its own beneficiary. The operation asks
 * no fee: the account prefunds nothing and its TRUST stays whole; the
 * submitter pays its transaction's gas.
 */
export type PackedUserOp = PackedUserOperation;

/** The DeleGator implementations, by their EIP-712 domain name (`NAME`, v1.3.0). */
export type DeleGatorName = "HybridDeleGator" | "MultiSigDeleGator";

/** `DeleGatorCore` v1.3.0: the nonce at key 0 and the digest its signers sign. */
const deleGatorAbi = parseAbi([
  "function getNonce() view returns (uint256)",
  "function getPackedUserOperationTypedDataHash((address sender, uint256 nonce, bytes initCode, bytes callData, bytes32 accountGasLimits, uint256 preVerificationGas, bytes32 gasFees, bytes paymasterAndData, bytes signature) op) view returns (bytes32)",
]);

/**
 * Gas limits, set rather than estimated: there is no bundler to estimate them.
 * The values ran on 13579 for both DeleGators (step 4 stress test); unused gas
 * costs nothing, since the operation pays no fee.
 */
export const VERIFICATION_GAS = 300_000n;
export const PRE_VERIFICATION_GAS = 60_000n;
/** The EntryPoint's own work around the operation: the outer transaction's margin. */
export const HANDLE_OPS_OVERHEAD = 150_000n;

/** Both 16-byte halves of a packed gas word: `(high << 128) | low`. */
const packed = (high: bigint, low: bigint): Hex =>
  toHex((high << 128n) | low, { size: 32 });

/** EntryPoint v0.7 `getNonce(sender, key)`: answers for a sender with no code yet. */
const entryPointNonceAbi = parseAbi([
  "function getNonce(address sender, uint192 key) view returns (uint256)",
]);

/**
 * The unsigned operation by which `sender` runs `callData`, at its nonce
 * (key 0), with zero fees and no paymaster. With no `initCode` (the default)
 * the account exists and gives its own nonce. With an `initCode` (factory
 * address then its calldata, EntryPoint v0.7) the EntryPoint deploys the
 * account first, so the nonce is read from the EntryPoint: the account has no
 * code to answer.
 */
export async function buildUserOp(
  client: Pick<PublicClient, "readContract">,
  {
    chainId,
    sender,
    callData,
    callGasLimit,
    verificationGasLimit = VERIFICATION_GAS,
    initCode = "0x",
  }: {
    chainId: number;
    sender: Address;
    callData: Hex;
    callGasLimit: bigint;
    verificationGasLimit?: bigint;
    initCode?: Hex;
  },
): Promise<PackedUserOp> {
  votingEnvironment(chainId);
  const nonce =
    initCode === "0x"
      ? await client.readContract({
          address: sender,
          abi: deleGatorAbi,
          functionName: "getNonce",
        })
      : await client.readContract({
          address: FRAMEWORK.entryPoint,
          abi: entryPointNonceAbi,
          functionName: "getNonce",
          args: [sender, 0n],
        });
  return {
    sender,
    nonce,
    initCode,
    callData,
    accountGasLimits: packed(verificationGasLimit, callGasLimit),
    preVerificationGas: PRE_VERIFICATION_GAS,
    gasFees: packed(0n, 0n),
    paymasterAndData: "0x",
    signature: "0x",
  };
}

/**
 * A raw key signs the operation: the digest is read from the account itself
 * (`getPackedUserOperationTypedDataHash`), so the domain cannot drift, and
 * signed without a prefix, the 65-byte ECDSA (v 27 or 28) that both DeleGators
 * recover against their signers.
 */
export async function signUserOpWithKey(
  client: Pick<PublicClient, "readContract">,
  account: LocalAccount,
  op: PackedUserOp,
): Promise<PackedUserOp> {
  if (!account.sign) throw new Error("This account cannot sign a raw digest");
  const hash = await client.readContract({
    address: op.sender,
    abi: deleGatorAbi,
    functionName: "getPackedUserOperationTypedDataHash",
    args: [op],
  });
  return { ...op, signature: await account.sign({ hash }) };
}

/**
 * `DeleGatorCore.PACKED_USER_OP_TYPEHASH` (v1.3.0): the packed fields, the
 * EntryPoint in place of the signature.
 */
const packedUserOpTypes = {
  PackedUserOperation: [
    { name: "sender", type: "address" },
    { name: "nonce", type: "uint256" },
    { name: "initCode", type: "bytes" },
    { name: "callData", type: "bytes" },
    { name: "accountGasLimits", type: "bytes32" },
    { name: "preVerificationGas", type: "uint256" },
    { name: "gasFees", type: "bytes32" },
    { name: "paymasterAndData", type: "bytes" },
    { name: "entryPoint", type: "address" },
  ],
} as const;

/**
 * A wallet signs the operation as EIP-712 typed data on the account's own
 * domain: `name` is the implementation's `NAME`, `version` its
 * `DOMAIN_VERSION` "1", the verifying contract the account (v1.3.0 source).
 */
export async function signUserOpWithWallet(
  wallet: WalletClient<Transport, Chain | undefined, Account>,
  op: PackedUserOp,
  { chainId, accountName }: { chainId: number; accountName: DeleGatorName },
): Promise<PackedUserOp> {
  const { signature: _unsigned, ...fields } = op;
  const signature = await wallet.signTypedData({
    account: wallet.account,
    domain: {
      name: accountName,
      version: "1",
      chainId,
      verifyingContract: op.sender,
    },
    types: packedUserOpTypes,
    primaryType: "PackedUserOperation",
    message: { ...fields, entryPoint: FRAMEWORK.entryPoint },
  });
  return { ...op, signature };
}

/** The 16-byte halves of `accountGasLimits`: verification, then call. */
function gasLimits(op: PackedUserOp): { verification: bigint; call: bigint } {
  const word = BigInt(op.accountGasLimits);
  return { verification: word >> 128n, call: word & ((1n << 128n) - 1n) };
}

/**
 * The `handleOps` transaction for a signed operation, `beneficiary` (the
 * submitter) receiving the fee, zero here. Its gas is given: an estimate
 * cannot see that the EntryPoint must forward the operation's full limits.
 */
export function buildHandleOpsCall(
  op: PackedUserOp,
  beneficiary: Address,
): WalletCall & { data: Hex; gas: bigint } {
  if (op.signature === "0x")
    throw new Error("The user operation is not signed");
  const { verification, call } = gasLimits(op);
  return {
    to: FRAMEWORK.entryPoint,
    data: encodeFunctionData({
      abi: entryPoint07Abi,
      functionName: "handleOps",
      args: [[op], beneficiary],
    }),
    value: 0n,
    gas: verification + call + op.preVerificationGas + HANDLE_OPS_OVERHEAD,
  };
}

/** The operation's hash as EntryPoint v0.7 computes and logs it (`UserOperationLib.hash`). */
export function userOpHash(chainId: number, op: PackedUserOp): Hex {
  const inner = keccak256(
    encodeAbiParameters(
      [
        { type: "address" },
        { type: "uint256" },
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "uint256" },
        { type: "bytes32" },
        { type: "bytes32" },
      ],
      [
        op.sender,
        op.nonce,
        keccak256(op.initCode),
        keccak256(op.callData),
        op.accountGasLimits,
        op.preVerificationGas,
        op.gasFees,
        keccak256(op.paymasterAndData),
      ],
    ),
  );
  return keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "address" }, { type: "uint256" }],
      [inner, FRAMEWORK.entryPoint, BigInt(chainId)],
    ),
  );
}

/** Which operation a receipt is read for: by its hash, or by its sender and nonce. */
export type UserOpKey =
  | { userOpHash: Hex }
  | { sender: Address; nonce: bigint };

const failure = (reason: string): Preflight & { ok: false } => ({
  ok: false,
  reason,
  message: reason,
});

function isOperation(
  key: UserOpKey,
  args: { userOpHash: Hex; sender: Address; nonce: bigint },
): boolean {
  if ("userOpHash" in key) return args.userOpHash === key.userOpHash;
  return isAddressEqual(args.sender, key.sender) && args.nonce === key.nonce;
}

/**
 * Whether the operation landed, from the `handleOps` receipt. The outer
 * transaction succeeds even when the account's call reverts: the EntryPoint
 * reports it in `UserOperationEvent.success` and `UserOperationRevertReason`.
 */
export function userOpOutcome(logs: readonly Log[], key: UserOpKey): Preflight {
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
      isOperation(key, event.args)
    )
      success = event.args.success;
    if (
      event.eventName === "UserOperationRevertReason" &&
      isOperation(key, event.args)
    )
      revert = event.args.revertReason;
  }
  if (success === null)
    return failure("No UserOperationEvent for this operation");
  if (success) return { ok: true };
  return revert && revert !== "0x"
    ? refusal(revert)
    : failure("The account’s call reverted");
}

/** Whoever sends `handleOps` and pays its gas: the delegation account key, or a wallet. */
export type Submitter = {
  address: Address;
  send(
    call: WalletCall & { data: Hex; gas: bigint },
  ): Promise<{ hash: Hex; receipt: TransactionReceipt }>;
};

/** A local key as submitter: it signs and sends the transaction itself, then waits for the receipt. */
export function keySubmitter(
  account: LocalAccount,
  chain: Chain,
  transport: Transport = http(),
): Submitter {
  const wallet = createWalletClient({ account, chain, transport });
  const reader = createPublicClient({ chain, transport });
  return {
    address: account.address,
    async send({ to, data, value, gas }) {
      const hash = await wallet.sendTransaction({ to, data, value, gas });
      return {
        hash,
        receipt: await reader.waitForTransactionReceipt({ hash }),
      };
    },
  };
}

export type UserOpResult = (
  | { ok: true }
  | { ok: false; reason: string; message: string }
) & { hash: Hex };

/**
 * Signs `op`, has `submitter` send it, and reads its outcome from the receipt.
 * `hash` is the `handleOps` transaction's.
 */
export async function runUserOp({
  chainId,
  op,
  sign,
  submitter,
}: {
  chainId: number;
  op: PackedUserOp;
  sign: (op: PackedUserOp) => Promise<PackedUserOp>;
  submitter: Submitter;
}): Promise<UserOpResult> {
  const signed = await sign(op);
  const { hash, receipt } = await submitter.send(
    buildHandleOpsCall(signed, submitter.address),
  );
  // a FailedOp (signature, nonce, gas) reverts the whole transaction: no event to read
  if (receipt.status !== "success")
    return { ...failure("The EntryPoint refused the operation"), hash };
  return {
    ...userOpOutcome(receipt.logs, { userOpHash: userOpHash(chainId, signed) }),
    hash,
  };
}

/** Whether `key` holds the native token to pay `gas` at current fees. */
export async function floatCovers(
  client: Pick<PublicClient, "estimateFeesPerGas" | "getBalance">,
  { key, gas }: { key: Address; gas: bigint },
): Promise<{ ok: true } | { ok: false; need: bigint; have: bigint }> {
  const [{ maxFeePerGas }, have] = await Promise.all([
    client.estimateFeesPerGas(),
    client.getBalance({ address: key }),
  ]);
  const need = gas * maxFeePerGas;
  return have >= need ? { ok: true } : { ok: false, need, have };
}
