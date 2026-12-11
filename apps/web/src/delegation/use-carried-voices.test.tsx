import { loadQuestVoteEnforcer } from "@intuition-box/core/delegation/deployments";
import { deriveVotingAccount } from "@intuition-box/core/delegation/voting-account";
import { INTUITION } from "@intuition-box/core/intuition/network";
import {
  CHAIN,
  DELEGATE,
  net,
  OTHER,
  OWNER,
  publishDelegation,
  resetNet,
} from "@intuition-box/core/test/fake-network";
import { renderHook, waitFor } from "@testing-library/react";
import { parseEther } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { wrapper } from "@/test/delegation-harness";

import { useCarriedVoices } from "./use-carried-voices";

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

beforeEach(() => resetNet(DELEGATE.address));

describe('useCarriedVoices: the voices a wallet carries, read-only (spec/plan/profile.md "Decided" 6)', () => {
  it("lists each owner with domain, cap and the budget left on its voting account", async () => {
    await publishDelegation(config, OWNER, DELEGATE.address, {
      cap: parseEther("2"),
    });
    net.balances[(await deriveVotingAccount(CHAIN, OWNER.address)).address] =
      parseEther("7");
    const { result } = renderHook(() => useCarriedVoices(), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.data).toMatchObject({
      kind: "found",
      voices: [
        {
          owner: OWNER.address,
          domainId: config.collectionId,
          cap: parseEther("2"),
          budget: parseEther("7"),
        },
      ],
    });
  });

  it('does not show a revoked or an expired voice (spec/plan/delegate-phase.md "Flow" 4)', async () => {
    const revoked = await publishDelegation(config, OWNER, DELEGATE.address);
    net.disabled.add(revoked.hash.toLowerCase());
    await publishDelegation(config, OTHER, DELEGATE.address, { expiresAt: 1n });
    const { result } = renderHook(() => useCarriedVoices(), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.data).toEqual({ kind: "found", voices: [] });
  });
});
