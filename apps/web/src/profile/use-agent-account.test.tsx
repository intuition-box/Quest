import type { ReactNode } from "react";

import { deriveAgentAccount } from "@intuition-box/core/delegation/agent-account";
import {
  decodeLinkCode,
  decodeSetupCode,
  encodeSetupCode,
} from "@intuition-box/core/delegation/agent-permissions";
import { loadKeptAgent } from "@intuition-box/core/delegation/agent-store";
import type { KeyStorage } from "@intuition-box/core/delegation/manager-key-store";
import { signDelegation } from "@intuition-box/core/delegation/signing";
import {
  INTUITION,
  intuitionTestnet,
} from "@intuition-box/core/intuition/network";
import { ceilingOf } from "@intuition-box/core/test/agent-ceiling";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createWalletClient, http, parseEther, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useAgentAccount } from "./use-agent-account";

const CHAIN = INTUITION.chain.id;
const NOW = 1_800_000_000n;
const DAY = 86_400n;

const wallet = privateKeyToAccount(generatePrivateKey());
const agentKey = privateKeyToAccount(generatePrivateKey());
const walletClient = createWalletClient({
  account: wallet,
  chain: intuitionTestnet,
  // a local account signs typed data without the network
  transport: http("http://127.0.0.1:1"),
});

/** What happened, in order: the test's whole point is the order. */
let events: string[];
/** The chain as the reads see it. */
let chain: { deployed: boolean; disabled: Set<string> };
let slots: Map<string, string>;
const storage: KeyStorage = {
  get: async (id) => slots.get(id) ?? null,
  set: async (id, value) => void slots.set(id, value),
  delete: async (id) => void slots.delete(id),
};

const send = vi.fn<(call: { to: string }) => Promise<object>>(async () => {
  events.push("wallet transaction");
  chain.deployed = true;
  return {};
});

vi.mock("@/delegation/use-delegation-env", () => ({
  DELEGATION_CHAIN_ID: 13579,
  DELEGATION_KEY: ["delegation", 13579],
  DELEGATION_QUERY: { retry: false },
  useDelegationEnv: () => ({
    wallet: wallet.address,
    client: {
      getBlock: async () => ({ timestamp: NOW }),
      getBalance: async () => 0n,
      getTransactionCount: async () => 0,
    },
    keys: storage,
    ready: async () => ({
      wallet: wallet.address,
      client: {
        getBlock: async () => ({ timestamp: NOW }),
        getBalance: async () => 0n,
        getTransactionCount: async () => 0,
      },
      walletClient: {
        ...walletClient,
        signTypedData: async (
          args: Parameters<typeof walletClient.signTypedData>[0],
        ) => {
          events.push(`signature: ${String(args.primaryType)}`);
          return walletClient.signTypedData(args);
        },
      },
    }),
    send,
    walletSubmitter: async () => ({ address: wallet.address, send }),
  }),
}));

// the chain reads and the user operation's run: everything else of the core is real
vi.mock("@intuition-box/core/delegation/agent-account", async (actual) => ({
  ...(await actual<
    typeof import("@intuition-box/core/delegation/agent-account")
  >()),
  readAgentAccountState: async () =>
    chain.deployed
      ? { deployed: true, isWalletOnly: true }
      : { deployed: false },
  buildDisableAgentLinksUserOp: async (
    _client: unknown,
    { links }: { links: { hash: Hex }[] },
  ) => ({ links }),
  signAgentAccountUserOp: async (_wallet: unknown, op: object) => {
    events.push("signature: PackedUserOperation");
    return op;
  },
}));
vi.mock("@intuition-box/core/delegation/agent-permissions", async (actual) => ({
  ...(await actual<
    typeof import("@intuition-box/core/delegation/agent-permissions")
  >()),
  isWalletUpgraded: async () => true,
  readPermissionState: async (_client: unknown, d: { hash: Hex }) => ({
    isDisabled: chain.disabled.has(d.hash),
    spent: 0n,
  }),
}));
vi.mock("@intuition-box/core/delegation/user-operation", async (actual) => ({
  ...(await actual<
    typeof import("@intuition-box/core/delegation/user-operation")
  >()),
  runUserOp: async ({
    op,
    sign,
  }: {
    op: { links: { hash: Hex }[] };
    sign: (op: object) => Promise<object>;
  }) => {
    await sign(op);
    events.push("links disabled");
    for (const link of op.links) chain.disabled.add(link.hash);
    return { ok: true, hash: "0x" };
  },
}));

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>
    {children}
  </QueryClientProvider>
);

/** The setup code the skill would print for this wallet: one positions ceiling of 5 TRUST for a year. */
async function setupCode(): Promise<string> {
  const account = await deriveAgentAccount(CHAIN, wallet.address);
  const delegation = await signDelegation(
    walletClient,
    ceilingOf({
      scope: "positions",
      wallet: wallet.address,
      account: account.address,
      agent: agentKey.address,
      multivault: INTUITION.multivault,
      cap: parseEther("5"),
      expiresAt: NOW + 365n * DAY,
      salt: `0x${"44".repeat(32)}`,
    }),
    CHAIN,
  );
  return encodeSetupCode({
    chainId: CHAIN,
    wallet: wallet.address,
    agent: agentKey.address,
    account: account.address,
    ceilings: [{ scope: "positions", delegation, cap: null, expiresAt: null }],
  });
}

const LIMITS = {
  positions: {
    cap: parseEther("1"),
    expiresAt: NOW + 30n * DAY,
    canWithdraw: false,
  },
};

async function loaded() {
  const hook = renderHook(() => useAgentAccount(), { wrapper });
  await waitFor(() => expect(hook.result.current.read).not.toBeNull());
  return hook;
}

beforeEach(() => {
  events = [];
  chain = { deployed: false, disabled: new Set() };
  slots = new Map();
  send.mockClear();
});

describe("useAgentAccount", () => {
  it("reads no agent before any setup, with the wallet's agent account", async () => {
    const { result } = await loaded();
    const account = await deriveAgentAccount(CHAIN, wallet.address);
    expect(result.current.read).toMatchObject({
      account: { address: account.address },
      setup: null,
      links: [],
      linkCode: null,
    });
  });

  it("keeps a setup code it accepts, and says why it refuses another", async () => {
    const { result } = await loaded();
    await expect(
      act(() => result.current.addSetup("not a code")),
    ).rejects.toThrow("This is not a setup code");
    expect(slots.size).toBe(0);

    await act(async () => result.current.addSetup(await setupCode()));
    await waitFor(() =>
      expect(result.current.read?.setup?.agent).toBe(agentKey.address),
    );
    expect(result.current.read?.ceilings).toMatchObject([
      { scope: "positions", cap: parseEther("5"), isDisabled: false },
    ]);
  });

  it("signs the first limits: the account is created, then one signature, and the link code is kept", async () => {
    const { result } = await loaded();
    await act(async () => result.current.addSetup(await setupCode()));
    await waitFor(() => expect(result.current.read?.setup).not.toBeNull());

    await act(() => result.current.setLimits(LIMITS));
    expect(events).toEqual(["wallet transaction", "signature: Delegation"]);
    await waitFor(() => expect(result.current.read?.linkCode).not.toBeNull());
    expect(result.current.read?.links).toMatchObject([
      { scope: "positions", cap: parseEther("1"), canWithdraw: false },
    ]);
    // what is kept is what the member hands the agent
    const kept = await loadKeptAgent(CHAIN, wallet.address, storage);
    expect(kept?.linkCode).toBe(result.current.read?.linkCode);
  });

  it("changes the limits: the links in force are disabled before the new ones are signed", async () => {
    const { result } = await loaded();
    await act(async () => result.current.addSetup(await setupCode()));
    await waitFor(() => expect(result.current.read?.setup).not.toBeNull());
    await act(() => result.current.setLimits(LIMITS));
    await waitFor(() => expect(result.current.read?.linkCode).not.toBeNull());
    const first = result.current.read?.links[0].delegation.hash;
    events = [];

    await act(() =>
      result.current.setLimits({
        positions: { ...LIMITS.positions, cap: parseEther("2") },
      }),
    );
    // a signature cancelled after the disabling leaves the agent with less, never with both
    expect(events).toEqual([
      "signature: PackedUserOperation",
      "links disabled",
      "signature: Delegation",
    ]);
    expect(first && chain.disabled.has(first)).toBe(true);
    await waitFor(() =>
      expect(result.current.read?.links[0].cap).toBe(parseEther("2")),
    );
  });

  it("stops the agent: its links are disabled, the setup stays", async () => {
    const { result } = await loaded();
    const code = await setupCode();
    await act(() => result.current.addSetup(code));
    await waitFor(() => expect(result.current.read?.setup).not.toBeNull());
    await act(() => result.current.setLimits(LIMITS));
    await waitFor(() => expect(result.current.read?.linkCode).not.toBeNull());

    await act(() => result.current.stop());
    await waitFor(() => expect(result.current.read?.linkCode).toBeNull());
    expect(result.current.read?.setup).not.toBeNull();
    expect(await loadKeptAgent(CHAIN, wallet.address, storage)).toEqual({
      setupCode: code,
      linkCode: null,
    });
  });

  it("removes the agent: the wallet disables each ceiling, and the browser forgets it", async () => {
    const { result } = await loaded();
    await act(async () => result.current.addSetup(await setupCode()));
    await waitFor(() => expect(result.current.read?.setup).not.toBeNull());
    send.mockClear();

    await act(() => result.current.remove());
    expect(send).toHaveBeenCalledOnce();
    await waitFor(() => expect(result.current.read?.setup).toBeNull());
    expect(await loadKeptAgent(CHAIN, wallet.address, storage)).toBeNull();
  });

  it("hands out a link code the skill's format reads back", async () => {
    const { result } = await loaded();
    const code = await setupCode();
    await act(() => result.current.addSetup(code));
    await waitFor(() => expect(result.current.read?.setup).not.toBeNull());
    await act(() => result.current.setLimits(LIMITS));
    await waitFor(() => expect(result.current.read?.linkCode).not.toBeNull());

    const account = await deriveAgentAccount(CHAIN, wallet.address);
    const decoded = await decodeSetupCode(code, {
      chainId: CHAIN,
      wallet: wallet.address,
      account: account.address,
      multivault: INTUITION.multivault,
    });
    if (!decoded.ok) throw new Error(decoded.fault);
    expect(
      decodeLinkCode(result.current.read?.linkCode ?? "", decoded.setup),
    ).toHaveLength(1);
  });
});
