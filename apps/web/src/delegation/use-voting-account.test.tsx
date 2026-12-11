import { accountUserOpHash } from "@intuition-box/core/delegation/account-operation";
import { FRAMEWORK } from "@intuition-box/core/delegation/framework";
import {
  buildWithdrawBudgetUserOp,
  deriveVotingAccount,
} from "@intuition-box/core/delegation/voting-account";
import { INTUITION } from "@intuition-box/core/intuition/network";
import {
  CHAIN,
  fakeClient,
  net,
  OWNER,
  resetNet,
} from "@intuition-box/core/test/fake-network";
import { act, renderHook, waitFor } from "@testing-library/react";
import {
  encodeAbiParameters,
  encodeEventTopics,
  parseEther,
  zeroAddress,
  type Log,
} from "viem";
import { entryPoint07Abi } from "viem/account-abstraction";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { wrapper } from "@/test/delegation-harness";

import { useVotingAccount } from "./use-voting-account";

vi.mock(
  "wagmi",
  async () => (await import("@/test/delegation-harness")).wagmiMock,
);
vi.mock(
  "@intuition-box/core/delegation/rpc-client",
  async () => (await import("@/test/delegation-harness")).rpcClientMock,
);
vi.mock(
  "wagmi/actions",
  async () => (await import("@/test/delegation-harness")).wagmiActionsMock,
);
vi.mock(
  "@/intuition/multivault",
  async () => (await import("@/test/delegation-harness")).multivaultMock,
);
vi.mock(
  "@intuition-box/core/intuition/graphql",
  async () => (await import("@/test/delegation-harness")).graphqlMock,
);

/** The latest `ApprovalTypeUpdated` the vault emitted for the pair: DEPOSIT is 1. */
const approved = (approvalType: number) => [
  { blockNumber: 1n, logIndex: 0, args: { approvalType } },
];

let va: `0x${string}`;
beforeEach(async () => {
  resetNet(OWNER.address);
  va = (await deriveVotingAccount(CHAIN, OWNER.address)).address;
});

describe("useVotingAccount (spec/plan/voting-account.md)", () => {
  it("resumes at the first step a fresh wallet needs: deploy", async () => {
    const { result } = renderHook(() => useVotingAccount(), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(result.current.status.kind).toBe("read"));
    const status = result.current.status;
    if (status.kind !== "read") throw new Error("not read");
    expect(status.info.account.address).toBe(va);
    expect(status.info.step).toBe("deploy");
  });

  it("asks for approval again when step 1 approved BOTH, then for funds, then is ready", async () => {
    net.owners[va] = OWNER.address;
    net.approvalLogs = approved(3);
    const first = renderHook(() => useVotingAccount(), { wrapper: wrapper() });
    await waitFor(() =>
      expect(first.result.current.status).toMatchObject({
        info: { step: "approve" },
      }),
    );

    net.approvalLogs = approved(1);
    const second = renderHook(() => useVotingAccount(), { wrapper: wrapper() });
    await waitFor(() =>
      expect(second.result.current.status).toMatchObject({
        info: { step: "fund" },
      }),
    );

    net.balances[va] = parseEther("2");
    const third = renderHook(() => useVotingAccount(), { wrapper: wrapper() });
    await waitFor(() =>
      expect(third.result.current.status).toMatchObject({
        info: { step: "ready" },
      }),
    );
  });

  it("deploys through the SimpleFactory, approves the vault for deposits and funds from the wallet", async () => {
    const { result } = renderHook(() => useVotingAccount(), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(result.current.status.kind).toBe("read"));
    await act(() => result.current.deploy());
    await act(() => result.current.approve());
    await act(() => result.current.fund(parseEther("3")));
    expect(net.sent.map((s) => s.to)).toEqual([
      FRAMEWORK.simpleFactory,
      INTUITION.multivault,
      va,
    ]);
    expect(net.sent[2].value).toBe(parseEther("3"));
  });

  it("names a refused transaction before the wallet is asked", async () => {
    const { result } = renderHook(() => useVotingAccount(), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(result.current.status.kind).toBe("read"));
    net.callError = new Error("execution reverted");
    await expect(result.current.deploy()).rejects.toThrow("execution reverted");
    expect(net.sent).toEqual([]);
  });

  it("withdraws by the account’s own user operation, sent by the wallet, and reads its outcome", async () => {
    net.owners[va] = OWNER.address;
    net.approvalLogs = approved(1);
    net.balances[va] = parseEther("2");
    const { result } = renderHook(() => useVotingAccount(), {
      wrapper: wrapper(),
    });
    await waitFor(() =>
      expect(result.current.status).toMatchObject({ info: { step: "ready" } }),
    );

    const op = await buildWithdrawBudgetUserOp(fakeClient, {
      chainId: CHAIN,
      votingAccount: va,
      wallet: OWNER.address,
      amount: parseEther("1"),
    });
    const userOpHash = accountUserOpHash(CHAIN, op);
    net.receiptLogs = [
      // a receipt log: only address, topics and data are read
      {
        address: FRAMEWORK.entryPoint,
        topics: encodeEventTopics({
          abi: entryPoint07Abi,
          eventName: "UserOperationEvent",
          args: { userOpHash, sender: va, paymaster: zeroAddress },
        }),
        data: encodeAbiParameters(
          [
            { type: "uint256" },
            { type: "bool" },
            { type: "uint256" },
            { type: "uint256" },
          ],
          [0n, true, 0n, 0n],
        ),
      } as unknown as Log,
    ];
    await act(() => result.current.withdraw(parseEther("1")));
    expect(net.sent).toHaveLength(1);
    expect(net.sent[0].to).toBe(FRAMEWORK.entryPoint);
    expect(net.sent[0].gas).toBeGreaterThan(0n);
  });

  it("reports a withdrawal the EntryPoint did not run", async () => {
    net.userOpSucceeds = null;
    net.owners[va] = OWNER.address;
    net.approvalLogs = approved(1);
    net.balances[va] = parseEther("2");
    const { result } = renderHook(() => useVotingAccount(), {
      wrapper: wrapper(),
    });
    await waitFor(() =>
      expect(result.current.status).toMatchObject({ info: { step: "ready" } }),
    );
    await expect(result.current.withdraw(parseEther("1"))).rejects.toThrow(
      "No UserOperationEvent for this operation",
    );
    await expect(result.current.withdraw(parseEther("5"))).rejects.toThrow(
      "more than the voting account holds",
    );
  });

  it("has nothing to read without a wallet", () => {
    resetNet(undefined);
    const { result } = renderHook(() => useVotingAccount(), {
      wrapper: wrapper(),
    });
    expect(result.current.status).toEqual({ kind: "no-wallet" });
  });
});
