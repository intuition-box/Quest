// @vitest-environment node
import { ExecutionMode } from "@metamask/smart-accounts-kit";
import {
  decodeFunctionData,
  encodeAbiParameters,
  hexToBigInt,
  parseEther,
  sliceHex,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { describe, expect, it, vi } from "vitest";

import { multivaultV2Abi } from "../intuition/abi";
import { accountAbi } from "./account-operation";
import { FRAMEWORK } from "./framework";
import {
  APPROVAL_DEPOSIT,
  buildApproveCall,
  buildDeployCall,
  buildFundCall,
  buildWithdrawBudgetUserOp,
  deriveVotingAccount,
  readVotingAccountState,
  setupStep,
  type VotingAccountState,
} from "./voting-account";

const WALLET: Address = "0x1111111111111111111111111111111111111111";
const OTHER: Address = "0x2222222222222222222222222222222222222222";
const MULTIVAULT: Address = "0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91";
const CHAIN = 13579;
const VA: Address = "0x3333333333333333333333333333333333333333";
/** A scan start block (the first enforcer's deployment): no voting account of ours was approved before it. */
const START = 9_564_199n;

describe("deriveVotingAccount", () => {
  it("gives each wallet one deterministic address", async () => {
    const a = await deriveVotingAccount(CHAIN, WALLET);
    const b = await deriveVotingAccount(CHAIN, WALLET);
    const c = await deriveVotingAccount(CHAIN, OTHER);
    expect(a.address).toBe(b.address);
    expect(a.address).not.toBe(c.address);
    expect(a.address).not.toBe(WALLET);
  });

  // The addresses QuestVoteEnforcer.votingAccountOf derives on chain
  // (contracts/test/QuestVoteEnforcer.t.sol, test_VotingAccountOf_MatchesTheSmartAccountsKit):
  // an SDK bump that moves the derivation fails here before it strands a budget.
  it.each([
    [
      "0x1111111111111111111111111111111111111111",
      "0x13eFc9C5c3B853C894802Cf71B658ec586D2d909",
    ],
    [
      "0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74",
      "0xb6387Fa120e00122ae0A861D85bdfcE8FF933f96",
    ],
  ] as const)(
    "derives the address the enforcer derives for %s, on 13579 and 1155",
    async (owner, expected) => {
      for (const chainId of [13579, 1155]) {
        expect((await deriveVotingAccount(chainId, owner)).address).toBe(
          expected,
        );
      }
    },
  );
});

describe("buildDeployCall", () => {
  it("deploys through the canonical SimpleFactory, sent by the wallet", async () => {
    const account = await deriveVotingAccount(CHAIN, WALLET);
    const call = buildDeployCall(account);
    expect(call.to).toBe(FRAMEWORK.simpleFactory);
    expect(call.data).toBe(account.factoryData);
    expect(call.value).toBe(0n);
  });
});

describe("buildFundCall", () => {
  it("funds or tops up the delegation budget: TRUST from the wallet to the voting account", () => {
    const va = "0x3333333333333333333333333333333333333333";
    expect(buildFundCall(va, parseEther("1"))).toEqual({
      to: va,
      value: parseEther("1"),
    });
  });

  it("refuses a zero amount", () => {
    expect(() => buildFundCall(WALLET, 0n)).toThrow(/positive/);
  });
});

describe("buildApproveCall", () => {
  it("approves the voting account for deposits only: it never redeems for the wallet (ADR 0012)", () => {
    const call = buildApproveCall(MULTIVAULT, VA);
    expect(call.to).toBe(MULTIVAULT);
    expect(call.value).toBe(0n);
    const decoded = decodeFunctionData({
      abi: multivaultV2Abi,
      data: call.data,
    });
    expect(decoded.functionName).toBe("approve");
    expect(decoded.args).toEqual([VA, APPROVAL_DEPOSIT]);
    // MultiVault v1.1.0 ApprovalTypes: NONE 0, DEPOSIT 1, REDEMPTION 2, BOTH 3
    expect(APPROVAL_DEPOSIT).toBe(1);
  });
});

describe("buildWithdrawBudgetUserOp", () => {
  const reads = (nonce: bigint) =>
    ({
      readContract: vi.fn<
        (call: {
          address: Address;
          functionName: string;
          args: readonly unknown[];
        }) => Promise<unknown>
      >(async ({ address, functionName, args }) => {
        expect([address, functionName, args]).toEqual([
          FRAMEWORK.entryPoint,
          "getNonce",
          [VA, 0n],
        ]);
        return nonce;
      }),
    }) as unknown as PublicClient; // only `readContract` is reached

  it("is the voting account’s single execution sending the amount to the wallet, at its nonce, with no fee", async () => {
    const op = await buildWithdrawBudgetUserOp(reads(4n), {
      chainId: CHAIN,
      votingAccount: VA,
      wallet: WALLET,
      amount: parseEther("0.5"),
    });
    expect([
      op.sender,
      op.nonce,
      op.maxFeePerGas,
      op.maxPriorityFeePerGas,
    ]).toEqual([VA, 4n, 0n, 0n]);
    const { functionName, args } = decodeFunctionData({
      abi: accountAbi,
      data: op.callData,
    });
    expect(functionName).toBe("execute");
    expect(args[0]).toBe(ExecutionMode.SingleDefault);
    // ERC-7579 single execution: target (20) | value (32) | calldata
    expect(sliceHex(args[1], 0, 20)).toBe(WALLET.toLowerCase());
    expect(hexToBigInt(sliceHex(args[1], 20, 52))).toBe(parseEther("0.5"));
    expect(args[1].length).toBe(2 + 52 * 2);
  });

  it("refuses a zero amount before any read", async () => {
    const client = reads(0n);
    await expect(
      buildWithdrawBudgetUserOp(client, {
        chainId: CHAIN,
        votingAccount: VA,
        wallet: WALLET,
        amount: 0n,
      }),
    ).rejects.toThrow(/positive/);
    expect(client.readContract).not.toHaveBeenCalled();
  });
});

/** A public client mocked at the network boundary: code, balance, logs. */
function mockClient({
  code,
  balance,
  approvals,
}: {
  code: `0x${string}` | undefined;
  balance: bigint;
  approvals: number[];
}) {
  const getLogs = vi.fn<() => Promise<unknown[]>>(async () =>
    approvals.map((approvalType, i) => ({
      blockNumber: BigInt(i + 1),
      logIndex: 0,
      data: encodeAbiParameters([{ type: "uint8" }], [approvalType]),
      topics: [],
      args: { approvalType },
    })),
  );
  return {
    client: {
      getCode: vi.fn<() => Promise<Hex | undefined>>(async () => code),
      getBalance: vi.fn<() => Promise<bigint>>(async () => balance),
      getLogs,
    } as unknown as PublicClient, // the three methods the service calls
    getLogs,
  };
}

describe("setupStep", () => {
  const ready: VotingAccountState = {
    deployed: true,
    balance: parseEther("1"),
    approval: "deposit",
  };

  it("deploys, approves for deposits, then funds the delegation budget", () => {
    expect(setupStep({ deployed: false, balance: 0n, approval: "none" })).toBe(
      "deploy",
    );
    expect(setupStep({ ...ready, approval: "none", balance: 0n })).toBe(
      "approve",
    );
    expect(setupStep({ ...ready, balance: 0n })).toBe("fund");
    expect(setupStep(ready)).toBe("ready");
  });

  it("asks a step 1 account approved for BOTH to approve again, for deposits only", () => {
    expect(setupStep({ ...ready, approval: "both" })).toBe("approve");
    expect(setupStep({ ...ready, approval: "redemption" })).toBe("approve");
  });
});

describe("readVotingAccountState", () => {
  it("reports a fresh wallet: nothing deployed, funded or approved", async () => {
    const { client } = mockClient({
      code: undefined,
      balance: 0n,
      approvals: [],
    });
    const state = await readVotingAccountState(client, {
      wallet: WALLET,
      votingAccount: VA,
      multivault: MULTIVAULT,
      fromBlock: START,
    });
    expect(state).toEqual({ deployed: false, balance: 0n, approval: "none" });
  });

  it("reads the approval of this (sender = voting account, receiver = wallet) pair", async () => {
    const { client, getLogs } = mockClient({
      code: "0x60806040",
      balance: parseEther("1"),
      approvals: [1],
    });
    const state = await readVotingAccountState(client, {
      wallet: WALLET,
      votingAccount: VA,
      multivault: MULTIVAULT,
      fromBlock: START,
    });
    expect(state).toEqual({
      deployed: true,
      balance: parseEther("1"),
      approval: "deposit",
    });
    expect(getLogs).toHaveBeenCalledWith(
      expect.objectContaining({
        address: MULTIVAULT,
        args: { sender: VA, receiver: WALLET },
        fromBlock: START,
      }),
    );
  });

  it("treats the latest approval as the one in force, and names each type", async () => {
    for (const [approvals, approval] of [
      [[1, 0], "none"],
      [[3, 1], "deposit"],
      [[1, 2], "redemption"],
      [[1, 3], "both"],
    ] as const) {
      const { client } = mockClient({
        code: "0x60",
        balance: 0n,
        approvals: [...approvals],
      });
      const state = await readVotingAccountState(client, {
        wallet: WALLET,
        votingAccount: VA,
        multivault: MULTIVAULT,
        fromBlock: START,
      });
      expect(state.approval).toBe(approval);
    }
  });
});
