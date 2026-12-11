// @vitest-environment node
import {
  concatHex,
  createWalletClient,
  custom,
  isAddressEqual,
  parseEther,
  verifyTypedData,
  type Address,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";

import {
  buildAddSignerUserOp,
  buildKeySetupCall,
  buildSetupCall,
  createAndKeepManagerKey,
  DEFAULT_SETUP_OPTIONS,
  planSetup,
  popupCount,
  readSetupState,
  sendKeySetupCall,
  signAddSignerUserOp,
  submitAddSigner,
  type SetupOptions,
  type SetupPlanStep,
  type SetupState,
} from "./account-setup";
import type { ManagerLinkReader } from "./active-manager";
import {
  addSignerCallData,
  buildDeployManagerCall,
  deriveDelegationAccount,
} from "./delegation-account";
import { FRAMEWORK } from "./framework";
import { createManagerKey } from "./manager-key";
import {
  loadManagerKey,
  saveManagerKey,
  type KeyStorage,
} from "./manager-key-store";
import { buildManagerLink, signManagerLink } from "./manager-link";
import type { QuestVoteEnforcerConfig } from "./quest-vote-enforcer";
import type { SignedDelegation } from "./signing";
import {
  buildHandleOpsCall,
  signUserOpWithWallet,
  type Submitter,
} from "./user-operation";
import {
  buildApproveCall,
  buildDeployCall,
  deriveVotingAccount,
} from "./voting-account";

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
const KEY = createManagerKey();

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

/** What the chain holds for the test wallet. */
type Chain = {
  code?: Address[];
  balances?: [Address, bigint][];
  /** The wallet's latest approval of its voting account (MultiVault type), if any. */
  approval?: number;
  signers?: Address[];
  disabled?: Hex[];
};

function clientOf(chain: Chain) {
  const has = (list: Address[] | undefined, addr: Address) =>
    (list ?? []).some((a) => isAddressEqual(a, addr));
  const readContract = vi.fn<
    (call: {
      functionName: string;
      args?: readonly unknown[];
    }) => Promise<unknown>
  >(async ({ functionName, args }) => {
    // the arguments are the ones each read encodes: an address, then a hash
    if (functionName === "isSigner")
      return has(chain.signers, args?.[0] as Address); // isSigner(address): its arg is an address
    if (functionName === "disabledDelegations")
      return (chain.disabled ?? []).includes(args?.[0] as Hex); // disabledDelegations(bytes32): its arg is a delegation hash
    if (functionName === "getNonce") return 0n;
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
    getLogs: vi.fn<() => Promise<unknown[]>>(async () =>
      chain.approval === undefined
        ? []
        : [
            {
              blockNumber: 1n,
              logIndex: 0,
              args: { approvalType: chain.approval },
            },
          ],
    ),
    readContract,
    verifyTypedData: vi.fn<typeof verifyTypedData>(verifyTypedData),
  };
  // the setup reads only these: code, balances, approval logs, contract views and the link's signature
  return { client: client as unknown as PublicClient, readContract };
}

const readerOf = (links: SignedDelegation[]): ManagerLinkReader => ({
  managerLinksOf: vi.fn<ManagerLinkReader["managerLinksOf"]>(async () => links),
});

async function addresses() {
  const va = await deriveVotingAccount(CHAIN, OWNER);
  const dm = await deriveDelegationAccount(CHAIN, OWNER, 1);
  return { va: va.address, dm };
}

async function signedLink(): Promise<SignedDelegation> {
  const { dm } = await addresses();
  const link = await buildManagerLink({
    config: CONFIG,
    wallet: OWNER,
    capPerQuest: parseEther("1"),
    manager: dm,
    salt: "0x01",
  });
  return signManagerLink(walletClient, link, CHAIN);
}

async function stateOf(
  chain: Chain,
  { key = false, links = [] as SignedDelegation[] } = {},
) {
  // typed default for an empty array
  const keys = memoryStorage();
  if (key) await saveManagerKey(CHAIN, OWNER, KEY, keys);
  const { client } = clientOf(chain);
  return readSetupState(
    { config: CONFIG, client, keys, links: readerOf(links), fromBlock: 0n },
    OWNER,
  );
}

/** Everything done: the chain a finished setup leaves. */
async function doneChain(): Promise<Chain> {
  const { va, dm } = await addresses();
  return {
    code: [va, dm.address],
    balances: [
      [va, parseEther("0.1")],
      [KEY.address, parseEther("0.03")],
    ],
    approval: 1,
    signers: [OWNER, KEY.address],
  };
}

const ids = (steps: readonly SetupPlanStep[]) =>
  steps.map((s) => [s.id, s.signer]);

async function freshState(): Promise<SetupState> {
  return stateOf({});
}

describe("readSetupState", () => {
  it("finds nothing done for a fresh wallet", async () => {
    const { va, dm } = await addresses();
    expect(await freshState()).toEqual({
      wallet: OWNER,
      votingAccount: va,
      manager: dm,
      votingAccountDeployed: false,
      depositApproved: false,
      budget: 0n,
      managerDeployed: false,
      walletIsManagerSigner: false,
      key: null,
      keyIsManagerSigner: false,
      keyFloat: 0n,
      managerLink: "missing",
    });
  });

  it("reads a half-done setup: account funded, manager deployed, key kept but not added", async () => {
    const { va, dm } = await addresses();
    const state = await stateOf(
      {
        code: [va, dm.address],
        balances: [[va, parseEther("0.1")]],
        approval: 1,
        signers: [OWNER],
      },
      { key: true },
    );
    expect(state).toMatchObject({
      votingAccountDeployed: true,
      depositApproved: true,
      budget: parseEther("0.1"),
      managerDeployed: true,
      walletIsManagerSigner: true,
      key: KEY.address,
      keyIsManagerSigner: false,
      keyFloat: 0n,
      managerLink: "missing",
    });
  });

  it("reads a finished setup, the live manager link included", async () => {
    const state = await stateOf(await doneChain(), {
      key: true,
      links: [await signedLink()],
    });
    expect(state).toMatchObject({
      votingAccountDeployed: true,
      depositApproved: true,
      managerDeployed: true,
      walletIsManagerSigner: true,
      key: KEY.address,
      keyIsManagerSigner: true,
      keyFloat: parseEther("0.03"),
      managerLink: "live",
    });
  });

  it("does not count an approval for both deposit and redemption (ADR 0012)", async () => {
    const { va } = await addresses();
    expect((await stateOf({ code: [va], approval: 3 })).depositApproved).toBe(
      false,
    );
  });

  it("reports a disabled manager link as missing", async () => {
    const link = await signedLink();
    const state = await stateOf(
      { ...(await doneChain()), disabled: [link.hash] },
      { key: true, links: [link] },
    );
    expect(state.managerLink).toBe("missing");
  });
});

describe("planSetup", () => {
  it("uses every popup saver by default: ADR 0056’s, and ADR 0065’s once proven on 13579", () => {
    expect(DEFAULT_SETUP_OPTIONS).toEqual({
      floatFirst: true,
      deployByInitCode: true,
      keyDeploysVotingAccount: true,
      oneTransfer: true,
    });
  });

  it("opens 4 popups for a fresh wallet by default", async () => {
    expect(
      popupCount(
        planned(planSetup(await freshState(), DEFAULT_SETUP_OPTIONS, AMOUNTS)),
      ),
    ).toBe(4);
  });

  it("plans every part for a fresh wallet, in the plan’s order, without the savers", async () => {
    const plan = planSetup(await freshState(), {
      floatFirst: false,
      deployByInitCode: false,
    });
    expect(plan.kind).toBe("steps");
    if (plan.kind !== "steps") return;
    expect(ids(plan.steps)).toEqual([
      ["deploy-voting-account", "wallet-tx"],
      ["approve-deposit", "wallet-tx"],
      ["fund-budget", "wallet-tx"],
      ["create-key", "key"],
      ["deploy-manager", "wallet-tx"],
      ["sign-add-signer", "wallet-signature"],
      ["submit-add-signer", "wallet-tx"],
      ["send-float", "wallet-tx"],
      ["sign-manager-link", "wallet-signature"],
    ]);
  });

  it("sends the float first and lets the key submit addSigner (ADR 0045, change 1)", async () => {
    const plan = planSetup(await freshState(), {
      floatFirst: true,
      deployByInitCode: false,
    });
    if (plan.kind !== "steps") throw new Error("expected steps");
    expect(ids(plan.steps)).toEqual([
      ["deploy-voting-account", "wallet-tx"],
      ["approve-deposit", "wallet-tx"],
      ["fund-budget", "wallet-tx"],
      ["create-key", "key"],
      ["deploy-manager", "wallet-tx"],
      ["send-float", "wallet-tx"],
      ["sign-add-signer", "wallet-signature"],
      ["submit-add-signer", "key"],
      ["sign-manager-link", "wallet-signature"],
    ]);
  });

  it("deploys the delegation account through the addSigner operation’s initCode (ADR 0045, change 2)", async () => {
    const plan = planSetup(await freshState(), {
      floatFirst: true,
      deployByInitCode: true,
    });
    if (plan.kind !== "steps") throw new Error("expected steps");
    expect(plan.steps.map((s) => s.id)).not.toContain("deploy-manager");
    expect(plan.steps.find((s) => s.id === "sign-add-signer")).toEqual({
      id: "sign-add-signer",
      signer: "wallet-signature",
      withInitCode: true,
    });
  });

  it("resumes a half-done setup where it stopped", async () => {
    const { va, dm } = await addresses();
    const state = await stateOf(
      {
        code: [va, dm.address],
        balances: [[va, parseEther("0.1")]],
        approval: 1,
        signers: [OWNER],
      },
      { key: true },
    );
    const plan = planSetup(state, { floatFirst: true, deployByInitCode: true });
    if (plan.kind !== "steps") throw new Error("expected steps");
    expect(plan.steps).toEqual([
      { id: "send-float", signer: "wallet-tx" },
      // the delegation account exists already: no initCode
      {
        id: "sign-add-signer",
        signer: "wallet-signature",
        withInitCode: false,
      },
      { id: "submit-add-signer", signer: "key" },
      { id: "sign-manager-link", signer: "wallet-signature" },
    ]);
  });

  it("plans nothing once the setup is done", async () => {
    const state = await stateOf(await doneChain(), {
      key: true,
      links: [await signedLink()],
    });
    expect(
      planSetup(state, { floatFirst: true, deployByInitCode: true }),
    ).toEqual({ kind: "steps", steps: [] });
  });

  it("adds a new browser’s key to a finished setup", async () => {
    const state = await stateOf(
      { ...(await doneChain()), signers: [OWNER, createManagerKey().address] },
      {
        links: [await signedLink()],
      },
    );
    const plan = planSetup(state, DEFAULT_SETUP_OPTIONS, AMOUNTS);
    if (plan.kind !== "steps") throw new Error("expected steps");
    // Float first by default (ADR 0056): the new key pays for its own addSigner; the budget is there, so the float goes alone.
    expect(plan.steps.map((s) => s.id)).toEqual([
      "create-key",
      "send-float",
      "sign-add-signer",
      "submit-add-signer",
    ]);
  });

  it("stops when the wallet no longer signs for its delegation account: recovery, not setup", async () => {
    const state = await stateOf(
      { ...(await doneChain()), signers: [KEY.address] },
      { key: true },
    );
    expect(planSetup(state)).toEqual({
      kind: "blocked",
      reason: "manager-taken-over",
    });
  });

  it("stops when two manager links are live", async () => {
    const state: SetupState = {
      ...(await freshState()),
      managerLink: "ambiguous",
    };
    expect(planSetup(state)).toEqual({
      kind: "blocked",
      reason: "ambiguous-manager-link",
    });
  });
});

describe("popupCount", () => {
  const cases: [boolean, boolean, number][] = [
    [false, false, 8],
    [true, false, 7],
    [false, true, 7],
    [true, true, 6],
  ];
  it.each(cases)(
    "counts the wallet popups of a fresh setup (floatFirst %s, deployByInitCode %s): %i",
    async (floatFirst, deployByInitCode, n) => {
      const plan = planSetup(await freshState(), {
        floatFirst,
        deployByInitCode,
      });
      if (plan.kind !== "steps") throw new Error("expected steps");
      expect(popupCount(plan.steps)).toBe(n);
    },
  );
});

/** ADR 0065's two savers on top of ADR 0056's. */
const ALL: SetupOptions = {
  floatFirst: true,
  deployByInitCode: true,
  keyDeploysVotingAccount: true,
  oneTransfer: true,
};
const AMOUNTS = { budget: parseEther("0.1"), float: parseEther("0.03") };

const planned = (plan: ReturnType<typeof planSetup>): SetupPlanStep[] => {
  if (plan.kind !== "steps")
    throw new Error(`expected steps, got ${plan.reason}`);
  return plan.steps;
};

describe("planSetup with the key deploying and one transfer (ADR 0065)", () => {
  it("opens 4 popups for a fresh wallet, in the ADR’s order", async () => {
    const steps = planned(planSetup(await freshState(), ALL, AMOUNTS));
    expect(steps).toEqual([
      { id: "create-key", signer: "key" },
      { id: "send-float-and-budget", signer: "wallet-tx" },
      { id: "deploy-voting-account", signer: "key" },
      { id: "forward-budget", signer: "key" },
      { id: "approve-deposit", signer: "wallet-tx" },
      { id: "sign-add-signer", signer: "wallet-signature", withInitCode: true },
      { id: "submit-add-signer", signer: "key" },
      { id: "sign-manager-link", signer: "wallet-signature" },
    ]);
    expect(popupCount(steps)).toBe(4);
  });

  const cases: [boolean, boolean, number][] = [
    [false, false, 6],
    [true, false, 5],
    [false, true, 5],
    [true, true, 4],
  ];
  it.each(cases)(
    "counts the popups of a fresh setup (keyDeploysVotingAccount %s, oneTransfer %s): %i",
    async (keyDeploysVotingAccount, oneTransfer, n) => {
      const steps = planned(
        planSetup(
          await freshState(),
          { ...ALL, keyDeploysVotingAccount, oneTransfer },
          AMOUNTS,
        ),
      );
      expect(popupCount(steps)).toBe(n);
    },
  );

  it("pays the key its float first when only the key deploys", async () => {
    const steps = planned(
      planSetup(await freshState(), { ...ALL, oneTransfer: false }),
    );
    expect(ids(steps)).toEqual([
      ["create-key", "key"],
      ["send-float", "wallet-tx"],
      ["deploy-voting-account", "key"],
      ["fund-budget", "wallet-tx"],
      ["approve-deposit", "wallet-tx"],
      ["sign-add-signer", "wallet-signature"],
      ["submit-add-signer", "key"],
      ["sign-manager-link", "wallet-signature"],
    ]);
  });

  it("lets the wallet deploy when only one transfer is on", async () => {
    const steps = planned(
      planSetup(
        await freshState(),
        { ...ALL, keyDeploysVotingAccount: false },
        AMOUNTS,
      ),
    );
    expect(ids(steps).slice(0, 4)).toEqual([
      ["create-key", "key"],
      ["send-float-and-budget", "wallet-tx"],
      ["deploy-voting-account", "wallet-tx"],
      ["forward-budget", "key"],
    ]);
  });

  it("resumes once the key holds float and budget: the key deploys and forwards, no second transfer", async () => {
    const state = await stateOf(
      { balances: [[KEY.address, AMOUNTS.budget + AMOUNTS.float]] },
      { key: true },
    );
    expect(ids(planned(planSetup(state, ALL, AMOUNTS))).slice(0, 3)).toEqual([
      ["deploy-voting-account", "key"],
      ["forward-budget", "key"],
      ["approve-deposit", "wallet-tx"],
    ]);
  });

  it("shows the budget still held by the key after the deployment’s gas", async () => {
    // the deployment paid gas from the float: the key holds less than budget + float, more than the budget
    const { va } = await addresses();
    const state = await stateOf(
      { code: [va], balances: [[KEY.address, AMOUNTS.budget + 1n]] },
      { key: true },
    );
    expect(planned(planSetup(state, ALL, AMOUNTS))[0]).toEqual({
      id: "forward-budget",
      signer: "key",
    });
  });

  it("skips the deployment when someone else deployed the voting account", async () => {
    const { va } = await addresses();
    const state = await stateOf({ code: [va] }, { key: true });
    const steps = planned(planSetup(state, ALL, AMOUNTS));
    expect(steps.map((s) => s.id)).not.toContain("deploy-voting-account");
    expect(ids(steps).slice(0, 3)).toEqual([
      ["send-float-and-budget", "wallet-tx"],
      ["forward-budget", "key"],
      ["approve-deposit", "wallet-tx"],
    ]);
  });

  it("retries the forward after it failed: the chain is unchanged, the budget still on the key", async () => {
    const { va } = await addresses();
    const chain: Chain = {
      code: [va],
      balances: [[KEY.address, AMOUNTS.budget + AMOUNTS.float - 1_000n]],
    };
    const before = planned(
      planSetup(await stateOf(chain, { key: true }), ALL, AMOUNTS),
    );
    expect(before[0]).toEqual({ id: "forward-budget", signer: "key" });
    const state = await stateOf(chain, { key: true });
    const failed = await sendKeySetupCall(
      {
        estimateGas: vi.fn<() => Promise<bigint>>(async () => 30_000n),
      },
      {
        call: await buildKeySetupCall(CONFIG, state, "forward-budget", AMOUNTS),
        submitter: {
          address: KEY.address,
          send: vi.fn<Submitter["send"]>(async () => ({
            hash: "0xdead" as Hex,
            receipt: {
              status: "reverted",
              logs: [],
            } as unknown as TransactionReceipt,
          })), // only the status is read
        },
      },
    );
    expect(failed).toMatchObject({ ok: false, hash: "0xdead" });
    // a reverted transfer moves nothing: the same balances plan the same forward
    expect(
      planned(planSetup(await stateOf(chain, { key: true }), ALL, AMOUNTS)),
    ).toEqual(before);
  });

  it("sends only the float when the budget is already on the voting account", async () => {
    const { va } = await addresses();
    const state = await stateOf(
      { code: [va], balances: [[va, AMOUNTS.budget]], approval: 1 },
      { key: true },
    );
    expect(ids(planned(planSetup(state, ALL, AMOUNTS))).slice(0, 1)).toEqual([
      ["send-float", "wallet-tx"],
    ]);
  });

  it("funds a spent budget from the wallet when the key holds no more than its float", async () => {
    const state = await stateOf(
      { ...(await doneChain()), balances: [[KEY.address, parseEther("0.03")]] },
      {
        key: true,
        links: [await signedLink()],
      },
    );
    expect(planned(planSetup(state, ALL, AMOUNTS))).toEqual([
      { id: "fund-budget", signer: "wallet-tx" },
    ]);
  });

  it("plans nothing once the setup is done", async () => {
    const state = await stateOf(await doneChain(), {
      key: true,
      links: [await signedLink()],
    });
    expect(planSetup(state, ALL, AMOUNTS)).toEqual({
      kind: "steps",
      steps: [],
    });
  });

  it("needs the typed amounts to tell a budget held by the key", async () => {
    const state = await freshState();
    expect(() => planSetup(state, ALL)).toThrow(/amounts/);
  });
});

describe("the key’s setup calls (ADR 0065)", () => {
  it("deploys the voting account with the wallet’s factory call: same address, the wallet its owner", async () => {
    const state: SetupState = { ...(await freshState()), key: KEY.address };
    const va = await deriveVotingAccount(CHAIN, OWNER);
    expect(va.owner).toBe(OWNER);
    expect(
      await buildKeySetupCall(CONFIG, state, "deploy-voting-account", AMOUNTS),
    ).toEqual(buildDeployCall(va));
  });

  it("forwards the typed budget to the voting account", async () => {
    const state: SetupState = {
      ...(await freshState()),
      key: KEY.address,
      keyFloat: AMOUNTS.budget + AMOUNTS.float,
    };
    expect(
      await buildKeySetupCall(CONFIG, state, "forward-budget", AMOUNTS),
    ).toEqual({ to: state.votingAccount, data: "0x", value: AMOUNTS.budget });
  });

  it("refuses to forward a budget the key does not hold, or without a key", async () => {
    const state: SetupState = {
      ...(await freshState()),
      key: KEY.address,
      keyFloat: AMOUNTS.budget,
    };
    await expect(
      buildKeySetupCall(CONFIG, state, "forward-budget", AMOUNTS),
    ).rejects.toThrow(/holds/);
    await expect(
      buildKeySetupCall(
        CONFIG,
        await freshState(),
        "deploy-voting-account",
        AMOUNTS,
      ),
    ).rejects.toThrow(/key/);
  });

  it("sends with the gas estimated from the key, and reads the outcome", async () => {
    const state: SetupState = { ...(await freshState()), key: KEY.address };
    const call = await buildKeySetupCall(
      CONFIG,
      state,
      "deploy-voting-account",
      AMOUNTS,
    );
    const estimateGas = vi.fn<() => Promise<bigint>>(async () => 250_000n);
    const send = vi.fn<Submitter["send"]>(async () => ({
      hash: "0xabc" as Hex,
      receipt: { status: "success", logs: [] } as unknown as TransactionReceipt,
    })); // only the status is read
    expect(
      await sendKeySetupCall(
        { estimateGas },
        { call, submitter: { address: KEY.address, send } },
      ),
    ).toEqual({ ok: true, hash: "0xabc" });
    expect(estimateGas).toHaveBeenCalledWith({
      account: KEY.address,
      to: call.to,
      data: call.data,
      value: call.value,
    });
    expect(send).toHaveBeenCalledWith({ ...call, gas: 250_000n });
  });

  it("returns a failure the plan retries when the call cannot be estimated or sent", async () => {
    const state: SetupState = {
      ...(await freshState()),
      key: KEY.address,
      keyFloat: AMOUNTS.budget + AMOUNTS.float,
    };
    const call = await buildKeySetupCall(
      CONFIG,
      state,
      "forward-budget",
      AMOUNTS,
    );
    const send = vi.fn<Submitter["send"]>();
    const result = await sendKeySetupCall(
      {
        estimateGas: vi.fn<() => Promise<bigint>>(async () =>
          Promise.reject(new Error("insufficient funds for gas")),
        ),
      },
      { call, submitter: { address: KEY.address, send } },
    );
    expect(result).toEqual({
      ok: false,
      hash: null,
      message: "insufficient funds for gas",
    });
    expect(send).not.toHaveBeenCalled();
  });
});

describe("buildSetupCall", () => {
  it("sends float and budget to the key in one transfer (ADR 0065)", async () => {
    const state: SetupState = { ...(await freshState()), key: KEY.address };
    expect(
      await buildSetupCall(CONFIG, state, "send-float-and-budget", AMOUNTS),
    ).toEqual({ to: KEY.address, value: AMOUNTS.budget + AMOUNTS.float });
    await expect(
      buildSetupCall(
        CONFIG,
        await freshState(),
        "send-float-and-budget",
        AMOUNTS,
      ),
    ).rejects.toThrow(/key/);
    await expect(
      buildSetupCall(CONFIG, state, "send-float-and-budget", {
        budget: 0n,
        float: 1n,
      }),
    ).rejects.toThrow(/positive/);
  });

  it("deploys and approves the voting account as voting-account.ts does", async () => {
    const state = await freshState();
    const va = await deriveVotingAccount(CHAIN, OWNER);
    const amounts = { budget: 1n, float: 1n };
    expect(
      await buildSetupCall(CONFIG, state, "deploy-voting-account", amounts),
    ).toEqual(buildDeployCall(va));
    expect(
      await buildSetupCall(CONFIG, state, "approve-deposit", amounts),
    ).toEqual(buildApproveCall(CONFIG.multivault, va.address));
  });

  it("funds the budget and the float with the amounts the user typed", async () => {
    const state: SetupState = { ...(await freshState()), key: KEY.address };
    const amounts = { budget: 123_456n, float: 7_890n };
    expect(await buildSetupCall(CONFIG, state, "fund-budget", amounts)).toEqual(
      { to: state.votingAccount, value: 123_456n },
    );
    expect(await buildSetupCall(CONFIG, state, "send-float", amounts)).toEqual({
      to: KEY.address,
      value: 7_890n,
    });
  });

  it("deploys the delegation account through the SimpleFactory", async () => {
    const state = await freshState();
    expect(
      await buildSetupCall(CONFIG, state, "deploy-manager", {
        budget: 1n,
        float: 1n,
      }),
    ).toEqual(buildDeployManagerCall(state.manager));
  });

  it("refuses a zero amount", async () => {
    const state: SetupState = { ...(await freshState()), key: KEY.address };
    await expect(
      buildSetupCall(CONFIG, state, "fund-budget", { budget: 0n, float: 1n }),
    ).rejects.toThrow(/positive/);
    await expect(
      buildSetupCall(CONFIG, state, "send-float", { budget: 1n, float: 0n }),
    ).rejects.toThrow(/positive/);
  });

  it("refuses the float before a key exists", async () => {
    await expect(
      buildSetupCall(CONFIG, await freshState(), "send-float", {
        budget: 1n,
        float: 1n,
      }),
    ).rejects.toThrow(/key/);
  });
});

describe("createAndKeepManagerKey", () => {
  it("keeps a new key for the wallet in this browser", async () => {
    const keys = memoryStorage();
    const key = await createAndKeepManagerKey(CHAIN, OWNER, keys);
    expect(await loadManagerKey(CHAIN, OWNER, keys)).toEqual(key);
  });
});

describe("the addSigner user operation", () => {
  it("adds the key on the existing manager, its nonce read from the delegation account", async () => {
    const { dm } = await addresses();
    const { client, readContract } = clientOf({});
    const op = await buildAddSignerUserOp(client, {
      chainId: CHAIN,
      manager: dm,
      key: KEY.address,
      withInitCode: false,
    });
    expect(op.sender).toBe(dm.address);
    expect(op.callData).toBe(addSignerCallData(KEY.address));
    expect(op.initCode).toBe("0x");
    expect(readContract).toHaveBeenCalledWith(
      expect.objectContaining({
        address: dm.address,
        functionName: "getNonce",
      }),
    );
  });

  it("carries the delegation account’s initCode: the SimpleFactory, then its deploy calldata", async () => {
    const { dm } = await addresses();
    const { client, readContract } = clientOf({});
    const op = await buildAddSignerUserOp(client, {
      chainId: CHAIN,
      manager: dm,
      key: KEY.address,
      withInitCode: true,
    });
    expect(op.sender).toBe(dm.address);
    expect(op.callData).toBe(addSignerCallData(KEY.address));
    expect(op.initCode).toBe(
      concatHex([FRAMEWORK.simpleFactory, buildDeployManagerCall(dm).data]),
    );
    expect(readContract).toHaveBeenCalledWith(
      expect.objectContaining({
        address: FRAMEWORK.entryPoint,
        functionName: "getNonce",
        args: [dm.address, 0n],
      }),
    );
  });

  it("is signed by the wallet on the MultiSigDeleGator domain", async () => {
    const { dm } = await addresses();
    const { client } = clientOf({});
    const op = await buildAddSignerUserOp(client, {
      chainId: CHAIN,
      manager: dm,
      key: KEY.address,
      withInitCode: true,
    });
    const signed = await signAddSignerUserOp(walletClient, op, CHAIN);
    const expected = await signUserOpWithWallet(walletClient, op, {
      chainId: CHAIN,
      accountName: "MultiSigDeleGator",
    });
    expect(signed.signature).toBe(expected.signature);
  });

  it("is submitted as signed, by the submitter given", async () => {
    const { dm } = await addresses();
    const { client } = clientOf({});
    const op = await buildAddSignerUserOp(client, {
      chainId: CHAIN,
      manager: dm,
      key: KEY.address,
      withInitCode: false,
    });
    const signed = await signAddSignerUserOp(walletClient, op, CHAIN);
    const send = vi.fn<Submitter["send"]>(async () => ({
      hash: "0xabc" as Hex,
      // a reverted handleOps: the outcome needs no log
      receipt: {
        status: "reverted",
        logs: [],
      } as unknown as TransactionReceipt,
    }));
    const submitter: Submitter = { address: KEY.address, send };
    const result = await submitAddSigner({
      chainId: CHAIN,
      op: signed,
      submitter,
    });
    expect(send).toHaveBeenCalledWith(buildHandleOpsCall(signed, KEY.address));
    expect(result).toMatchObject({ ok: false, hash: "0xabc" });
  });
});
