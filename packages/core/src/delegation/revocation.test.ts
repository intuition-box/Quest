import {
  ExecutionMode,
  ROOT_AUTHORITY,
  type Delegation,
} from "@metamask/smart-accounts-kit";
import { toDelegationStruct } from "@metamask/smart-accounts-kit/utils";
// @vitest-environment node
import { readFileSync } from "node:fs";
import {
  createWalletClient,
  custom,
  decodeAbiParameters,
  decodeFunctionData,
  encodeAbiParameters,
  encodeErrorResult,
  encodeFunctionData,
  zeroAddress,
  encodeEventTopics,
  hexToBigInt,
  parseAbi,
  recoverAddress,
  recoverTypedDataAddress,
  toFunctionSelector,
  sliceHex,
  type Address,
  type Hex,
  type Log,
  type PublicClient,
  type TransactionReceipt,
} from "viem";
import {
  entryPoint07Abi,
  toPackedUserOperation,
  type UserOperation,
} from "viem/account-abstraction";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";

import {
  accountOpOutcome,
  accountUserOpHash,
  buildHandleOpsCall,
  signAccountUserOp,
} from "./account-operation";
import { buildDelegation, buildRelay } from "./delegations";
import { FRAMEWORK } from "./framework";
import type { QuestVoteEnforcerConfig } from "./quest-vote-enforcer";
import {
  buildRevocationUserOp,
  buildRevokeRelayCall,
  isDisabled,
  preflightRevocation,
  revokeDelegation,
  revokeManagerLink,
} from "./revocation";
import { signDelegation, type SignedDelegation } from "./signing";
import {
  userOpHash,
  type PackedUserOp,
  type Submitter,
} from "./user-operation";
import { deriveVotingAccount } from "./voting-account";

const CHAIN = 13579;
// Placeholders: QuestVoteEnforcer is deployed nowhere yet; never real ids.
const CONFIG: QuestVoteEnforcerConfig = {
  chainId: CHAIN,
  multivault: "0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91",
  enforcer: "0x5555555555555555555555555555555555555555",
  collectionId: `0x${"c0".repeat(32)}`,
  bestOfId: `0x${"b0".repeat(32)}`,
  startsOnId: `0x${"51".repeat(32)}`,
  endsOnId: `0x${"e0".repeat(32)}`,
};
// Throwaway keys, used only to sign typed data offline in this test.
const A = privateKeyToAccount(
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
);
const B = privateKeyToAccount(
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
);
const C = privateKeyToAccount(
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
);

const walletOf = (account: typeof A) =>
  // A wallet client whose transport is never reached: the local account signs.
  createWalletClient({
    account,
    transport: custom({
      request: async () => {
        throw new Error("no network in this test");
      },
    }),
  });

const managerAbi = parseAbi([
  "struct Caveat { address enforcer; bytes terms; bytes args; }",
  "struct Delegation { address delegate; address delegator; bytes32 authority; Caveat[] caveats; uint256 salt; bytes signature; }",
  "function disableDelegation(Delegation delegation)",
]);
const accountAbi = parseAbi([
  "function execute(bytes32 mode, bytes executionCalldata)",
]);

const vaA = (await deriveVotingAccount(CHAIN, A.address)).address;
const voice = (to: Address) =>
  signDelegation(
    walletOf(A),
    buildDelegation({
      config: CONFIG,
      ownerVotingAccount: vaA,
      ownerWallet: A.address,
      delegateWallet: to,
      domainId: CONFIG.collectionId,
      capPerQuest: 10n ** 18n,
    }),
    CHAIN,
  );
const aToB: SignedDelegation = await voice(B.address);
const aToC: SignedDelegation = await voice(C.address);
const bToC: SignedDelegation = await signDelegation(
  walletOf(B),
  buildRelay({
    config: CONFIG,
    parent: aToB,
    carrierWallet: B.address,
    nextWallet: C.address,
  }),
  CHAIN,
);

/** The struct the DelegationManager hashes, hex lowercased as calldata decodes it. */
const struct = ({ hash: _hash, ...delegation }: SignedDelegation) => {
  const s = toDelegationStruct(delegation);
  return {
    ...s,
    caveats: s.caveats.map((c) => ({
      ...c,
      terms: c.terms.toLowerCase(),
      args: c.args.toLowerCase(),
    })),
  };
};

/** Chain reads at the network boundary: the EntryPoint's nonce of an account. */
const nonceReads = (nonce: bigint) => {
  const readContract = vi.fn<
    (call: {
      address: Address;
      functionName: string;
      args: readonly unknown[];
    }) => Promise<unknown>
  >(async ({ address, functionName, args }) => {
    expect(address).toBe(FRAMEWORK.entryPoint);
    expect(functionName).toBe("getNonce");
    expect(args).toEqual([vaA, 0n]);
    return nonce;
  });
  return { client: { readContract } as unknown as PublicClient, readContract }; // only `readContract` is reached
};

/** ERC-7579 batch execution calldata: abi.encode((address target, uint256 value, bytes callData)[]). */
const decodeBatch = (calldata: Hex) =>
  decodeAbiParameters(
    [
      {
        type: "tuple[]",
        components: [
          { type: "address" },
          { type: "uint256" },
          { type: "bytes" },
        ],
      },
    ],
    calldata,
  )[0];

describe("buildRevokeRelayCall", () => {
  it("is the carrier wallet’s own disableDelegation call on the DelegationManager", () => {
    const call = buildRevokeRelayCall({
      carrierWallet: B.address,
      relay: bToC,
    });
    expect(call.to).toBe(FRAMEWORK.delegationManager);
    expect(call.value).toBe(0n);
    const { functionName, args } = decodeFunctionData({
      abi: managerAbi,
      data: call.data,
    });
    expect(functionName).toBe("disableDelegation");
    expect(args[0]).toEqual(struct(bToC));
  });

  it("refuses a delegation the wallet did not sign as delegator: the delegation account would revert InvalidDelegator", () => {
    expect(() =>
      buildRevokeRelayCall({ carrierWallet: C.address, relay: bToC }),
    ).toThrow(/not the delegator/);
  });

  it("refuses an owner’s delegation: its delegator is a voting account, revoked by user operation", () => {
    expect(() =>
      buildRevokeRelayCall({ carrierWallet: vaA, relay: aToB }),
    ).toThrow(/not a relay/);
  });
});

describe("buildRevocationUserOp", () => {
  it("is the voting account’s batch of disableDelegation calls, at its EntryPoint nonce, with no fee", async () => {
    const { client } = nonceReads(7n);
    const op = await buildRevocationUserOp(client, {
      chainId: CHAIN,
      votingAccount: vaA,
      delegations: [aToB, aToC],
    });
    expect(op.sender).toBe(vaA);
    expect(op.nonce).toBe(7n);
    // No bundler is paid: the wallet pays its own transaction, the voting account no prefund (ADR 0012).
    expect(op.maxFeePerGas).toBe(0n);
    expect(op.maxPriorityFeePerGas).toBe(0n);
    expect(op.factory).toBeUndefined();
    expect(op.paymaster).toBeUndefined();
    expect(op.callGasLimit).toBeGreaterThan(0n);
    expect(op.verificationGasLimit).toBeGreaterThan(0n);

    const { functionName, args } = decodeFunctionData({
      abi: accountAbi,
      data: op.callData,
    });
    expect(functionName).toBe("execute");
    expect(args[0]).toBe(ExecutionMode.BatchDefault);
    const batch = decodeBatch(args[1]);
    expect(batch).toHaveLength(2);
    batch.forEach(([target, value, callData], i) => {
      expect(target).toBe(FRAMEWORK.delegationManager);
      expect(value).toBe(0n);
      const disable = decodeFunctionData({ abi: managerAbi, data: callData });
      expect(disable.args[0]).toEqual(struct([aToB, aToC][i]));
    });
  });

  it("gives more call gas to a longer batch", async () => {
    const one = await buildRevocationUserOp(nonceReads(0n).client, {
      chainId: CHAIN,
      votingAccount: vaA,
      delegations: [aToB],
    });
    const two = await buildRevocationUserOp(nonceReads(0n).client, {
      chainId: CHAIN,
      votingAccount: vaA,
      delegations: [aToB, aToC],
    });
    expect(two.callGasLimit).toBeGreaterThan(one.callGasLimit);
  });

  it("refuses what the voting account cannot disable, before any read", async () => {
    const { client, readContract } = nonceReads(0n);
    await expect(
      buildRevocationUserOp(client, {
        chainId: CHAIN,
        votingAccount: vaA,
        delegations: [],
      }),
    ).rejects.toThrow(/Nothing to revoke/);
    await expect(
      buildRevocationUserOp(client, {
        chainId: CHAIN,
        votingAccount: vaA,
        delegations: [aToB, bToC],
      }),
    ).rejects.toThrow(/not the delegator/);
    // A second disable of one hash reverts AlreadyDisabled, and the whole batch with it.
    await expect(
      buildRevocationUserOp(client, {
        chainId: CHAIN,
        votingAccount: vaA,
        delegations: [aToB, { ...aToB }],
      }),
    ).rejects.toThrow(/twice/);
    await expect(
      buildRevocationUserOp(client, {
        chainId: 1,
        votingAccount: vaA,
        delegations: [aToB],
      }),
    ).rejects.toThrow(/not verified on chain 1/);
    expect(readContract).not.toHaveBeenCalled();
  });
});

const userOpTypes = {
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

describe("signAccountUserOp", () => {
  it("has the wallet sign the HybridDeleGator’s EIP-712 user operation payload for its voting account", async () => {
    const op = await buildRevocationUserOp(nonceReads(3n).client, {
      chainId: CHAIN,
      votingAccount: vaA,
      delegations: [aToB],
    });
    const signed = await signAccountUserOp(walletOf(A), {
      chainId: CHAIN,
      userOperation: op,
    });
    expect({ ...signed, signature: "0x" }).toEqual({ ...op, signature: "0x" });
    const { signature: _signature, ...packed } = toPackedUserOperation({
      ...op,
      signature: "0x",
    });
    const signer = await recoverTypedDataAddress({
      domain: {
        name: "HybridDeleGator",
        version: "1",
        chainId: CHAIN,
        verifyingContract: vaA,
      },
      types: userOpTypes,
      primaryType: "PackedUserOperation",
      message: { ...packed, entryPoint: FRAMEWORK.entryPoint },
      signature: signed.signature,
    });
    expect(signer).toBe(A.address);
  });
});

describe("buildHandleOpsCall", () => {
  it("is the wallet’s own handleOps transaction, the wallet as beneficiary, with an explicit gas limit", async () => {
    const op = await buildRevocationUserOp(nonceReads(0n).client, {
      chainId: CHAIN,
      votingAccount: vaA,
      delegations: [aToB],
    });
    const signed = await signAccountUserOp(walletOf(A), {
      chainId: CHAIN,
      userOperation: op,
    });
    const call = buildHandleOpsCall({
      userOperation: signed,
      beneficiary: A.address,
    });
    expect(call.to).toBe(FRAMEWORK.entryPoint);
    expect(call.value).toBe(0n);
    expect(call.gas).toBeGreaterThan(op.callGasLimit + op.verificationGasLimit);
    expect(call.data).toBe(
      encodeFunctionData({
        abi: entryPoint07Abi,
        functionName: "handleOps",
        args: [[toPackedUserOperation(signed)], A.address],
      }),
    );
  });

  it("refuses an unsigned user operation", async () => {
    const op = await buildRevocationUserOp(nonceReads(0n).client, {
      chainId: CHAIN,
      votingAccount: vaA,
      delegations: [aToB],
    });
    expect(() =>
      buildHandleOpsCall({
        userOperation: { ...op, signature: "0x" },
        beneficiary: A.address,
      }),
    ).toThrow(/not signed/);
  });
});

describe("preflightRevocation", () => {
  it("simulates each disableDelegation from the delegator, as the delegation account will see it", async () => {
    const call = vi.fn<() => Promise<{ data: Hex }>>(async () => ({
      data: "0x" as Hex,
    }));
    const client = { call } as unknown as PublicClient; // only `call` is reached
    expect(
      await preflightRevocation(client, {
        delegator: vaA,
        delegations: [aToB, aToC],
      }),
    ).toEqual({ ok: true });
    expect(call).toHaveBeenCalledTimes(2);
    const [request] = call.mock.calls[0] as unknown as [
      { account: Address; to: Address; data: Hex },
    ]; // the eth_call request
    expect(request.account).toBe(vaA);
    expect(request.to).toBe(FRAMEWORK.delegationManager);
    expect(
      decodeFunctionData({ abi: managerAbi, data: request.data }).args[0],
    ).toEqual(struct(aToB));
  });

  it("returns the first revert reason: a delegation already disabled", async () => {
    const data = encodeErrorResult({
      abi: parseAbi(["error AlreadyDisabled()"]),
      errorName: "AlreadyDisabled",
    });
    const client = {
      call: async () => {
        throw Object.assign(new Error("execution reverted"), { data });
      },
    } as unknown as PublicClient; // only `call` is reached
    expect(
      await preflightRevocation(client, {
        delegator: vaA,
        delegations: [aToB],
      }),
    ).toEqual({
      ok: false,
      reason: "AlreadyDisabled",
      message: "This delegation is already revoked.",
    });
  });
});

describe("accountOpOutcome: whether an account operation landed", () => {
  const op = {
    sender: vaA,
    nonce: 0n,
    callData: "0x",
    callGasLimit: 1n,
    verificationGasLimit: 1n,
    preVerificationGas: 0n,
    maxFeePerGas: 0n,
    maxPriorityFeePerGas: 0n,
    signature: "0x",
  } satisfies UserOperation<"0.7">;
  const userOpHash = accountUserOpHash(CHAIN, op);

  const entryPointLog = (
    eventName: "UserOperationEvent" | "UserOperationRevertReason",
    data: Hex,
  ): Log =>
    // a receipt log: only address, topics and data are read
    ({
      address: FRAMEWORK.entryPoint,
      topics: encodeEventTopics({
        abi: entryPoint07Abi,
        eventName,
        args: { userOpHash, sender: vaA, paymaster: zeroAddress },
      }),
      data,
    }) as unknown as Log;
  const opEvent = (success: boolean) =>
    entryPointLog(
      "UserOperationEvent",
      encodeAbiParameters(
        [
          { type: "uint256" },
          { type: "bool" },
          { type: "uint256" },
          { type: "uint256" },
        ],
        [0n, success, 0n, 0n],
      ),
    );

  it("is ok when the EntryPoint reports the operation succeeded", () => {
    expect(accountOpOutcome([opEvent(true)], userOpHash)).toEqual({ ok: true });
  });

  it("surfaces the inner revert: the outer transaction succeeds even when the account call reverted", () => {
    const reason = encodeErrorResult({
      abi: parseAbi(["error AlreadyDisabled()"]),
      errorName: "AlreadyDisabled",
    });
    const revert = entryPointLog(
      "UserOperationRevertReason",
      encodeAbiParameters(
        [{ type: "uint256" }, { type: "bytes" }],
        [0n, reason],
      ),
    );
    expect(accountOpOutcome([revert, opEvent(false)], userOpHash)).toEqual({
      ok: false,
      reason: "AlreadyDisabled",
      message: "This delegation is already revoked.",
    });
  });

  it("is not ok when the receipt holds no event for this operation", () => {
    expect(accountOpOutcome([], userOpHash)).toEqual({
      ok: false,
      reason: "No UserOperationEvent for this operation",
      message: "No UserOperationEvent for this operation",
    });
  });

  it("hashes the operation as EntryPoint v0.7 does", () => {
    expect(hexToBigInt(sliceHex(userOpHash, 0, 32))).toBeGreaterThan(0n);
    expect(accountUserOpHash(CHAIN, { ...op, nonce: 1n })).not.toBe(userOpHash);
  });
});

// ---- Revocations by user operation (spec/plan/delegation-account.md "Delegate, relay, revoke") ----

/** `DeleGatorCore.disableDelegation`: what a DA or a VA runs through the EntryPoint. */
const coreAbi = parseAbi([
  "struct Caveat { address enforcer; bytes terms; bytes args; }",
  "struct Delegation { address delegate; address delegator; bytes32 authority; Caveat[] caveats; uint256 salt; bytes signature; }",
  "function disableDelegation(Delegation delegation)",
]);
const DIGEST: Hex = `0x${"ab".repeat(32)}`;
// Placeholder DA addresses: offline signing only, never on chain.
const DM_A: Address = "0x9FC89E5804E90d7441150485919A6001657fA9d4";
const DM_B: Address = "0x46235a2Fe2c8c3E4414aDBDe0d5Cf161c624f76f";

const dmDelegation: Delegation = {
  delegate: DM_B,
  delegator: DM_A,
  authority: `0x${"aa".repeat(32)}`,
  caveats: [
    { enforcer: CONFIG.enforcer, terms: `0x${"01".repeat(160)}`, args: "0x" },
  ],
  salt: "0x0b",
  signature: `0x${"22".repeat(65)}`,
};
const managerLink: Delegation = {
  delegate: DM_A,
  delegator: vaA,
  authority: ROOT_AUTHORITY,
  caveats: [
    { enforcer: CONFIG.enforcer, terms: `0x${"02".repeat(128)}`, args: "0x" },
  ],
  salt: "0x01",
  signature: `0x${"33".repeat(65)}`,
};
const lower = (d: Delegation) => {
  const s = toDelegationStruct(d);
  return {
    ...s,
    caveats: s.caveats.map((c) => ({
      ...c,
      terms: c.terms.toLowerCase(),
      args: c.args.toLowerCase(),
    })),
  };
};

/** The chain at the network boundary: account reads, and the preflight eth_call. */
function chain({ revert }: { revert?: Hex } = {}) {
  const readContract = vi.fn<
    (call: { functionName: string }) => Promise<unknown>
  >(async ({ functionName }) => {
    if (functionName === "getNonce") return 4n;
    if (functionName === "getPackedUserOperationTypedDataHash") return DIGEST;
    throw new Error(`unexpected read ${functionName}`);
  });
  const call = vi.fn<() => Promise<{ data: Hex }>>(async () => {
    if (revert)
      throw Object.assign(new Error("execution reverted"), { data: revert });
    return { data: "0x" as Hex };
  });
  // revocation reads only through readContract and call
  return {
    client: { readContract, call } as unknown as Pick<
      PublicClient,
      "readContract" | "call"
    >,
    readContract,
    call,
  };
}

/** The op the submitter's handleOps carries. */
const opOf = (data: Hex): PackedUserOp => {
  const { args } = decodeFunctionData({ abi: entryPoint07Abi, data });
  // handleOps(ops, beneficiary): the single op this module sends
  return (args[0] as readonly PackedUserOp[])[0];
};

/** A submitter whose receipt reports the operation's outcome, inner revert reason included. */
function submitter(
  address: Address,
  outcome: { success: boolean; reason?: Hex } = { success: true },
) {
  const send = vi.fn<Submitter["send"]>(async ({ data }) => {
    const op = opOf(data);
    const hash = userOpHash(CHAIN, op);
    const logs: Log[] = [];
    if (outcome.reason) {
      logs.push({
        address: FRAMEWORK.entryPoint,
        topics: encodeEventTopics({
          abi: entryPoint07Abi,
          eventName: "UserOperationRevertReason",
          args: { userOpHash: hash, sender: op.sender },
        }),
        data: encodeAbiParameters(
          [{ type: "uint256" }, { type: "bytes" }],
          [op.nonce, outcome.reason],
        ),
      } as unknown as Log); // a receipt log: only address, topics and data are read
    }
    logs.push({
      address: FRAMEWORK.entryPoint,
      topics: encodeEventTopics({
        abi: entryPoint07Abi,
        eventName: "UserOperationEvent",
        args: { userOpHash: hash, sender: op.sender, paymaster: zeroAddress },
      }),
      data: encodeAbiParameters(
        [
          { type: "uint256" },
          { type: "bool" },
          { type: "uint256" },
          { type: "uint256" },
        ],
        [op.nonce, outcome.success, 0n, 0n],
      ),
    } as unknown as Log); // as above
    // a receipt carries more fields; runUserOp reads status and logs
    const receipt = {
      status: "success",
      logs,
    } as unknown as TransactionReceipt;
    return { hash: `0x${"77".repeat(32)}` as Hex, receipt };
  });
  const s: Submitter = { address, send };
  return { submitter: s, send };
}

const ENABLE = toFunctionSelector(
  "enableDelegation((address,address,bytes32,(address,bytes,bytes)[],uint256,bytes))",
);

describe("revokeDelegation: a DA disables its delegation or relay, the browser key signing", () => {
  const key = privateKeyToAccount(
    "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba",
  );

  it("sends the DA’s user operation calling disableDelegation(delegation), signed by the key, submitted by the key", async () => {
    const { client, call } = chain();
    const { submitter: sub, send } = submitter(key.address);
    const result = await revokeDelegation(client, {
      chainId: CHAIN,
      manager: DM_A,
      delegation: dmDelegation,
      key,
      submitter: sub,
    });
    expect(result).toEqual({ ok: true, hash: `0x${"77".repeat(32)}` });

    const [{ to, data }] = send.mock.calls[0]! as unknown as [
      { to: Address; data: Hex },
    ]; // the handleOps call
    expect(to).toBe(FRAMEWORK.entryPoint);
    expect(decodeFunctionData({ abi: entryPoint07Abi, data }).args[1]).toBe(
      key.address,
    );
    const op = opOf(data);
    expect(op.sender).toBe(DM_A);
    expect(op.nonce).toBe(4n);
    const inner = decodeFunctionData({ abi: coreAbi, data: op.callData });
    expect(inner.functionName).toBe("disableDelegation");
    expect(inner.args[0]).toEqual(lower(dmDelegation));
    expect(
      await recoverAddress({ hash: DIGEST, signature: op.signature }),
    ).toBe(key.address);
    // the preflight simulated the delegation account's disable from the DA first
    const [request] = call.mock.calls[0] as unknown as [
      { account: Address; to: Address; data: Hex },
    ]; // the eth_call request
    expect(request.account).toBe(DM_A);
    expect(request.to).toBe(FRAMEWORK.delegationManager);
  });

  it("surfaces the reason when the operation’s call reverts on chain", async () => {
    const reason = encodeErrorResult({
      abi: parseAbi(["error AlreadyDisabled()"]),
      errorName: "AlreadyDisabled",
    });
    const { submitter: sub } = submitter(key.address, {
      success: false,
      reason,
    });
    const result = await revokeDelegation(chain().client, {
      chainId: CHAIN,
      manager: DM_A,
      delegation: dmDelegation,
      key,
      submitter: sub,
    });
    expect(result).toEqual({
      ok: false,
      reason: "AlreadyDisabled",
      message: "This delegation is already revoked.",
      hash: `0x${"77".repeat(32)}`,
    });
  });

  it("stops before signing when the preflight reverts, with its reason", async () => {
    const revert = encodeErrorResult({
      abi: parseAbi(["error AlreadyDisabled()"]),
      errorName: "AlreadyDisabled",
    });
    const { submitter: sub, send } = submitter(key.address);
    const result = await revokeDelegation(chain({ revert }).client, {
      chainId: CHAIN,
      manager: DM_A,
      delegation: dmDelegation,
      key,
      submitter: sub,
    });
    expect(result).toEqual({
      ok: false,
      reason: "AlreadyDisabled",
      message: "This delegation is already revoked.",
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("refuses a delegation the DA is not the delegator of, before any read", async () => {
    const { client, readContract, call } = chain();
    const { submitter: sub } = submitter(key.address);
    await expect(
      revokeDelegation(client, {
        chainId: CHAIN,
        manager: DM_B,
        delegation: dmDelegation,
        key,
        submitter: sub,
      }),
    ).rejects.toThrow(/not the delegator/);
    expect(readContract).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
  });
});

describe("revokeManagerLink: revoke everything, the VA disables the manager link, the wallet signing", () => {
  it("sends the VA’s user operation calling disableDelegation(link), signed on the HybridDeleGator domain, submitted by the wallet", async () => {
    const { client } = chain();
    const { submitter: sub, send } = submitter(A.address);
    const result = await revokeManagerLink(client, {
      chainId: CHAIN,
      link: managerLink,
      wallet: walletOf(A),
      submitter: sub,
    });
    expect(result.ok).toBe(true);

    const [{ data }] = send.mock.calls[0]! as unknown as [{ data: Hex }]; // the handleOps call
    expect(decodeFunctionData({ abi: entryPoint07Abi, data }).args[1]).toBe(
      A.address,
    );
    const op = opOf(data);
    expect(op.sender).toBe(vaA);
    const inner = decodeFunctionData({ abi: coreAbi, data: op.callData });
    expect(inner.functionName).toBe("disableDelegation");
    expect(inner.args[0]).toEqual(lower(managerLink));
    const { signature, ...fields } = op;
    const signer = await recoverTypedDataAddress({
      domain: {
        name: "HybridDeleGator",
        version: "1",
        chainId: CHAIN,
        verifyingContract: vaA,
      },
      types: userOpTypes,
      primaryType: "PackedUserOperation",
      message: { ...fields, entryPoint: FRAMEWORK.entryPoint },
      signature,
    });
    expect(signer).toBe(A.address);
  });

  it("surfaces the reason when the operation’s call reverts on chain", async () => {
    const reason = encodeErrorResult({
      abi: parseAbi(["error AlreadyDisabled()"]),
      errorName: "AlreadyDisabled",
    });
    const { submitter: sub } = submitter(A.address, { success: false, reason });
    const result = await revokeManagerLink(chain().client, {
      chainId: CHAIN,
      link: managerLink,
      wallet: walletOf(A),
      submitter: sub,
    });
    expect(result).toMatchObject({
      ok: false,
      reason: "AlreadyDisabled",
      message: "This delegation is already revoked.",
    });
  });

  it("refuses a link that is not the wallet’s voting account’s root delegation", async () => {
    const { client, readContract } = chain();
    const { submitter: sub } = submitter(B.address);
    await expect(
      revokeManagerLink(client, {
        chainId: CHAIN,
        link: managerLink,
        wallet: walletOf(B),
        submitter: sub,
      }),
    ).rejects.toThrow(/not the delegator/);
    await expect(
      revokeManagerLink(client, {
        chainId: CHAIN,
        link: { ...managerLink, authority: `0x${"aa".repeat(32)}` },
        wallet: walletOf(A),
        submitter: sub,
      }),
    ).rejects.toThrow(/not a manager link/);
    expect(readContract).not.toHaveBeenCalled();
  });
});

describe("isDisabled", () => {
  it("reads disabledDelegations on the DelegationManager", async () => {
    const hash: Hex = `0x${"cd".repeat(32)}`;
    const readContract = vi.fn<() => Promise<boolean>>(async () => true);
    const client = { readContract } as unknown as Pick<
      PublicClient,
      "readContract"
    >; // only readContract is reached
    expect(await isDisabled(client, hash)).toBe(true);
    expect(readContract).toHaveBeenCalledWith(
      expect.objectContaining({
        address: FRAMEWORK.delegationManager,
        functionName: "disabledDelegations",
        args: [hash],
      }),
    );
  });
});

describe("no re-enabling (review item): a disabled hash stays disabled", () => {
  it("the module neither names nor encodes enableDelegation", () => {
    const source = readFileSync(
      new URL("./revocation.ts", import.meta.url),
      "utf8",
    );
    expect(source).not.toMatch(/enableDelegation/);
  });

  it("no revocation sends the enableDelegation selector", async () => {
    const key = privateKeyToAccount(
      "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba",
    );
    const dm = submitter(key.address);
    await revokeDelegation(chain().client, {
      chainId: CHAIN,
      manager: DM_A,
      delegation: dmDelegation,
      key,
      submitter: dm.submitter,
    });
    const va = submitter(A.address);
    await revokeManagerLink(chain().client, {
      chainId: CHAIN,
      link: managerLink,
      wallet: walletOf(A),
      submitter: va.submitter,
    });
    for (const send of [dm.send, va.send]) {
      const [{ data }] = send.mock.calls[0]! as unknown as [{ data: Hex }]; // the handleOps call
      expect(sliceHex(opOf(data).callData, 0, 4)).not.toBe(ENABLE);
    }
  });
});
