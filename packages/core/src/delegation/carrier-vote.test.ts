// @vitest-environment node
import { decodePermissionContexts } from "@metamask/smart-accounts-kit/utils";
import {
  createWalletClient,
  custom,
  decodeAbiParameters,
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  getAddress,
  hexToBigInt,
  parseAbi,
  parseEther,
  sliceHex,
  stringToHex,
  verifyTypedData,
  type Address,
  type Hex,
  type Log,
  type TransactionReceipt,
} from "viem";
import { entryPoint07Abi } from "viem/account-abstraction";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";

import { multivaultV2Abi } from "../intuition/abi";
import type { ManagerLinkReader } from "./active-manager";
import {
  castCarrierVote,
  planCarrierVote,
  type CarrierVoteInput,
  type CarrierVotePlan,
} from "./carrier-vote";
import type { CarriedChain } from "./delegate-vote";
import { deriveDelegationAccount } from "./delegation-account";
import type { DelegationWindow } from "./delegation-window";
import { buildDelegation } from "./delegations";
import { FRAMEWORK } from "./framework";
import { saveManagerKey, type KeyStorage } from "./manager-key-store";
import {
  buildManagerLink,
  managerLinkHash,
  signManagerLink,
} from "./manager-link";
import type { OwnVoteContext, OwnVoteEntry } from "./own-vote";
import { ARGS_ABI, type QuestVoteEnforcerConfig } from "./quest-vote-enforcer";
import type { SignedDelegation } from "./signing";
import {
  userOpHash,
  type PackedUserOp,
  type Submitter,
} from "./user-operation";
import { deriveVotingAccount } from "./voting-account";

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
const CARRIER_KEY = privateKeyToAccount(
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
);
const CARRIER = CARRIER_KEY.address;
const X_KEY = privateKeyToAccount(
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
);
const Y_KEY = privateKeyToAccount(
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
);
const BROWSER_KEY = {
  privateKey:
    "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba" as Hex,
};
const BROWSER = privateKeyToAccount(BROWSER_KEY.privateKey).address;

const QUEST: Hex = `0x${"90".repeat(32)}`;
const ENTRY_A: Hex = `0x${"a0".repeat(32)}`;
const ENTRY_B: Hex = `0x${"b1".repeat(32)}`;
/** `(entry, best of, quest)` per entry, and its counter-triple. */
const TRIPLE: Record<Hex, Hex> = {
  [ENTRY_A]: `0x${"a1".repeat(32)}`,
  [ENTRY_B]: `0x${"b2".repeat(32)}`,
};
const COUNTER: Record<Hex, Hex> = {
  [TRIPLE[ENTRY_A]]: `0x${"a2".repeat(32)}`,
  [TRIPLE[ENTRY_B]]: `0x${"b3".repeat(32)}`,
};
const FOR_A = TRIPLE[ENTRY_A];
const AGAINST_A = COUNTER[FOR_A];
const AGAINST_B = COUNTER[TRIPLE[ENTRY_B]];
const ENTRY_OF: Record<Hex, Hex> = {
  [FOR_A]: ENTRY_A,
  [AGAINST_A]: ENTRY_A,
  [TRIPLE[ENTRY_B]]: ENTRY_B,
  [AGAINST_B]: ENTRY_B,
};
const entryOf = (termId: Hex) => ENTRY_OF[termId];

const CURVE = 1n;
const MIN_DEPOSIT = parseEther("0.001");
/** 1 % entry fee: each earlier deposit on a term lowers the next floor by 9 900 / 10 000. */
const FEES = { entryFee: 100n, exitFee: 0n, protocolFee: 0n };
const SLIPPAGE_BPS = 100n;
const DIGEST: Hex = `0x${"ab".repeat(32)}`;
const TX: Hex = `0x${"77".repeat(32)}`;
const DAY = 86_400n;
const NOW = 1_800_000_000n;
const ADMIN: Address = "0x9999999999999999999999999999999999999999";
const OPEN: DelegationWindow = {
  kind: "scheduled",
  start: NOW - 3n * DAY,
  end: NOW + 2n * DAY,
  opensAt: NOW,
  closesAt: NOW + DAY,
  startsOn: { timestamp: String(NOW - 3n * DAY), admin: ADMIN },
  endsOn: { timestamp: String(NOW + 2n * DAY), admin: ADMIN },
};
const NOT_OPEN: DelegationWindow = {
  ...OPEN,
  opensAt: NOW + DAY,
  closesAt: NOW + 2n * DAY,
};

/** A concave curve: a deposit after another on the same term buys fewer shares per wei. */
const curve = (assets: bigint) => 2n * assets - (assets * assets) / 10n ** 19n;
const floor = (shares: bigint) => (shares * (10_000n - SLIPPAGE_BPS)) / 10_000n;
const afterFees = (shares: bigint, earlier: number) => {
  let out = shares;
  for (let i = 0; i < earlier; i++) out = (out * 9_900n) / 10_000n;
  return out;
};
/** The floor of `assets` deposited on a term after `before` wei landed there in `earlier` deposits. */
const floorAfter = (before: bigint, assets: bigint, earlier: number) =>
  floor(afterFees(curve(before + assets) - curve(before), earlier));

const OWN: OwnVoteEntry[] = [
  { termId: FOR_A, side: "for", amount: parseEther("0.3") },
  { termId: AGAINST_B, side: "against", amount: parseEther("0.2") },
];

const signer = (account: typeof CARRIER_KEY) =>
  createWalletClient({
    account,
    transport: custom({
      request: async () => {
        throw new Error("signing is local: no request reaches the network");
      },
    }),
  });

async function managerLinkOf(
  account: typeof CARRIER_KEY,
): Promise<SignedDelegation> {
  const manager = await deriveDelegationAccount(CHAIN, account.address, 1);
  const unsigned = await buildManagerLink({
    config: CONFIG,
    wallet: account.address,
    capPerQuest: parseEther("2"),
    manager,
    salt: "0x01",
  });
  return signManagerLink(signer(account), unsigned, CHAIN);
}

function memoryStorage(): KeyStorage {
  const map = new Map<string, string>();
  return {
    get: async (id) => map.get(id) ?? null,
    set: async (id, value) => void map.set(id, value),
    delete: async (id) => void map.delete(id),
  };
}

type World = {
  /** The carrier's VA balance. */
  budget?: bigint;
  /** The browser key's balance. */
  float?: bigint;
  /** `wallet:term` pairs holding shares. */
  held?: string[];
  /** Carried owners whose VA is empty. */
  empty?: Address[];
  keyKept?: boolean;
};

/** The chain at the network boundary, as the planner and the cast read it. */
async function world(w: World = {}) {
  const carrierDm = await deriveDelegationAccount(CHAIN, CARRIER, 1);
  const carrierVa = await deriveVotingAccount(CHAIN, CARRIER);
  const carrierLink = await managerLinkOf(CARRIER_KEY);
  const carried: CarriedChain[] = await Promise.all(
    [X_KEY, Y_KEY].map(async (owner, i) => {
      const link = await managerLinkOf(owner);
      const delegation = buildDelegation({
        config: CONFIG,
        managerLink: link,
        delegateManager: carrierDm.address,
        delegateLink: null,
        domainId: CONFIG.collectionId,
        capPerQuest: parseEther("1"),
      });
      // the planner reads no signature; the DelegationManager checks it on chain
      return {
        chain: [
          { ...delegation, signature: `0x${String(i + 1).repeat(130)}` as Hex },
          link,
        ],
        owner: owner.address,
      };
    }),
  );
  const ownerVas = await Promise.all(
    [X_KEY, Y_KEY].map(
      async (o) =>
        [
          (await deriveVotingAccount(CHAIN, o.address)).address,
          o.address,
        ] as const,
    ),
  );
  const storage = memoryStorage();
  if (w.keyKept ?? true)
    await saveManagerKey(
      CHAIN,
      CARRIER,
      { address: BROWSER, privateKey: BROWSER_KEY.privateKey },
      storage,
    );

  const readContract = vi.fn<
    (call: {
      functionName: string;
      args?: readonly unknown[];
    }) => Promise<unknown>
  >(async ({ functionName, args }) => {
    const a = args ?? [];
    switch (functionName) {
      case "getBondingCurveConfig":
        return {
          registry: FRAMEWORK.delegationManager,
          defaultCurveId: CURVE,
        };
      case "getGeneralConfig":
        return { minDeposit: MIN_DEPOSIT, feeDenominator: 10_000n };
      case "getVaultFees":
        return FEES;
      case "calculateTripleId":
        return TRIPLE[a[0] as Hex]; // (entry, best of, quest): the entry is the first argument
      case "getCounterIdFromTripleId":
        return COUNTER[a[0] as Hex]; // the triple is the only argument
      case "getShares":
        return (w.held ?? []).includes(
          `${getAddress(a[0] as Address)}:${a[1] as string}`,
        )
          ? 5n
          : 0n; // (owner, term, curve)
      case "previewDeposit":
        return [curve(a[2] as bigint), a[2] as bigint]; // (term, curve, assets)
      case "disabledDelegations":
      case "isUsed":
        return false;
      case "isSigner":
        return [CARRIER, BROWSER].includes(a[0] as Address); // the address is the only argument
      case "getNonce":
        return 3n;
      case "getPackedUserOperationTypedDataHash":
        return DIGEST;
      default:
        throw new Error(`unexpected read ${functionName}`);
    }
  });
  const getBalance = vi.fn<(call: { address: Address }) => Promise<bigint>>(
    async ({ address }) => {
      if (address === carrierVa.address) return w.budget ?? parseEther("1");
      if (address === BROWSER) return w.float ?? parseEther("1");
      const owner = ownerVas.find(([va]) => va === address)?.[1];
      if (owner) return (w.empty ?? []).includes(owner) ? 0n : parseEther("10");
      throw new Error(`unexpected balance ${address}`);
    },
  );
  const getCode = vi.fn<() => Promise<Hex | undefined>>(
    async () => "0x6080" as Hex,
  );
  const estimateFeesPerGas = vi.fn<
    () => Promise<{ maxFeePerGas: bigint; maxPriorityFeePerGas: bigint }>
  >(async () => ({
    maxFeePerGas: 10n,
    maxPriorityFeePerGas: 1n,
  }));
  const call = vi.fn<
    (call: {
      account: Address;
      to: Address;
      data: Hex;
      value: bigint;
    }) => Promise<{ data: Hex }>
  >(async (_call) => ({ data: "0x" as Hex }));
  // the planner and the cast reach the chain through these reads only
  const client = {
    readContract,
    getBalance,
    getCode,
    estimateFeesPerGas,
    call,
    verifyTypedData,
  } as unknown as OwnVoteContext["client"] &
    Parameters<typeof castCarrierVote>[0];
  const ctx: OwnVoteContext = {
    config: CONFIG,
    client,
    links: {
      managerLinksOf: vi.fn<ManagerLinkReader["managerLinksOf"]>(async () => [
        carrierLink,
      ]),
    },
    storage,
  };
  return { ctx, client, carrierDm, carrierLink, carried, call };
}

const plan = (
  ctx: OwnVoteContext,
  carried: CarriedChain[],
  over: Partial<CarrierVoteInput> = {},
) =>
  planCarrierVote(ctx, {
    wallet: CARRIER,
    questId: QUEST,
    entryOf,
    slippageBps: SLIPPAGE_BPS,
    ownEntries: OWN,
    window: OPEN,
    now: NOW,
    carried,
    ...over,
  });

const redeemAbi = parseAbi([
  "function redeemDelegations(bytes[] permissionContexts, bytes32[] modes, bytes[] executionCallDatas)",
]);

/** Each execution of a call: its chain, the wallet credited, and the lines with their floors. */
function executionsOf(data: Hex) {
  const { args } = decodeFunctionData({ abi: redeemAbi, data });
  const [contexts, , executions] = args;
  const chains = decodePermissionContexts([...contexts]);
  return executions.map((execution, i) => {
    const deposit = decodeFunctionData({
      abi: multivaultV2Abi,
      data: sliceHex(execution, 52),
    });
    if (deposit.functionName !== "depositBatch")
      throw new Error(`not a depositBatch: ${deposit.functionName}`);
    const [receiver, terms, , assets, minShares] = deposit.args;
    const [voteArgs] = decodeAbiParameters(
      ARGS_ABI,
      chains[i][chains[i].length - 1].caveats[0].args,
    );
    return {
      chain: chains[i],
      value: hexToBigInt(sliceHex(execution, 20, 52)),
      receiver,
      lines: terms.map((termId, j) => ({
        termId,
        assets: assets[j],
        minShares: minShares[j],
      })),
      startsOn: voteArgs.startsOn.timestamp,
    };
  });
}

const managerPlan = (p: CarrierVotePlan) => {
  if (p.kind !== "manager")
    throw new Error(`expected a delegation account plan, got ${p.kind}`);
  return p;
};

describe("planCarrierVote: the carrier’s own voice and the voices it carries in one call (ADR 0059)", () => {
  it("casts the own lines first, then each carried voice, floored after the deposits before it on the same term", async () => {
    const { ctx, carrierDm, carrierLink, carried } = await world();
    const result = managerPlan(await plan(ctx, carried));
    if (!result.call) throw new Error("no call");
    expect(result.own.kind).toBe("in-call");
    expect(result.call.redeemer).toBe(carrierDm.address);
    // ADR 0046: 500,000 plus 1,000,000 per chain, the own chain counted
    expect(result.call.callGasLimit).toBe(3_500_000n);

    const [own, x, y] = executionsOf(result.call.data);
    expect(own.chain.map(managerLinkHash)).toEqual([
      managerLinkHash(carrierLink),
    ]);
    expect(own.receiver).toBe(CARRIER);
    expect(own.value).toBe(parseEther("0.5"));
    expect(own.lines).toEqual([
      {
        termId: FOR_A,
        assets: parseEther("0.3"),
        minShares: floorAfter(0n, parseEther("0.3"), 0),
      },
      {
        termId: AGAINST_B,
        assets: parseEther("0.2"),
        minShares: floorAfter(0n, parseEther("0.2"), 0),
      },
    ]);
    // the carried voices repeat the own lines, each after the own deposit and the voices before it
    expect([x.receiver, y.receiver]).toEqual([X_KEY.address, Y_KEY.address]);
    expect(x.lines).toEqual([
      {
        termId: FOR_A,
        assets: parseEther("0.3"),
        minShares: floorAfter(parseEther("0.3"), parseEther("0.3"), 1),
      },
      {
        termId: AGAINST_B,
        assets: parseEther("0.2"),
        minShares: floorAfter(parseEther("0.2"), parseEther("0.2"), 1),
      },
    ]);
    expect(y.lines).toEqual([
      {
        termId: FOR_A,
        assets: parseEther("0.3"),
        minShares: floorAfter(parseEther("0.6"), parseEther("0.3"), 2),
      },
      {
        termId: AGAINST_B,
        assets: parseEther("0.2"),
        minShares: floorAfter(parseEther("0.4"), parseEther("0.2"), 2),
      },
    ]);
    // every chain carries the schedule witnesses: the carried ones need them
    expect([own, x, y].map((e) => e.startsOn)).toEqual(
      Array(3).fill(stringToHex(OPEN.startsOn.timestamp)),
    );
    expect(result.carried.casts.map((c) => c.deposits)).toEqual([
      x.lines,
      y.lines,
    ]);
    expect(result.carried.notCast).toEqual([]);
  });

  it("a blocked own line: the own part is named and left out, the call carries the voices alone, floored as the first deposits", async () => {
    const { ctx, carried } = await world({ held: [`${CARRIER}:${AGAINST_A}`] });
    const result = managerPlan(await plan(ctx, carried));
    expect(result.own).toEqual({
      kind: "blocked",
      blocked: [
        {
          termId: FOR_A,
          reason: "holds-other-side",
          stake: {
            owner: CARRIER,
            termId: FOR_A,
            entryId: ENTRY_A,
            holds: "against",
          },
        },
      ],
    });
    if (!result.call) throw new Error("no call");
    expect(result.call.callGasLimit).toBe(2_500_000n);
    const [x, y] = executionsOf(result.call.data);
    expect([x.receiver, y.receiver]).toEqual([X_KEY.address, Y_KEY.address]);
    expect(x.lines[0].minShares).toBe(floorAfter(0n, parseEther("0.3"), 0));
    expect(y.lines[0].minShares).toBe(
      floorAfter(parseEther("0.3"), parseEther("0.3"), 1),
    );
  });

  it("budget-low: the wallet votes the own lines, the call carries the voices alone", async () => {
    const { ctx, carried } = await world({ budget: parseEther("0.4") });
    const result = managerPlan(await plan(ctx, carried));
    expect(result.own).toMatchObject({
      kind: "wallet",
      reason: "budget-low",
      need: parseEther("0.5"),
      have: parseEther("0.4"),
    });
    if (!result.call) throw new Error("no call");
    expect(executionsOf(result.call.data).map((e) => e.receiver)).toEqual([
      X_KEY.address,
      Y_KEY.address,
    ]);
  });

  it("outside the window: the call is the own vote alone, with no schedule witness", async () => {
    const { ctx, carrierLink, carried } = await world();
    const result = managerPlan(await plan(ctx, carried, { window: NOT_OPEN }));
    expect(result.carried.notCast.map((n) => n.reason)).toEqual([
      "window-not-open",
      "window-not-open",
    ]);
    if (!result.call) throw new Error("no call");
    expect(result.call.callGasLimit).toBe(1_500_000n);
    const [own, ...rest] = executionsOf(result.call.data);
    expect(rest).toEqual([]);
    expect(own.chain.map(managerLinkHash)).toEqual([
      managerLinkHash(carrierLink),
    ]);
    expect(own.startsOn).toBe("0x");
  });

  it("nothing to send: the own part blocked and no voice castable", async () => {
    const { ctx, carried } = await world({
      held: [`${CARRIER}:${AGAINST_A}`],
      empty: [X_KEY.address, Y_KEY.address],
    });
    const result = managerPlan(await plan(ctx, carried));
    expect(result.call).toBeNull();
    expect(result.own.kind).toBe("blocked");
    expect(result.carried.notCast.map((n) => n.reason)).toEqual([
      "empty-balance",
      "empty-balance",
    ]);
  });
});

describe("planCarrierVote: the DA cannot run the vote", () => {
  it("no-key: the own lines go to the wallet, the carried voices are planned and wait", async () => {
    const { ctx, carried } = await world({ keyKept: false });
    const result = await plan(ctx, carried);
    expect(result).toMatchObject({
      kind: "wallet",
      reason: "no-key",
      own: { kind: "lines", total: parseEther("0.5") },
    });
    expect(result.carried.casts.map((c) => c.owner)).toEqual([
      X_KEY.address,
      Y_KEY.address,
    ]);
    // nothing lands before them in a call that is not sent: floored as the first deposits
    expect(result.carried.casts[0].deposits[0].minShares).toBe(
      floorAfter(0n, parseEther("0.3"), 0),
    );
  });

  it("float-low: the key cannot pay the gas of all chains", async () => {
    const { ctx, carried } = await world({ float: 1n });
    const result = await plan(ctx, carried);
    // handleOps gas (verification 300k + call 3.5M + pre-verification 60k + overhead 150k) at 10 wei
    expect(result).toMatchObject({
      kind: "wallet",
      reason: "float-low",
      need: 4_010_000n * 10n,
      have: 1n,
      own: { kind: "lines" },
    });
  });
});

/** `UserOperationEvent(success)` for the operation `handleOps` carries. */
function landed(data: Hex): Log[] {
  const { args } = decodeFunctionData({ abi: entryPoint07Abi, data });
  const [op] = args[0] as readonly PackedUserOp[]; // handleOps(ops, beneficiary)
  const topics = encodeEventTopics({
    abi: entryPoint07Abi,
    eventName: "UserOperationEvent",
    args: {
      userOpHash: userOpHash(CHAIN, op),
      sender: op.sender,
      paymaster: "0x0000000000000000000000000000000000000000",
    },
  });
  const logData = encodeAbiParameters(
    [
      { type: "uint256" },
      { type: "bool" },
      { type: "uint256" },
      { type: "uint256" },
    ],
    [op.nonce, true, 0n, 100_000n],
  );
  // a log carries more fields; the outcome reads address, topics and data
  return [
    { address: FRAMEWORK.entryPoint, topics, data: logData } as unknown as Log,
  ];
}

describe("castCarrierVote", () => {
  it("simulates the call from the DA, then sends it as the DA’s one user operation", async () => {
    const { ctx, client, call, carrierDm, carried } = await world();
    const p = managerPlan(await plan(ctx, carried));
    if (!p.call) throw new Error("no call");
    const send = vi.fn<Submitter["send"]>(async ({ data }) => {
      // a receipt carries more fields; the outcome reads status and logs
      const receipt = {
        status: "success",
        logs: landed(data),
      } as unknown as TransactionReceipt;
      return { hash: TX, receipt };
    });
    const result = await castCarrierVote(client, {
      chainId: CHAIN,
      plan: { ...p, call: p.call },
      submitter: { address: BROWSER, send },
    });
    expect(call).toHaveBeenCalledWith({
      account: carrierDm.address,
      to: FRAMEWORK.delegationManager,
      data: p.call.data,
      value: 0n,
    });
    expect(send).toHaveBeenCalledTimes(1);
    const { args } = decodeFunctionData({
      abi: entryPoint07Abi,
      data: send.mock.calls[0][0].data,
    });
    const [op] = args[0] as readonly PackedUserOp[]; // handleOps(ops, beneficiary)
    expect([op.sender, op.callData]).toEqual([carrierDm.address, p.call.data]);
    expect(result).toEqual({ ok: true, hash: TX });
  });
});
