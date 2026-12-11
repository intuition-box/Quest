import { ExecutionMode } from "@metamask/smart-accounts-kit";
import { getDelegationHashOffchain } from "@metamask/smart-accounts-kit/utils";
// @vitest-environment node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  createWalletClient,
  custom,
  decodeAbiParameters,
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  hashTypedData,
  isAddressEqual,
  parseAbi,
  parseEther,
  recoverAddress,
  verifyTypedData,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
} from "viem";
import { entryPoint07Abi } from "viem/account-abstraction";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";

import type { ManagerLinkReader } from "./active-manager";
import {
  addSignerCallData,
  deriveDelegationAccount,
  multiSigDeleGatorAbi,
  removeSignerCallData,
  replaceSignerCallData,
} from "./delegation-account";
import { buildDelegation, buildRelay, expiryOf } from "./delegations";
import { FRAMEWORK } from "./framework";
import {
  createManagerKey,
  signDelegationWithKey,
  type ManagerKey,
} from "./manager-key";
import {
  loadManagerKey,
  loadPendingManagerKey,
  saveManagerKey,
  savePendingManagerKey,
  type KeyStorage,
} from "./manager-key-store";
import {
  buildManagerLink,
  delegateLinkOf,
  signManagerLink,
} from "./manager-link";
import {
  buildKeyReplacementUserOp,
  detectRecovery,
  keyReplacementGas,
  listManagerKeys,
  planKeyRemoval,
  planKeyReplacement,
  addAgentSigner,
  planResign,
  prepareNewKey,
  recoverKey,
  removeLostKeys,
  removeOwnKey,
  returnKeyGas,
  runResign,
  type HealthyState,
  type RecoverableState,
} from "./manager-recovery";
import type { QuestVoteEnforcerConfig } from "./quest-vote-enforcer";
import { delegationTypedData, type SignedDelegation } from "./signing";
import {
  signUserOpWithWallet,
  userOpHash,
  type PackedUserOp,
  type Submitter,
} from "./user-operation";

const CHAIN = 13579;
/** `packages/core/deployments/13579.json`: the enforcer with the delegate link (ADR 0039) and the collection. */
const CONFIG: QuestVoteEnforcerConfig = {
  chainId: CHAIN,
  multivault: "0xF76d6976DeBFbB012ebc53e925BC4AEFCaA7C6c6",
  enforcer: "0xEF4bf8cD70729BD1121011D25b58830fD52328C6",
  collectionId:
    "0xae2a10b4b578a90f843ca9b13ec2d6ee5471e0d67d9290852717e60ecab68659",
  bestOfId: `0x${"b0".repeat(32)}`,
  startsOnId: `0x${"51".repeat(32)}`,
  endsOnId: `0x${"e0".repeat(32)}`,
};

// Throwaway keys, used only to sign offline in this test.
const OWNER_KEY = privateKeyToAccount(
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
);
const OWNER = OWNER_KEY.address;
const DELEGATE = privateKeyToAccount(
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
).address;
const OLD_KEY = createManagerKey();
const NEW_KEY = createManagerKey();
const OTHER_KEY = createManagerKey();
const ERC1271_MAGIC = "0x1626ba7e";
const executeAbi = parseAbi([
  "function execute(bytes32 _mode, bytes _executionCalldata) payable",
]);

const walletClient = createWalletClient({
  account: OWNER_KEY,
  transport: custom({
    request: async () => {
      throw new Error("signing is local: no request reaches the network");
    },
  }),
});

function memoryStorage(): KeyStorage {
  const map = new Map<string, string>();
  return {
    get: async (id) => map.get(id) ?? null,
    set: async (id, value) => void map.set(id, value),
    delete: async (id) => void map.delete(id),
  };
}

/** What the chain holds. */
type ChainState = {
  code?: Address[];
  signers?: Address[];
  disabled?: Hex[];
  balances?: [Address, bigint][];
  /** Unix seconds of the latest block. */
  now?: bigint;
  /** The DA's signer events, as `getLogs` decodes them; a rejection when the RPC refuses the range. */
  signerLogs?:
    | {
        eventName: "AddedSigner" | "ReplacedSigner";
        args: Record<string, Address>;
        blockNumber: bigint;
      }[]
    | "refused";
};

const has = (list: Address[] | undefined, addr: Address) =>
  (list ?? []).some((a) => isAddressEqual(a, addr));

/**
 * The DAs at the network boundary: `isValidSignature` answers as a threshold-1
 * MultiSigDeleGator does, recovering the raw digest's signer against its signers.
 */
function clientOf(chain: ChainState) {
  const readContract = vi.fn<
    (call: {
      functionName: string;
      args?: readonly unknown[];
    }) => Promise<unknown>
  >(async ({ functionName, args }) => {
    // the arguments are the ones each read encodes: an address, a hash, a signature
    if (functionName === "isSigner")
      return has(chain.signers, args?.[0] as Address); // isSigner(address): its arg is an address
    if (functionName === "disabledDelegations")
      return (chain.disabled ?? []).includes(args?.[0] as Hex); // disabledDelegations(bytes32): its arg is a delegation hash
    if (functionName === "getNonce") return 3n;
    if (functionName === "getSigners") return chain.signers ?? [];
    if (functionName === "isValidSignature") {
      // a signature as the hook hands it in, hex bytes
      const signer = await recoverAddress({
        hash: args?.[0] as Hex,
        signature: args?.[1] as Hex,
      });
      return has(chain.signers, signer) ? ERC1271_MAGIC : "0xffffffff";
    }
    throw new Error(`unexpected read ${functionName}`);
  });
  const client = {
    getCode: vi.fn<(call: { address: Address }) => Promise<Hex | undefined>>(
      async ({ address }) => (has(chain.code, address) ? "0x6080" : undefined),
    ),
    getBalance: vi.fn<(call: { address: Address }) => Promise<bigint>>(
      async ({ address }) =>
        chain.balances?.find(([a]) => isAddressEqual(a, address))?.[1] ?? 0n,
    ),
    estimateFeesPerGas: vi.fn<
      () => Promise<{ maxFeePerGas: bigint; maxPriorityFeePerGas: bigint }>
    >(async () => ({
      maxFeePerGas: 1_000_000_000n,
      maxPriorityFeePerGas: 0n,
    })),
    getLogs: vi.fn<() => Promise<unknown[]>>(async () =>
      chain.signerLogs === "refused"
        ? Promise.reject(new Error("range too wide"))
        : (chain.signerLogs ?? []),
    ),
    getBlock: vi.fn<() => Promise<{ timestamp: bigint }>>(async () => ({
      timestamp: chain.now ?? 1_800_000_000n,
    })),
    readContract,
    verifyTypedData: vi.fn<typeof verifyTypedData>(verifyTypedData),
  };
  // the recovery reads only these: code, balances, fees, the latest block, contract views and the link's signature
  return {
    client: client as unknown as PublicClient,
    readContract,
    getLogs: client.getLogs,
  };
}

const readerOf = (links: SignedDelegation[]): ManagerLinkReader => ({
  managerLinksOf: vi.fn<ManagerLinkReader["managerLinksOf"]>(async () => links),
});

const dmOf = () => deriveDelegationAccount(CHAIN, OWNER, 1);

async function signedLink(salt: Hex = "0x01"): Promise<SignedDelegation> {
  const link = await buildManagerLink({
    config: CONFIG,
    wallet: OWNER,
    capPerQuest: parseEther("1"),
    manager: await dmOf(),
    salt,
  });
  return signManagerLink(walletClient, link, CHAIN);
}

async function detect(
  chain: ChainState,
  {
    key,
    pending,
    links,
  }: {
    key?: ManagerKey;
    pending?: ManagerKey;
    links?: SignedDelegation[];
  } = {},
) {
  const keys = memoryStorage();
  if (key) await saveManagerKey(CHAIN, OWNER, key, keys);
  if (pending) await savePendingManagerKey(CHAIN, OWNER, pending, keys);
  const { client } = clientOf(chain);
  return detectRecovery(
    {
      config: CONFIG,
      client,
      keys,
      links: readerOf(links ?? [await signedLink()]),
    },
    OWNER,
  );
}

describe("detectRecovery", () => {
  it("is healthy when the stored key signs for the DA", async () => {
    const dm = await dmOf();
    expect(
      await detect(
        { code: [dm.address], signers: [OWNER, OLD_KEY.address] },
        { key: OLD_KEY },
      ),
    ).toEqual({
      kind: "healthy",
      manager: dm,
      key: OLD_KEY.address,
    });
  });

  it("finds no key in this browser while the wallet still signs", async () => {
    const dm = await dmOf();
    expect(
      await detect({ code: [dm.address], signers: [OWNER, OLD_KEY.address] }),
    ).toEqual({ kind: "no-key", manager: dm });
  });

  it("finds a stored key the DA does not count a signer", async () => {
    const dm = await dmOf();
    expect(
      await detect({ code: [dm.address], signers: [OWNER] }, { key: OLD_KEY }),
    ).toEqual({
      kind: "key-not-signer",
      manager: dm,
      storedKey: OLD_KEY.address,
    });
  });

  it("finds a pending key already a signer, from a recovery whose promotion did not run", async () => {
    const dm = await dmOf();
    expect(
      await detect(
        { code: [dm.address], signers: [OWNER, NEW_KEY.address] },
        { key: OLD_KEY, pending: NEW_KEY },
      ),
    ).toEqual({
      kind: "pending-key-signer",
      manager: dm,
      key: NEW_KEY,
    });
    expect(
      await detect(
        { code: [dm.address], signers: [OWNER, NEW_KEY.address] },
        { pending: NEW_KEY },
      ),
    ).toMatchObject({
      kind: "pending-key-signer",
    });
  });

  it("ignores a pending key that is not a signer yet", async () => {
    const dm = await dmOf();
    expect(
      await detect(
        { code: [dm.address], signers: [OWNER] },
        { key: OLD_KEY, pending: NEW_KEY },
      ),
    ).toMatchObject({
      kind: "key-not-signer",
    });
  });

  it("reports a DA whose wallet is no longer a signer as taken over", async () => {
    const dm = await dmOf();
    expect(
      await detect(
        { code: [dm.address], signers: [OLD_KEY.address] },
        { key: OLD_KEY },
      ),
    ).toEqual({
      kind: "taken-over",
      manager: dm,
    });
  });

  it("leaves a wallet with no live manager link, or no DA, to the setup", async () => {
    const dm = await dmOf();
    expect(
      await detect({ code: [dm.address], signers: [OWNER] }, { links: [] }),
    ).toEqual({ kind: "not-set-up", manager: dm });
    expect(await detect({}, {})).toEqual({ kind: "not-set-up", manager: dm });
  });

  it("picks no DA between two live manager links", async () => {
    const dm = await dmOf();
    const links = [await signedLink("0x01"), await signedLink("0x02")];
    expect(
      await detect({ code: [dm.address], signers: [OWNER] }, { links }),
    ).toEqual({ kind: "ambiguous-manager-link" });
  });
});

async function noKeyState(): Promise<RecoverableState> {
  return { kind: "no-key", manager: await dmOf() };
}

/** The calls of a batch `execute(mode, executions)`: target, value, callData each. */
function batchOf(callData: Hex) {
  const { functionName, args } = decodeFunctionData({
    abi: executeAbi,
    data: callData,
  });
  expect(functionName).toBe("execute");
  expect(args[0]).toBe(ExecutionMode.BatchDefault);
  const [executions] = decodeAbiParameters(
    [
      {
        type: "tuple[]",
        components: [
          { name: "target", type: "address" },
          { name: "value", type: "uint256" },
          { name: "callData", type: "bytes" },
        ],
      },
    ],
    args[1],
  );
  return executions;
}

describe("listManagerKeys", () => {
  it("lists the DA’s signers less the wallet, this browser’s key marked", async () => {
    const dm = await dmOf();
    const { client, getLogs } = clientOf({
      signers: [OWNER, OLD_KEY.address, OTHER_KEY.address],
    });
    expect(
      await listManagerKeys(client, dm, { thisDeviceKey: OTHER_KEY.address }),
    ).toEqual([
      { address: OLD_KEY.address, thisDevice: false, addedAt: null },
      { address: OTHER_KEY.address, thisDevice: true, addedAt: null },
    ]);
    // without a first block, no log range is scanned
    expect(getLogs).not.toHaveBeenCalled();
  });

  it("dates each key by the latest event that made it a signer", async () => {
    const dm = await dmOf();
    const { client } = clientOf({
      signers: [OWNER, OLD_KEY.address, OTHER_KEY.address],
      signerLogs: [
        { eventName: "AddedSigner", args: { signer: OWNER }, blockNumber: 10n },
        {
          eventName: "AddedSigner",
          args: { signer: OLD_KEY.address },
          blockNumber: 12n,
        },
        {
          eventName: "ReplacedSigner",
          args: { oldSigner: NEW_KEY.address, newSigner: OTHER_KEY.address },
          blockNumber: 20n,
        },
      ],
    });
    expect(await listManagerKeys(client, dm, { fromBlock: 1n })).toEqual([
      { address: OLD_KEY.address, thisDevice: false, addedAt: 12n },
      { address: OTHER_KEY.address, thisDevice: false, addedAt: 20n },
    ]);
  });

  it("lists the keys undated when the RPC refuses the log range", async () => {
    const dm = await dmOf();
    const { client } = clientOf({
      signers: [OWNER, OLD_KEY.address],
      signerLogs: "refused",
    });
    expect(await listManagerKeys(client, dm, { fromBlock: 1n })).toEqual([
      { address: OLD_KEY.address, thisDevice: false, addedAt: null },
    ]);
  });
});

describe("planKeyReplacement", () => {
  it("adds the new key alone when no key is picked", async () => {
    const added = {
      kind: "add-signer",
      callData: addSignerCallData(NEW_KEY.address),
      removed: [],
    };
    expect(planKeyReplacement(await noKeyState(), NEW_KEY.address)).toEqual(
      added,
    );
    expect(planKeyReplacement(await noKeyState(), NEW_KEY.address, [])).toEqual(
      added,
    );
    const notSigner: RecoverableState = {
      kind: "key-not-signer",
      manager: await dmOf(),
      storedKey: OLD_KEY.address,
    };
    expect(planKeyReplacement(notSigner, NEW_KEY.address)).toEqual(added);
  });

  it("replaces the one picked key in a batch of one call to the DA itself", async () => {
    const dm = await dmOf();
    const plan = planKeyReplacement(await noKeyState(), NEW_KEY.address, [
      OLD_KEY.address,
    ]);
    expect(plan.kind).toBe("replace-and-remove");
    expect(plan.removed).toEqual([OLD_KEY.address]);
    expect(batchOf(plan.callData)).toEqual([
      {
        target: dm.address,
        value: 0n,
        callData: replaceSignerCallData(OLD_KEY.address, NEW_KEY.address),
      },
    ]);
  });

  it("replaces the first picked key and removes the others, in one batch", async () => {
    const dm = await dmOf();
    const third = createManagerKey().address;
    const plan = planKeyReplacement(await noKeyState(), NEW_KEY.address, [
      OLD_KEY.address,
      OTHER_KEY.address,
      third,
    ]);
    expect(batchOf(plan.callData)).toEqual([
      {
        target: dm.address,
        value: 0n,
        callData: replaceSignerCallData(OLD_KEY.address, NEW_KEY.address),
      },
      {
        target: dm.address,
        value: 0n,
        callData: removeSignerCallData(OTHER_KEY.address),
      },
      { target: dm.address, value: 0n, callData: removeSignerCallData(third) },
    ]);
    expect(plan.removed).toEqual([OLD_KEY.address, OTHER_KEY.address, third]);
  });

  it("refuses to remove the wallet, the new key, or a key picked twice", async () => {
    const state = await noKeyState();
    expect(() =>
      planKeyReplacement(state, NEW_KEY.address, [OLD_KEY.address, OWNER]),
    ).toThrow(/wallet/);
    expect(() =>
      planKeyReplacement(state, NEW_KEY.address, [
        OWNER.toLowerCase() as Address,
      ]),
    ).toThrow(/wallet/); // a lowercased address is still an Address
    expect(() =>
      planKeyReplacement(state, NEW_KEY.address, [NEW_KEY.address]),
    ).toThrow(/new key/);
    expect(() =>
      planKeyReplacement(state, NEW_KEY.address, [
        OLD_KEY.address,
        OLD_KEY.address,
      ]),
    ).toThrow(/twice/);
  });

  it("is the DA’s own user operation, with no initCode, its call gas growing with each removal", async () => {
    const dm = await dmOf();
    const { client } = clientOf({});
    const one = planKeyReplacement(await noKeyState(), NEW_KEY.address);
    const op = await buildKeyReplacementUserOp(client, {
      chainId: CHAIN,
      manager: dm,
      replacement: one,
    });
    expect(op).toMatchObject({
      sender: dm.address,
      nonce: 3n,
      initCode: "0x",
      callData: one.callData,
    });
    const three = planKeyReplacement(await noKeyState(), NEW_KEY.address, [
      OLD_KEY.address,
      OTHER_KEY.address,
    ]);
    expect(keyReplacementGas(three)).toBeGreaterThan(keyReplacementGas(one));
  });
});

/** A `handleOps` receipt whose operation succeeded or not, as the EntryPoint logs it. */
function receiptFor(op: PackedUserOp, success: boolean): TransactionReceipt {
  const args = {
    userOpHash: userOpHash(CHAIN, op),
    sender: op.sender,
    paymaster: zeroAddress,
    nonce: op.nonce,
    success,
    actualGasCost: 0n,
    actualGasUsed: 100_000n,
  };
  const topics = encodeEventTopics({
    abi: entryPoint07Abi,
    eventName: "UserOperationEvent",
    args,
  });
  const data = encodeAbiParameters(
    [
      { type: "uint256" },
      { type: "bool" },
      { type: "uint256" },
      { type: "uint256" },
    ],
    [args.nonce, success, args.actualGasCost, args.actualGasUsed],
  );
  // the outcome reads status and the EntryPoint's logs (address, topics, data)
  return {
    status: "success",
    logs: [{ address: FRAMEWORK.entryPoint, topics, data }],
  } as unknown as TransactionReceipt;
}

type Sent = { to: Address; data: Hex };

function submitterOf(address: Address, success: boolean) {
  const sent: Sent[] = [];
  const submitter: Submitter = {
    address,
    send: vi.fn<Submitter["send"]>(async (call) => {
      sent.push(call);
      const { args } = decodeFunctionData({
        abi: entryPoint07Abi,
        data: call.data,
      });
      // handleOps(ops, beneficiary): the first op is the one sent
      const [ops] = args as readonly [readonly PackedUserOp[], Address];
      return { hash: "0xfeed" as Hex, receipt: receiptFor(ops[0], success) };
    }),
  };
  return { submitter, sent };
}

async function recover(
  {
    success = true,
    submitterAddress = OWNER,
    float = 0n,
    keys = memoryStorage(),
    pending = true,
    remove = [OLD_KEY.address] as Address[], // typed default for the removed keys
  } = {},
  state?: RecoverableState,
) {
  const dm = await dmOf();
  if (pending) await savePendingManagerKey(CHAIN, OWNER, NEW_KEY, keys);
  const { client } = clientOf({
    code: [dm.address],
    signers: [OWNER, OLD_KEY.address],
    balances: [[NEW_KEY.address, float]],
  });
  const { submitter, sent } = submitterOf(submitterAddress, success);
  const result = await recoverKey({
    ctx: { config: CONFIG, keys },
    client,
    wallet: walletClient,
    state: state ?? (await noKeyState()),
    newKey: NEW_KEY,
    remove,
    submitter,
  });
  return { result, sent, keys, dm };
}

describe("recoverKey", () => {
  it("sends the wallet-signed operation replacing the picked key to the EntryPoint and keeps the new key", async () => {
    const { result, sent, keys, dm } = await recover();
    expect(result).toEqual({ ok: true, hash: "0xfeed" });
    expect(sent).toHaveLength(1);
    expect(isAddressEqual(sent[0].to, FRAMEWORK.entryPoint)).toBe(true);
    const [[op], beneficiary] = decodeFunctionData({
      abi: entryPoint07Abi,
      data: sent[0].data,
    }).args as readonly [readonly PackedUserOp[], Address]; // handleOps(ops, beneficiary)
    expect(beneficiary).toBe(OWNER);
    expect(op.sender).toBe(dm.address);
    expect(op.callData).toBe(
      planKeyReplacement(await noKeyState(), NEW_KEY.address, [OLD_KEY.address])
        .callData,
    );
    // the wallet signs on the MultiSigDeleGator domain of the DA
    const expected = await signUserOpWithWallet(
      walletClient,
      { ...op, signature: "0x" },
      { chainId: CHAIN, accountName: "MultiSigDeleGator" },
    );
    expect(op.signature).toBe(expected.signature);
    expect(await loadManagerKey(CHAIN, OWNER, keys)).toEqual(NEW_KEY);
    expect(await loadPendingManagerKey(CHAIN, OWNER, keys)).toBeNull();
  });

  it("promotes nothing when the operation fails: the old key stays in use, the new one stays pending", async () => {
    const keys = memoryStorage();
    await saveManagerKey(CHAIN, OWNER, OLD_KEY, keys);
    const { result } = await recover({ success: false, keys });
    expect(result).toMatchObject({ ok: false });
    expect(await loadManagerKey(CHAIN, OWNER, keys)).toEqual(OLD_KEY);
    expect(await loadPendingManagerKey(CHAIN, OWNER, keys)).toEqual(NEW_KEY);
  });

  it("refuses a new key that is not the pending one, before anything is signed or sent", async () => {
    const { result, sent } = await recover({ pending: false });
    expect(result).toMatchObject({ ok: false, reason: "key-not-pending" });
    expect(sent).toHaveLength(0);
  });

  it("leaves the key pending when the operation landed but the promotion failed", async () => {
    const base = memoryStorage();
    // the pending slot writes; the key in use cannot be written
    const keys: KeyStorage = {
      ...base,
      set: async (id, value) =>
        id.startsWith("pending:")
          ? base.set(id, value)
          : Promise.reject(new Error("quota")),
    };
    const { result } = await recover({ keys });
    expect(result).toMatchObject({
      ok: false,
      reason: "key-not-saved",
      hash: "0xfeed",
      key: NEW_KEY,
    });
    expect(await loadPendingManagerKey(CHAIN, OWNER, keys)).toEqual(NEW_KEY);
    expect(await loadManagerKey(CHAIN, OWNER, keys)).toBeNull();
  });

  it("lets the new key submit once its float covers the gas", async () => {
    const { result, sent } = await recover({
      submitterAddress: NEW_KEY.address,
      float:
        keyReplacementGas(
          planKeyReplacement(await noKeyState(), NEW_KEY.address, [
            OLD_KEY.address,
          ]),
        ) * 1_000_000_000n,
    });
    expect(result).toEqual({ ok: true, hash: "0xfeed" });
    expect(sent).toHaveLength(1);
  });

  it("refuses a key submitter short of float before the wallet signs", async () => {
    const keys = memoryStorage();
    const { result, sent } = await recover({
      submitterAddress: NEW_KEY.address,
      float: 1n,
      keys,
    });
    expect(result).toMatchObject({ ok: false, reason: "float-too-low" });
    expect(sent).toHaveLength(0);
    expect(await loadManagerKey(CHAIN, OWNER, keys)).toBeNull();
  });

  it("creates the new key in the pending slot, and resumes with it after an interruption", async () => {
    const keys = memoryStorage();
    await saveManagerKey(CHAIN, OWNER, OLD_KEY, keys);
    const key = await prepareNewKey(CHAIN, OWNER, keys);
    expect(await loadPendingManagerKey(CHAIN, OWNER, keys)).toEqual(key);
    expect(await loadManagerKey(CHAIN, OWNER, keys)).toEqual(OLD_KEY);
    expect(await prepareNewKey(CHAIN, OWNER, keys)).toEqual(key);
  });

  it("refuses a picked key the DA does not hold, before the wallet signs", async () => {
    const { result, sent } = await recover({ remove: [OTHER_KEY.address] });
    expect(result).toMatchObject({ ok: false, reason: "not-a-signer" });
    expect(sent).toHaveLength(0);
  });

  it("adds the key alone when nothing is picked", async () => {
    const { sent } = await recover({ remove: [] });
    const [[op]] = decodeFunctionData({
      abi: entryPoint07Abi,
      data: sent[0].data,
    }).args as readonly [readonly PackedUserOp[], Address]; // handleOps(ops, beneficiary)
    expect(
      decodeFunctionData({ abi: multiSigDeleGatorAbi, data: op.callData }),
    ).toEqual({
      functionName: "addSigner",
      args: [NEW_KEY.address],
    });
  });
});

const healthyState = async (): Promise<HealthyState> => ({
  kind: "healthy",
  manager: await dmOf(),
  key: NEW_KEY.address,
});

describe("planKeyRemoval (ADR 0081)", () => {
  it("removes one lost key with a direct removeSigner, several in one batch to the DA itself", async () => {
    const dm = await dmOf();
    expect(planKeyRemoval(await healthyState(), [OLD_KEY.address])).toEqual({
      kind: "remove",
      callData: removeSignerCallData(OLD_KEY.address),
      removed: [OLD_KEY.address],
    });
    const two = planKeyRemoval(await healthyState(), [
      OLD_KEY.address,
      OTHER_KEY.address,
    ]);
    expect(batchOf(two.callData)).toEqual([
      {
        target: dm.address,
        value: 0n,
        callData: removeSignerCallData(OLD_KEY.address),
      },
      {
        target: dm.address,
        value: 0n,
        callData: removeSignerCallData(OTHER_KEY.address),
      },
    ]);
  });

  it("refuses nothing picked, the wallet, this browser’s key, or a key picked twice", async () => {
    const state = await healthyState();
    expect(() => planKeyRemoval(state, [])).toThrow(/no key/i);
    expect(() => planKeyRemoval(state, [OWNER])).toThrow(/wallet/);
    expect(() => planKeyRemoval(state, [NEW_KEY.address])).toThrow(
      /this browser/,
    );
    expect(() =>
      planKeyRemoval(state, [OLD_KEY.address, OLD_KEY.address]),
    ).toThrow(/twice/);
  });
});

describe("addAgentSigner (ADR 0105)", () => {
  const AGENT = OTHER_KEY.address;
  async function add({
    signers = [OWNER, NEW_KEY.address] as Address[],
    agentCode = false,
    float = parseEther("1"),
  } = {}) {
    const dm = await dmOf();
    const { client } = clientOf({
      code: agentCode ? [dm.address, AGENT] : [dm.address],
      signers,
      balances: [[NEW_KEY.address, float]],
    });
    const { submitter, sent } = submitterOf(NEW_KEY.address, true);
    const result = await addAgentSigner({
      config: CONFIG,
      client,
      wallet: walletClient,
      state: await healthyState(),
      agent: AGENT,
      submitter,
    });
    return { result, sent, dm };
  }

  it("sends the wallet-signed addSigner, submitted by this browser’s key", async () => {
    const { result, sent, dm } = await add();
    expect(result).toEqual({ ok: true, hash: "0xfeed" });
    expect(sent).toHaveLength(1);
    const [[op]] = decodeFunctionData({
      abi: entryPoint07Abi,
      data: sent[0].data,
    }).args as readonly [readonly PackedUserOp[], Address]; // handleOps(ops, beneficiary)
    expect(op.sender).toBe(dm.address);
    expect(
      decodeFunctionData({ abi: multiSigDeleGatorAbi, data: op.callData }),
    ).toEqual({ functionName: "addSigner", args: [AGENT] });
    const expected = await signUserOpWithWallet(
      walletClient,
      { ...op, signature: "0x" },
      { chainId: CHAIN, accountName: "MultiSigDeleGator" },
    );
    expect(op.signature).toBe(expected.signature);
  });

  it("sends nothing for an agent that already signs, has code, or cannot be paid for", async () => {
    const already = await add({ signers: [OWNER, NEW_KEY.address, AGENT] });
    expect(already.result).toMatchObject({
      ok: false,
      reason: "already-a-signer",
    });
    // the multisig refuses a signer with code (an upgraded key)
    const upgraded = await add({ agentCode: true });
    expect(upgraded.result).toMatchObject({
      ok: false,
      reason: "agent-has-code",
    });
    const poor = await add({ float: 0n });
    expect(poor.result).toMatchObject({ ok: false, reason: "float-too-low" });
    for (const run of [already, upgraded, poor])
      expect(run.sent).toHaveLength(0);
  });
});

describe("removeLostKeys (ADR 0081)", () => {
  async function removeLost({
    remove = [OLD_KEY.address] as Address[],
    float = parseEther("1"),
    success = true,
  } = {}) {
    const dm = await dmOf();
    const { client } = clientOf({
      code: [dm.address],
      signers: [OWNER, OLD_KEY.address, NEW_KEY.address],
      balances: [[NEW_KEY.address, float]],
    });
    const { submitter, sent } = submitterOf(NEW_KEY.address, success);
    const result = await removeLostKeys({
      config: CONFIG,
      client,
      wallet: walletClient,
      state: await healthyState(),
      remove,
      submitter,
    });
    return { result, sent, dm };
  }

  it("sends the wallet-signed removal, submitted by this browser’s key", async () => {
    const { result, sent, dm } = await removeLost();
    expect(result).toEqual({ ok: true, hash: "0xfeed" });
    expect(sent).toHaveLength(1);
    const [[op]] = decodeFunctionData({
      abi: entryPoint07Abi,
      data: sent[0].data,
    }).args as readonly [readonly PackedUserOp[], Address]; // handleOps(ops, beneficiary)
    expect(op.sender).toBe(dm.address);
    expect(
      decodeFunctionData({ abi: multiSigDeleGatorAbi, data: op.callData }),
    ).toEqual({ functionName: "removeSigner", args: [OLD_KEY.address] });
    const expected = await signUserOpWithWallet(
      walletClient,
      { ...op, signature: "0x" },
      { chainId: CHAIN, accountName: "MultiSigDeleGator" },
    );
    expect(op.signature).toBe(expected.signature);
  });

  it("refuses a key the DA does not hold, or a key short of gas, before the wallet signs", async () => {
    expect(
      (await removeLost({ remove: [OTHER_KEY.address] })).result,
    ).toMatchObject({ ok: false, reason: "not-a-signer" });
    const short = await removeLost({ float: 1n });
    expect(short.result).toMatchObject({ ok: false, reason: "float-too-low" });
    expect(short.sent).toHaveLength(0);
  });

  it("reports a failed operation", async () => {
    expect((await removeLost({ success: false })).result).toMatchObject({
      ok: false,
    });
  });
});

describe("removeOwnKey (ADR 0083)", () => {
  const FEE = 1_000_000_000n; // clientOf's maxFeePerGas

  /** This browser's key as submitter: `handleOps` answers by the op's outcome, a plain transfer by `transferOk`. */
  function ownSubmitterOf(success: boolean, transferOk = true) {
    const sent: { to: Address; data: Hex; value: bigint; gas: bigint }[] = [];
    const submitter: Submitter = {
      address: NEW_KEY.address,
      send: vi.fn<Submitter["send"]>(async (call) => {
        sent.push({ ...call, value: call.value ?? 0n });
        if (call.data === "0x") {
          if (!transferOk) throw new Error("nonce too low");
          return {
            hash: "0xbac0" as Hex,
            receipt: {
              status: "success",
              logs: [],
            } as unknown as TransactionReceipt,
          }; // a transfer: only its status is read
        }
        const { args } = decodeFunctionData({
          abi: entryPoint07Abi,
          data: call.data,
        });
        const [ops] = args as readonly [readonly PackedUserOp[], Address]; // handleOps(ops, beneficiary)
        return { hash: "0xfeed" as Hex, receipt: receiptFor(ops[0], success) };
      }),
    };
    return { submitter, sent };
  }

  async function removeOwn({
    float = parseEther("1"),
    success = true,
    transferOk = true,
  } = {}) {
    const dm = await dmOf();
    const keys = memoryStorage();
    await saveManagerKey(CHAIN, OWNER, NEW_KEY, keys);
    const { client } = clientOf({
      code: [dm.address],
      signers: [OWNER, NEW_KEY.address],
      balances: [[NEW_KEY.address, float]],
    });
    const { submitter, sent } = ownSubmitterOf(success, transferOk);
    const result = await removeOwnKey({
      config: CONFIG,
      client,
      wallet: walletClient,
      state: await healthyState(),
      key: NEW_KEY,
      keys,
      submitter,
    });
    return { result, sent, dm, keys };
  }

  it("removes this browser’s key by the wallet-signed operation it submits, sends its gas back to the wallet, then forgets it", async () => {
    const { result, sent, dm, keys } = await removeOwn();
    expect(sent).toHaveLength(2);
    const [[op]] = decodeFunctionData({
      abi: entryPoint07Abi,
      data: sent[0].data,
    }).args as readonly [readonly PackedUserOp[], Address]; // handleOps(ops, beneficiary)
    expect(op.sender).toBe(dm.address);
    expect(
      decodeFunctionData({ abi: multiSigDeleGatorAbi, data: op.callData }),
    ).toEqual({ functionName: "removeSigner", args: [NEW_KEY.address] });
    const expected = await signUserOpWithWallet(
      walletClient,
      { ...op, signature: "0x" },
      { chainId: CHAIN, accountName: "MultiSigDeleGator" },
    );
    expect(op.signature).toBe(expected.signature);
    // the gas back, keeping two transfers' worth at the current fee
    const back = parseEther("1") - 2n * 21_000n * FEE;
    expect(sent[1]).toMatchObject({
      to: OWNER,
      data: "0x",
      value: back,
      gas: 21_000n,
    });
    expect(result).toEqual({
      ok: true,
      hash: "0xfeed",
      returned: { amount: back, hash: "0xbac0" },
    });
    expect(await loadManagerKey(CHAIN, OWNER, keys)).toBeNull();
  });

  it("refuses a key short of gas before the wallet signs, and keeps it", async () => {
    const { result, sent, keys } = await removeOwn({ float: 1n });
    expect(result).toMatchObject({ ok: false, reason: "float-too-low" });
    expect(sent).toHaveLength(0);
    expect(await loadManagerKey(CHAIN, OWNER, keys)).not.toBeNull();
  });

  it("keeps the key when the operation fails", async () => {
    const { result, sent, keys } = await removeOwn({ success: false });
    expect(result).toMatchObject({ ok: false });
    expect(sent).toHaveLength(1);
    expect(await loadManagerKey(CHAIN, OWNER, keys)).not.toBeNull();
  });

  it("keeps the key, and says so, when its gas could not go back", async () => {
    const { result, keys } = await removeOwn({ transferOk: false });
    expect(result).toMatchObject({
      ok: false,
      reason: "gas-not-returned",
      hash: "0xfeed",
    });
    expect(await loadManagerKey(CHAIN, OWNER, keys)).not.toBeNull();
  });

  it("forgets the key with nothing to send back when its gas is spent", async () => {
    // just enough for the removal: what is left does not cover the transfer
    const dm = await dmOf();
    const keys = memoryStorage();
    await saveManagerKey(CHAIN, OWNER, NEW_KEY, keys);
    const removal =
      keyReplacementGas({
        kind: "remove",
        callData: "0x",
        removed: [NEW_KEY.address],
      }) * FEE;
    const { client } = clientOf({
      code: [dm.address],
      signers: [OWNER, NEW_KEY.address],
      balances: [[NEW_KEY.address, removal]],
    });
    const { submitter, sent } = ownSubmitterOf(true);
    // the balance the gas check reads, then the one left once the removal is paid: under the transfer's margin
    vi.mocked(client.getBalance)
      .mockResolvedValueOnce(removal)
      .mockResolvedValueOnce(21_000n * FEE);
    const result = await removeOwnKey({
      config: CONFIG,
      client,
      wallet: walletClient,
      state: await healthyState(),
      key: NEW_KEY,
      keys,
      submitter,
    });
    expect(result).toEqual({ ok: true, hash: "0xfeed", returned: null });
    expect(sent).toHaveLength(1);
    expect(await loadManagerKey(CHAIN, OWNER, keys)).toBeNull();
  });
});

describe("returnKeyGas (ADR 0085)", () => {
  const FEE = 1_000_000_000n; // clientOf's maxFeePerGas

  function transferSubmitter(ok = true) {
    const sent: { to: Address; value?: bigint; gas: bigint; data: Hex }[] = [];
    const submitter: Submitter = {
      address: OLD_KEY.address,
      send: vi.fn<Submitter["send"]>(async (call) => {
        sent.push(call);
        if (!ok) throw new Error("nonce too low");
        return {
          hash: "0xbac0" as Hex,
          receipt: {
            status: "success",
            logs: [],
          } as unknown as TransactionReceipt,
        }; // a transfer: only its status is read
      }),
    };
    return { submitter, sent };
  }

  it("sends what the key holds to the wallet, keeping two transfers’ worth of gas", async () => {
    const { client } = clientOf({
      balances: [[OLD_KEY.address, parseEther("1")]],
    });
    const { submitter, sent } = transferSubmitter();
    const back = parseEther("1") - 2n * 21_000n * FEE;
    expect(await returnKeyGas({ client, to: OWNER, submitter })).toEqual({
      amount: back,
      hash: "0xbac0",
    });
    expect(sent).toEqual([
      { to: OWNER, data: "0x", value: back, gas: 21_000n },
    ]);
  });

  it("sends nothing when what is left does not cover the transfer", async () => {
    const { client } = clientOf({
      balances: [[OLD_KEY.address, 21_000n * FEE]],
    });
    const { submitter, sent } = transferSubmitter();
    expect(await returnKeyGas({ client, to: OWNER, submitter })).toBeNull();
    expect(sent).toHaveLength(0);
  });

  it("throws when the transfer fails", async () => {
    const { client } = clientOf({
      balances: [[OLD_KEY.address, parseEther("1")]],
    });
    await expect(
      returnKeyGas({
        client,
        to: OWNER,
        submitter: transferSubmitter(false).submitter,
      }),
    ).rejects.toThrow("nonce too low");
  });
});

/** A delegation from the owner's DA, signed by `key` (the old browser key). */
async function dmDelegation(
  key: ManagerKey,
  { expiresAt }: { expiresAt?: bigint } = {},
): Promise<SignedDelegation> {
  const delegateDm = await deriveDelegationAccount(CHAIN, DELEGATE, 1);
  const delegation = buildDelegation({
    config: CONFIG,
    managerLink: await signedLink(),
    delegateManager: delegateDm.address,
    delegateLink: null,
    domainId: CONFIG.collectionId,
    capPerQuest: parseEther("0.5"),
    expiresAt,
  });
  return signDelegationWithKey(key, delegation, CHAIN);
}

/** A relay the owner's DA gives of a voice another DA delegated to it. */
async function dmRelay(key: ManagerKey): Promise<SignedDelegation> {
  const dm = await dmOf();
  const parent = {
    ...(await dmDelegation(createManagerKey())),
    delegate: dm.address,
    delegator: (await deriveDelegationAccount(CHAIN, DELEGATE, 1)).address,
  };
  const nextDm = await deriveDelegationAccount(
    CHAIN,
    "0x00000000000000000000000000000000000000aa",
    1,
  );
  const relay = buildRelay({
    config: CONFIG,
    parent,
    carrierManager: dm.address,
    nextManager: nextDm.address,
    delegateLink: null,
  });
  return signDelegationWithKey(key, relay, CHAIN);
}

describe("planResign and runResign", () => {
  const resignCtx = (chain: ChainState) => ({
    config: CONFIG,
    client: clientOf(chain).client,
  });

  it("copies each void delegation and relay whole, salt included: same hash, a new signature by the new key", async () => {
    const dm = await dmOf();
    const delegation = await dmDelegation(OLD_KEY, {
      expiresAt: 1_900_000_000n,
    });
    const relay = await dmRelay(OLD_KEY);
    // the old key is gone: only the wallet and the new key sign
    const plan = await planResign(
      resignCtx({ signers: [OWNER, NEW_KEY.address] }),
      { manager: dm.address, signed: [delegation, relay] },
    );
    expect(plan.skipped).toEqual([]);
    expect(plan.replacements.map((r) => r.old)).toEqual([delegation, relay]);
    for (const { old, unsigned } of plan.replacements) {
      expect(unsigned.delegate).toBe(old.delegate);
      expect(unsigned.delegator).toBe(old.delegator);
      expect(unsigned.authority).toBe(old.authority);
      expect(unsigned.caveats).toEqual(old.caveats);
      expect(expiryOf(unsigned)).toBe(expiryOf(old));
      expect(unsigned.salt).toBe(old.salt);
      expect(unsigned.signature).toBe("0x");
      expect(getDelegationHashOffchain(unsigned)).toBe(old.hash);
    }

    const resigned = await runResign(NEW_KEY, CHAIN, plan);
    for (const [i, signed] of resigned.entries()) {
      const digest = hashTypedData(
        delegationTypedData(plan.replacements[i].unsigned, CHAIN),
      );
      expect(
        await recoverAddress({ hash: digest, signature: signed.signature }),
      ).toBe(NEW_KEY.address);
      expect(signed.hash).toBe(plan.replacements[i].old.hash);
      expect(signed.signature).not.toBe(plan.replacements[i].old.signature);
    }
  });

  it("skips the ones it should not re-sign: another delegator, expired, disabled, still valid", async () => {
    const dm = await dmOf();
    const other = { ...(await dmDelegation(OLD_KEY)), delegator: DELEGATE };
    const expired = await dmDelegation(OLD_KEY, { expiresAt: 1_700_000_000n });
    const disabled = await dmDelegation(OLD_KEY);
    const stillValid = await dmDelegation(NEW_KEY);
    const plan = await planResign(
      resignCtx({
        signers: [OWNER, NEW_KEY.address],
        disabled: [getDelegationHashOffchain(disabled)],
        now: 1_800_000_000n,
      }),
      { manager: dm.address, signed: [other, expired, disabled, stillValid] },
    );
    expect(plan.replacements).toEqual([]);
    expect(plan.skipped.map((s) => s.reason)).toEqual([
      "other-delegator",
      "expired",
      "disabled",
      "still-valid",
    ]);
    expect(plan.skipped[2].hash).toBe(getDelegationHashOffchain(disabled));
  });

  it("reads the hash from the delegation, not from its hash field", async () => {
    const dm = await dmOf();
    const real = await dmDelegation(OLD_KEY);
    const lying = { ...real, hash: `0x${"00".repeat(32)}` as Hex }; // a hex literal of 32 bytes
    const plan = await planResign(
      resignCtx({
        signers: [OWNER],
        disabled: [getDelegationHashOffchain(real)],
      }),
      {
        manager: dm.address,
        signed: [lying],
      },
    );
    expect(plan.skipped).toEqual([
      { hash: getDelegationHashOffchain(real), reason: "disabled" },
    ]);
  });
});

describe("the manager link is kept", () => {
  it("names no manager-link builder and no DelegationManager write", () => {
    const source = readFileSync(
      fileURLToPath(new URL("./manager-recovery.ts", import.meta.url)),
      "utf8",
    );
    const code = source
      .replace(/\/\*\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");
    for (const name of [
      "buildManagerLink",
      "signManagerLink",
      "revokeManagerLink",
      "disableDelegation",
      "enableDelegation",
      "signDelegation(",
    ]) {
      expect(code).not.toContain(name);
    }
  });

  it("sends one transaction, to the EntryPoint, whose operation only changes the DA’s signers", async () => {
    const link = await signedLink();
    expect((await delegateLinkOf(CONFIG, OWNER, link)).ok).toBe(true);
    const { sent } = await recover();
    expect(
      sent.every((call) => isAddressEqual(call.to, FRAMEWORK.entryPoint)),
    ).toBe(true);
    const [[op]] = decodeFunctionData({
      abi: entryPoint07Abi,
      data: sent[0].data,
    }).args as readonly [readonly PackedUserOp[], Address]; // handleOps(ops, beneficiary)
    const calls = batchOf(op.callData);
    for (const call of calls) {
      expect(isAddressEqual(call.target, op.sender)).toBe(true);
      expect(["addSigner", "replaceSigner", "removeSigner"]).toContain(
        decodeFunctionData({ abi: multiSigDeleGatorAbi, data: call.callData })
          .functionName,
      );
    }
  });
});
