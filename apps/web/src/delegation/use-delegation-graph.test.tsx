import { loadQuestVoteEnforcer } from "@intuition-box/core/delegation/deployments";
import { INTUITION } from "@intuition-box/core/intuition/network";
import {
  CHAIN,
  DELEGATE,
  OWNER,
  publishDelegation,
  publishWalletDelegation,
  resetNet,
} from "@intuition-box/core/test/fake-network";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { wrapper } from "@/test/delegation-harness";

import { useDelegationGraph } from "./use-delegation-graph";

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

beforeEach(() => resetNet(undefined));

describe("useDelegationGraph: the Delegations page reads the delegation account model (ADR 0047)", () => {
  it("draws a delegation signed through the delegation accounts, wallet to wallet", async () => {
    await publishDelegation(config, OWNER, DELEGATE.address);
    const { result } = renderHook(() => useDelegationGraph(), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(result.current.status).not.toBe("pending"));
    if (result.current.error) throw result.current.error;
    const data = result.current.data;
    expect(data?.kind).toBe("found");
    expect(
      data?.kind === "found" && data.links.map((l) => [l.from, l.to]),
    ).toEqual([[OWNER.address, DELEGATE.address]]);
  });

  it("no longer draws a wallet-model delegation", async () => {
    await publishWalletDelegation(config, OWNER, DELEGATE.address);
    const { result } = renderHook(() => useDelegationGraph(), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(result.current.data).toBeDefined());
    const data = result.current.data;
    expect(data?.kind === "found" ? data.links : []).toEqual([]);
  });
});
