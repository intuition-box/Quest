// @vitest-environment node
import {
  concat,
  custom,
  decodeFunctionData,
  encodeAbiParameters,
  encodeErrorResult,
  encodeEventTopics,
  hashTypedData,
  keccak256,
  parseAbi,
  parseEther,
  parseTransaction,
  recoverAddress,
  sliceHex,
  toHex,
  zeroAddress,
  type Account,
  type Address,
  type Chain,
  type Hex,
  type Log,
  type PublicClient,
  type Transport,
  type TransactionReceipt,
  type WalletClient,
} from "viem";
import {
  entryPoint07Abi,
  getUserOperationHash,
} from "viem/account-abstraction";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";

import { intuitionTestnet } from "../intuition/network";
import { FRAMEWORK } from "./framework";
import {
  buildHandleOpsCall,
  buildUserOp,
  floatCovers,
  keySubmitter,
  runUserOp,
  signUserOpWithKey,
  signUserOpWithWallet,
  userOpHash,
  userOpOutcome,
  type PackedUserOp,
  type Submitter,
} from "./user-operation";

const CHAIN_ID = 13579;
const SENDER: Address = "0x9FC89E5804E90d7441150485919A6001657fA9d4";
const SUBMITTER: Address = "0x1111111111111111111111111111111111111111";
const CALL_DATA: Hex = "0xdeadbeef";
const DIGEST: Hex = `0x${"ab".repeat(32)}`;

const managerErrors = parseAbi(["error CannotUseADisabledDelegation()"]);

function readClient(values: { nonce?: bigint; digest?: Hex } = {}) {
  const readContract = vi.fn<
    (call: { functionName: string }) => Promise<unknown>
  >(async ({ functionName }) => {
    if (functionName === "getNonce") return values.nonce ?? 7n;
    if (functionName === "getPackedUserOperationTypedDataHash")
      return values.digest ?? DIGEST;
    throw new Error(`unexpected read ${functionName}`);
  });
  // the module reads only through readContract: the mock carries nothing else
  return {
    client: { readContract } as unknown as Pick<PublicClient, "readContract">,
    readContract,
  };
}

async function builtOp(
  overrides: { callGasLimit?: bigint; verificationGasLimit?: bigint } = {},
) {
  const { client } = readClient();
  return buildUserOp(client, {
    chainId: CHAIN_ID,
    sender: SENDER,
    callData: CALL_DATA,
    callGasLimit: overrides.callGasLimit ?? 500_000n,
    verificationGasLimit: overrides.verificationGasLimit,
  });
}

const signed = (op: PackedUserOp): PackedUserOp => ({
  ...op,
  signature: `0x${"11".repeat(65)}`,
});

/** EntryPoint v0.7 events as the chain logs them. */
function entryPointLog(
  eventName: "UserOperationEvent" | "UserOperationRevertReason",
  args: Record<string, unknown>,
): Log {
  const event = entryPoint07Abi.find(
    (item) => item.type === "event" && item.name === eventName,
  );
  if (!event || event.type !== "event") throw new Error(eventName);
  // the event is picked by name at run time: its args type cannot be narrowed statically
  const topics = encodeEventTopics({
    abi: [event],
    eventName,
    args,
  } as Parameters<typeof encodeEventTopics>[0]);
  const unindexed = event.inputs.filter((input) => !input.indexed);
  const data = encodeAbiParameters(
    unindexed,
    unindexed.map((input) => args[input.name ?? ""]),
  );
  // a log carries more fields; the outcome reads address, topics and data
  return { address: FRAMEWORK.entryPoint, topics, data } as unknown as Log;
}

const operationEvent = (hash: Hex, success: boolean, nonce = 7n) =>
  entryPointLog("UserOperationEvent", {
    userOpHash: hash,
    sender: SENDER,
    paymaster: zeroAddress,
    nonce,
    success,
    actualGasCost: 0n,
    actualGasUsed: 100_000n,
  });

const revertEvent = (hash: Hex, revertReason: Hex, nonce = 7n) =>
  entryPointLog("UserOperationRevertReason", {
    userOpHash: hash,
    sender: SENDER,
    nonce,
    revertReason,
  });

describe("buildUserOp", () => {
  it("asks no fee, reads the nonce from the account, packs the gas limits", async () => {
    const { client, readContract } = readClient({ nonce: 42n });
    const op = await buildUserOp(client, {
      chainId: CHAIN_ID,
      sender: SENDER,
      callData: CALL_DATA,
      callGasLimit: 500_000n,
    });

    expect(readContract).toHaveBeenCalledWith(
      expect.objectContaining({ address: SENDER, functionName: "getNonce" }),
    );
    expect(op.nonce).toBe(42n);
    expect(op.gasFees).toBe(toHex(0n, { size: 32 }));
    expect(op.initCode).toBe("0x");
    expect(op.paymasterAndData).toBe("0x");
    expect(op.signature).toBe("0x");
    expect(op.preVerificationGas).toBe(60_000n);
    expect(BigInt(sliceHex(op.accountGasLimits, 0, 16))).toBe(300_000n);
    expect(BigInt(sliceHex(op.accountGasLimits, 16, 32))).toBe(500_000n);
  });

  it("takes a verification gas limit", async () => {
    const op = await builtOp({ verificationGasLimit: 450_000n });
    expect(BigInt(sliceHex(op.accountGasLimits, 0, 16))).toBe(450_000n);
  });

  it("carries an initCode and reads the nonce of a sender not yet deployed from the EntryPoint", async () => {
    const { client, readContract } = readClient({ nonce: 0n });
    const initCode: Hex = `0x${"69aa".repeat(10)}c0ffee`;
    const op = await buildUserOp(client, {
      chainId: CHAIN_ID,
      sender: SENDER,
      callData: CALL_DATA,
      callGasLimit: 1n,
      initCode,
    });

    expect(op.initCode).toBe(initCode);
    expect(op.nonce).toBe(0n);
    expect(readContract).toHaveBeenCalledWith(
      expect.objectContaining({
        address: FRAMEWORK.entryPoint,
        functionName: "getNonce",
        args: [SENDER, 0n],
      }),
    );
    expect(readContract).not.toHaveBeenCalledWith(
      expect.objectContaining({ address: SENDER }),
    );
  });

  it("refuses a chain the framework is not verified on", async () => {
    const { client } = readClient();
    await expect(
      buildUserOp(client, {
        chainId: 1,
        sender: SENDER,
        callData: CALL_DATA,
        callGasLimit: 1n,
      }),
    ).rejects.toThrow(/not verified on chain 1/);
  });
});

describe("signUserOpWithKey", () => {
  it("signs the digest the account computes, with a raw signature that recovers to the key", async () => {
    const key = privateKeyToAccount(generatePrivateKey());
    const op = await builtOp();
    const { client, readContract } = readClient();

    const result = await signUserOpWithKey(client, key, op);

    expect(readContract).toHaveBeenCalledWith(
      expect.objectContaining({
        address: SENDER,
        functionName: "getPackedUserOperationTypedDataHash",
        args: [op],
      }),
    );
    expect(result).toEqual({ ...op, signature: result.signature });
    expect(result.signature).toHaveLength(2 + 130);
    expect(["1b", "1c"]).toContain(result.signature.slice(-2));
    expect(
      await recoverAddress({ hash: DIGEST, signature: result.signature }),
    ).toBe(key.address);
  });
});

describe("signUserOpWithWallet", () => {
  /** DeleGatorCore v1.3.0 `PACKED_USER_OP_TYPEHASH`, copied from its source. */
  const PACKED_USER_OP_TYPE =
    "PackedUserOperation(address sender,uint256 nonce,bytes initCode,bytes callData,bytes32 accountGasLimits,uint256 preVerificationGas,bytes32 gasFees,bytes paymasterAndData,address entryPoint)";
  const DOMAIN_TYPE =
    "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)";

  /** `getPackedUserOperationTypedDataHash` as DeleGatorCore computes it, field by field. */
  function onChainDigest(op: PackedUserOp, name: string): Hex {
    const domainSeparator = keccak256(
      encodeAbiParameters(
        [
          { type: "bytes32" },
          { type: "bytes32" },
          { type: "bytes32" },
          { type: "uint256" },
          { type: "address" },
        ],
        [
          keccak256(toHex(DOMAIN_TYPE)),
          keccak256(toHex(name)),
          keccak256(toHex("1")),
          BigInt(CHAIN_ID),
          op.sender,
        ],
      ),
    );
    const structHash = keccak256(
      encodeAbiParameters(
        [
          { type: "bytes32" },
          { type: "address" },
          { type: "uint256" },
          { type: "bytes32" },
          { type: "bytes32" },
          { type: "bytes32" },
          { type: "uint256" },
          { type: "bytes32" },
          { type: "bytes32" },
          { type: "address" },
        ],
        [
          keccak256(toHex(PACKED_USER_OP_TYPE)),
          op.sender,
          op.nonce,
          keccak256(op.initCode),
          keccak256(op.callData),
          op.accountGasLimits,
          op.preVerificationGas,
          op.gasFees,
          keccak256(op.paymasterAndData),
          FRAMEWORK.entryPoint,
        ],
      ),
    );
    return keccak256(concat(["0x1901", domainSeparator, structHash]));
  }

  function walletMock() {
    // a hex literal built from a template: viem's Hex is a template-literal type
    const signTypedData = vi.fn<() => Promise<Hex>>(
      async () => `0x${"22".repeat(65)}` as Hex,
    );
    const account = privateKeyToAccount(generatePrivateKey());
    // the module calls only signTypedData and reads the account
    const wallet = { account, signTypedData } as unknown as WalletClient<
      Transport,
      Chain | undefined,
      Account
    >;
    return { wallet, signTypedData, account };
  }

  it.each(["HybridDeleGator", "MultiSigDeleGator"] as const)(
    "signs on the %s domain the digest its contract computes",
    async (accountName) => {
      const op = await builtOp();
      const { wallet, signTypedData, account } = walletMock();

      const result = await signUserOpWithWallet(wallet, op, {
        chainId: CHAIN_ID,
        accountName,
      });

      expect(result).toEqual({ ...op, signature: `0x${"22".repeat(65)}` });
      expect(signTypedData).toHaveBeenCalledTimes(1);
      // the mock is typed without parameters; the module passes viem's typed-data request
      const [request] = signTypedData.mock.calls[0] as unknown as [
        Parameters<typeof hashTypedData>[0] & { account: Account },
      ];
      expect(request.account).toBe(account);
      expect(request.domain).toEqual({
        name: accountName,
        version: "1",
        chainId: CHAIN_ID,
        verifyingContract: SENDER,
      });
      expect(request.primaryType).toBe("PackedUserOperation");
      expect(hashTypedData(request)).toBe(onChainDigest(op, accountName));
    },
  );
});

describe("buildHandleOpsCall", () => {
  it("sends the signed operation to the EntryPoint with the submitter as beneficiary", async () => {
    const op = signed(await builtOp({ callGasLimit: 500_000n }));
    const call = buildHandleOpsCall(op, SUBMITTER);

    expect(call.to).toBe(FRAMEWORK.entryPoint);
    expect(call.value).toBe(0n);
    const decoded = decodeFunctionData({
      abi: entryPoint07Abi,
      data: call.data,
    });
    expect(decoded.functionName).toBe("handleOps");
    expect(decoded.args).toEqual([[op], SUBMITTER]);
    // verification 300k + call 500k + pre-verification 60k + the EntryPoint's own 150k
    expect(call.gas).toBe(1_010_000n);
  });

  it("refuses an unsigned operation", async () => {
    const unsigned = await builtOp();
    expect(() => buildHandleOpsCall(unsigned, SUBMITTER)).toThrow(/not signed/);
  });
});

describe("userOpHash", () => {
  it("is the hash EntryPoint v0.7 logs", async () => {
    const op = signed(await builtOp());
    const expected = getUserOperationHash({
      chainId: CHAIN_ID,
      entryPointAddress: FRAMEWORK.entryPoint,
      entryPointVersion: "0.7",
      userOperation: {
        sender: op.sender,
        nonce: op.nonce,
        callData: op.callData,
        callGasLimit: 500_000n,
        verificationGasLimit: 300_000n,
        preVerificationGas: 60_000n,
        maxFeePerGas: 0n,
        maxPriorityFeePerGas: 0n,
        signature: op.signature,
      },
    });
    expect(userOpHash(CHAIN_ID, op)).toBe(expected);
  });
});

describe("userOpOutcome", () => {
  const HASH: Hex = `0x${"cd".repeat(32)}`;
  const OTHER: Hex = `0x${"ef".repeat(32)}`;

  it("succeeds when the operation’s event says so", () => {
    expect(
      userOpOutcome([operationEvent(HASH, true)], { userOpHash: HASH }),
    ).toEqual({ ok: true });
  });

  it("surfaces the revert reason of a failed operation", () => {
    const reason = encodeErrorResult({
      abi: managerErrors,
      errorName: "CannotUseADisabledDelegation",
    });
    const outcome = userOpOutcome(
      [revertEvent(HASH, reason), operationEvent(HASH, false)],
      { userOpHash: HASH },
    );
    expect(outcome).toMatchObject({
      ok: false,
      reason: "CannotUseADisabledDelegation",
    });
  });

  it("fails without a reason when the call reverted silently", () => {
    expect(
      userOpOutcome([operationEvent(HASH, false)], { userOpHash: HASH }),
    ).toMatchObject({
      ok: false,
      reason: "The account’s call reverted",
    });
  });

  it("fails when no event names the operation", () => {
    expect(userOpOutcome([], { userOpHash: HASH })).toMatchObject({
      ok: false,
      reason: "No UserOperationEvent for this operation",
    });
    expect(
      userOpOutcome([operationEvent(OTHER, true)], { userOpHash: HASH }),
    ).toMatchObject({ ok: false });
  });

  it("matches by sender and nonce", () => {
    expect(
      userOpOutcome([operationEvent(OTHER, true, 7n)], {
        sender: SENDER,
        nonce: 7n,
      }),
    ).toEqual({ ok: true });
    expect(
      userOpOutcome([operationEvent(OTHER, true, 8n)], {
        sender: SENDER,
        nonce: 7n,
      }),
    ).toMatchObject({ ok: false });
  });

  it("ignores logs of other contracts", () => {
    const foreign = { ...operationEvent(HASH, true), address: SUBMITTER };
    expect(userOpOutcome([foreign], { userOpHash: HASH })).toMatchObject({
      ok: false,
    });
  });
});

describe("runUserOp", () => {
  const receipt = (status: "success" | "reverted", logs: Log[]) =>
    // the run reads status and logs from the receipt
    ({ status, logs }) as unknown as TransactionReceipt;

  it("signs, submits and reads the outcome of its operation", async () => {
    const op = await builtOp();
    const hash = userOpHash(CHAIN_ID, signed(op));
    // a fixed transaction hash, a hex literal
    const send = vi.fn<Submitter["send"]>(async () => ({
      hash: "0xfeed" as Hex,
      receipt: receipt("success", [operationEvent(hash, true)]),
    }));
    const submitter: Submitter = { address: SUBMITTER, send };

    const result = await runUserOp({
      chainId: CHAIN_ID,
      op,
      sign: async (unsigned) => signed(unsigned),
      submitter,
    });

    expect(result).toEqual({ ok: true, hash: "0xfeed" });
    expect(send).toHaveBeenCalledWith(
      buildHandleOpsCall(signed(op), SUBMITTER),
    );
  });

  it("reports the operation’s revert reason", async () => {
    const op = await builtOp();
    const hash = userOpHash(CHAIN_ID, signed(op));
    const reason = encodeErrorResult({
      abi: managerErrors,
      errorName: "CannotUseADisabledDelegation",
    });
    const submitter: Submitter = {
      address: SUBMITTER,
      send: async () => ({
        hash: "0xfeed",
        receipt: receipt("success", [
          revertEvent(hash, reason),
          operationEvent(hash, false),
        ]),
      }),
    };

    const result = await runUserOp({
      chainId: CHAIN_ID,
      op,
      sign: async (unsigned) => signed(unsigned),
      submitter,
    });

    expect(result).toMatchObject({
      ok: false,
      reason: "CannotUseADisabledDelegation",
      hash: "0xfeed",
    });
  });

  it("fails when the handleOps transaction itself reverted", async () => {
    const op = await builtOp();
    const submitter: Submitter = {
      address: SUBMITTER,
      send: async () => ({ hash: "0xfeed", receipt: receipt("reverted", []) }),
    };

    const result = await runUserOp({
      chainId: CHAIN_ID,
      op,
      sign: async (unsigned) => signed(unsigned),
      submitter,
    });

    expect(result).toMatchObject({
      ok: false,
      reason: "The EntryPoint refused the operation",
      hash: "0xfeed",
    });
  });
});

describe("keySubmitter", () => {
  it("sends the call from the key and waits for its receipt", async () => {
    const key = privateKeyToAccount(generatePrivateKey());
    const sent: Hex[] = [];
    const TX: Hex = `0x${"aa".repeat(32)}`;
    const request = vi.fn<
      (call: { method: string; params?: unknown[] }) => Promise<unknown>
    >(async ({ method, params }) => {
      switch (method) {
        case "eth_chainId":
          return toHex(intuitionTestnet.id);
        case "eth_getTransactionCount":
          return "0x3";
        case "eth_getBlockByNumber":
          return {
            baseFeePerGas: "0x1",
            number: "0x10",
            hash: `0x${"01".repeat(32)}`,
            transactions: [],
          };
        case "eth_maxPriorityFeePerGas":
          return "0x1";
        case "eth_sendRawTransaction":
          // eth_sendRawTransaction carries one param, the signed transaction
          sent.push((params as [Hex])[0]);
          return TX;
        case "eth_blockNumber":
          return "0x11";
        case "eth_getTransactionReceipt":
          return {
            transactionHash: TX,
            blockNumber: "0x11",
            blockHash: `0x${"02".repeat(32)}`,
            status: "0x1",
            logs: [],
            from: key.address,
            to: FRAMEWORK.entryPoint,
            gasUsed: "0x1",
            cumulativeGasUsed: "0x1",
            effectiveGasPrice: "0x1",
            transactionIndex: "0x0",
            type: "0x2",
            logsBloom: `0x${"00".repeat(256)}`,
          };
        default:
          throw new Error(`unexpected ${method}`);
      }
    });
    const submitter = keySubmitter(key, intuitionTestnet, custom({ request }));

    const result = await submitter.send({
      to: FRAMEWORK.entryPoint,
      data: "0x1234",
      value: 0n,
      gas: 1_010_000n,
    });

    expect(submitter.address).toBe(key.address);
    expect(result.hash).toBe(TX);
    expect(result.receipt.status).toBe("success");
    expect(sent).toHaveLength(1);
    const tx = parseTransaction(sent[0]);
    expect(tx).toMatchObject({
      to: FRAMEWORK.entryPoint.toLowerCase(),
      data: "0x1234",
      gas: 1_010_000n,
      chainId: intuitionTestnet.id,
    });
  });
});

describe("floatCovers", () => {
  const KEY: Address = "0x2222222222222222222222222222222222222222";
  function feeClient(balance: bigint) {
    const estimateFeesPerGas = vi.fn<
      () => Promise<{ maxFeePerGas: bigint; maxPriorityFeePerGas: bigint }>
    >(async () => ({
      maxFeePerGas: 2_000_000_000n,
      maxPriorityFeePerGas: 1n,
    }));
    const getBalance = vi.fn<() => Promise<bigint>>(async () => balance);
    // floatCovers reads only fees and the key's balance
    return {
      client: { estimateFeesPerGas, getBalance } as unknown as Pick<
        PublicClient,
        "estimateFeesPerGas" | "getBalance"
      >,
      getBalance,
    };
  }

  it("says what is missing when the key cannot pay the transaction", async () => {
    const { client, getBalance } = feeClient(parseEther("0.001"));
    const result = await floatCovers(client, { key: KEY, gas: 1_000_000n });
    expect(getBalance).toHaveBeenCalledWith({ address: KEY });
    expect(result).toEqual({
      ok: false,
      need: parseEther("0.002"),
      have: parseEther("0.001"),
    });
  });

  it("passes when the key holds enough", async () => {
    const { client } = feeClient(parseEther("0.002"));
    expect(await floatCovers(client, { key: KEY, gas: 1_000_000n })).toEqual({
      ok: true,
    });
  });
});
