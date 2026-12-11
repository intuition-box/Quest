import { loadQuestVoteEnforcer } from "@intuition-box/core/delegation/deployments";
import { INTUITION } from "@intuition-box/core/intuition/network";
import {
  CHAIN,
  DELEGATE,
  net,
  onboard,
  OTHER,
  OWNER,
  publishDelegation,
  resetNet,
} from "@intuition-box/core/test/fake-network";
import { renderHook, waitFor } from "@testing-library/react";
import { parseEther } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { wrapper } from "@/test/delegation-harness";

import { useDelegationBudget } from "./use-delegation-budget";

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
vi.mock("@intuition-box/core/delegation/manager-key-store", async (actual) =>
  (await import("@/test/delegation-harness")).keyStoreMock(actual),
);

const deployment = loadQuestVoteEnforcer(CHAIN, INTUITION.multivault);
if (deployment.kind !== "deployed")
  throw new Error("the testnet manifest ships with the app");
const config = deployment.config;

beforeEach(async () => {
  resetNet(OWNER.address);
  await publishDelegation(config, OWNER, DELEGATE.address, {
    cap: parseEther("6"),
  });
  await publishDelegation(config, OWNER, OTHER.address, {
    cap: parseEther("4"),
  });
});

const budgetWith = async (balance: bigint) => {
  // OWNER is onboarded by its first delegation: the budget sits on its voting account
  net.balances[(await onboard(config, OWNER)).votingAccount] = balance;
  const { result } = renderHook(() => useDelegationBudget(), {
    wrapper: wrapper(),
  });
  await waitFor(() => expect(result.current).not.toBeNull());
  return result.current;
};

describe('useDelegationBudget: casts covered and the low-balance alert (spec/plan/voting-account.md "Decided" 4)', () => {
  it("counts the casts the balance pays at the total per quest", async () => {
    expect(await budgetWith(parseEther("35"))).toEqual({
      balance: parseEther("35"),
      totalPerQuest: parseEther("10"),
      casts: 3n,
      low: false,
    });
  });

  it("alerts under three casts", async () => {
    expect(await budgetWith(parseEther("29"))).toMatchObject({
      casts: 2n,
      low: true,
    });
  });
});
