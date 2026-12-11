import {
  deriveDelegationAccount,
  multiSigDeleGatorAbi,
  type DelegationAccount,
} from "@intuition-box/core/delegation/delegation-account";
import { buildDelegation } from "@intuition-box/core/delegation/delegations";
import { loadQuestVoteEnforcer } from "@intuition-box/core/delegation/deployments";
import { FRAMEWORK } from "@intuition-box/core/delegation/framework";
import { signDelegationWithKey } from "@intuition-box/core/delegation/manager-key";
import {
  loadManagerKey,
  saveManagerKey,
  savePendingManagerKey,
} from "@intuition-box/core/delegation/manager-key-store";
import {
  buildManagerLink,
  delegateLinkOf,
  signManagerLink,
} from "@intuition-box/core/delegation/manager-link";
import {
  keepManagerLink,
  loadKeptManagerLink,
} from "@intuition-box/core/delegation/manager-link-store";
import {
  decodeManagerPublication,
  encodeManagerPublication,
} from "@intuition-box/core/delegation/publication";
import type { SignedDelegation } from "@intuition-box/core/delegation/signing";
import { deriveVotingAccount } from "@intuition-box/core/delegation/voting-account";
import { INTUITION } from "@intuition-box/core/intuition/network";
import {
  CHAIN,
  DELEGATE,
  memoryKeyStorage,
  net,
  OWNER,
  resetNet,
  walletClientFor,
  type Sent,
} from "@intuition-box/core/test/fake-network";
import { act, renderHook, waitFor } from "@testing-library/react";
import {
  decodeFunctionData,
  getAddress,
  isAddressEqual,
  parseEther,
  type Address,
  type Hex,
} from "viem";
import { entryPoint07Abi } from "viem/account-abstraction";
import { privateKeyToAccount } from "viem/accounts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { wrapper } from "@/test/delegation-harness";

import { useManagerSecurity } from "./use-manager-security";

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
vi.mock(
  "@/intuition/ipfs-utils",
  async () => (await import("@/test/delegation-harness")).ipfsMock,
);
vi.mock("@intuition-box/core/delegation/manager-key-store", async (actual) =>
  (await import("@/test/delegation-harness")).keyStoreMock(actual),
);

const deployment = loadQuestVoteEnforcer(CHAIN, INTUITION.multivault);
if (deployment.kind !== "deployed")
  throw new Error("the 13579 manifest is the fixture");
const { config } = deployment;

// Throwaway test keys (public Hardhat keys): this browser's old key and another device's.
const OLD_KEY = {
  privateKey:
    "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba" as Hex,
  address: getAddress("0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc"),
};
const OTHER_DEVICE = privateKeyToAccount(
  "0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e",
).address;

let manager: DelegationAccount;
let link: SignedDelegation;
let published: SignedDelegation;
let fetchBodies: unknown[];

/** The chain, as the security actions move it: a transfer credits its receiver, the DA's `handleOps` swaps its keys. */
function simulateChain(tx: Sent, _by: "wallet" | "key", from: Address) {
  const value = tx.value ?? 0n;
  if (value > 0n)
    net.balances[getAddress(tx.to)] =
      (net.balances[getAddress(tx.to)] ?? 0n) + value;
  if (!isAddressEqual(tx.to, FRAMEWORK.entryPoint) || !tx.data) return;
  const decoded = decodeFunctionData({ abi: entryPoint07Abi, data: tx.data });
  const op =
    decoded.functionName === "handleOps"
      ? decoded.args[0].find((o) => isAddressEqual(o.sender, manager.address))
      : undefined;
  if (!op || from === OWNER.address) return;
  const call = (() => {
    try {
      return decodeFunctionData({
        abi: multiSigDeleGatorAbi,
        data: op.callData,
      });
    } catch {
      return null; // a batch: decoded as the recovery below
    }
  })();
  if (
    call?.functionName === "removeSigner" &&
    isAddressEqual(call.args[0], from)
  ) {
    // this browser's key submits its own removal (ADR 0083)
    net.signers[manager.address] = net.signers[manager.address].filter(
      (k) => !isAddressEqual(k, from),
    );
    return;
  }
  // the new key submits the operation that adds it and removes the picked ones
  net.signers[manager.address] = [OWNER.address, from];
}

/** A key's plain transfer fails (the RPC refuses it); the chain moves as before otherwise. */
function failKeyTransfers() {
  net.onSend = (tx, by, from) => {
    if (by === "key" && tx.data === "0x") throw new Error("nonce too low");
    simulateChain(tx, by, from);
  };
}

beforeEach(async () => {
  resetNet(OWNER.address);
  net.onSend = simulateChain;
  manager = await deriveDelegationAccount(CHAIN, OWNER.address, 1);
  const va = (await deriveVotingAccount(CHAIN, OWNER.address)).address;
  net.owners[va] = OWNER.address;
  net.owners[manager.address] = OWNER.address;
  net.signers[manager.address] = [OWNER.address, OLD_KEY.address, OTHER_DEVICE];
  link = await signManagerLink(
    walletClientFor(OWNER),
    await buildManagerLink({
      config,
      wallet: OWNER.address,
      capPerQuest: 2n ** 256n - 1n,
      manager,
    }),
    CHAIN,
  );
  await keepManagerLink(CHAIN, OWNER.address, link, memoryKeyStorage());
  await saveManagerKey(CHAIN, OWNER.address, OLD_KEY, memoryKeyStorage());

  // a delegation the old key signed, published by the wallet
  const delegateManager = await deriveDelegationAccount(
    CHAIN,
    DELEGATE.address,
    1,
  );
  const delegateLink = await signManagerLink(
    walletClientFor(DELEGATE),
    await buildManagerLink({
      config,
      wallet: DELEGATE.address,
      capPerQuest: 2n ** 256n - 1n,
      manager: delegateManager,
    }),
    CHAIN,
  );
  const shape = await delegateLinkOf(config, DELEGATE.address, delegateLink);
  if (!shape.ok) throw new Error(shape.reason);
  published = await signDelegationWithKey(
    OLD_KEY,
    buildDelegation({
      config,
      managerLink: link,
      delegateManager: delegateManager.address,
      delegateLink: shape.delegateLink,
      domainId: config.collectionId,
      capPerQuest: parseEther("1"),
    }),
    CHAIN,
  );
  net.rows.push({
    tripleId: `0x${"01".padStart(64, "0")}`,
    createdAt: new Date().toISOString(),
    creator: OWNER.address,
    account: DELEGATE.address,
    description: encodeManagerPublication({
      chainId: CHAIN,
      kind: "delegation",
      from: OWNER.address,
      to: DELEGATE.address,
      delegation: published,
    }).description,
  });

  fetchBodies = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      fetchBodies.push(JSON.parse(init.body as string));
      return new Response(
        JSON.stringify({
          tripleId: `0x${"ab".repeat(32)}`,
          atoms: ["delegation"],
          triple: true,
          transactions: [],
        }),
        { status: 200 },
      );
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const loaded = async () => {
  const hook = renderHook(() => useManagerSecurity(), { wrapper: wrapper() });
  await waitFor(() => expect(hook.result.current.data).toBeDefined());
  return hook;
};

describe("useManagerSecurity: keys, revoke everything, recovery (ADRs 0051, 0055, 0057, 0070)", () => {
  it("lists the delegation account’s browser keys, this browser’s marked, and reports a healthy linked manager", async () => {
    const { result } = await loaded();
    expect(result.current.data?.recovery.kind).toBe("healthy");
    expect(result.current.data?.revocable).toBe(true);
    expect(
      result.current.data?.keys.map((k) => [k.address, k.thisDevice]),
    ).toEqual([
      [OLD_KEY.address, true],
      [OTHER_DEVICE, false],
    ]);
  });

  it("reads each key’s gas, another device’s included", async () => {
    net.balances[OLD_KEY.address] = parseEther("1");
    net.balances[OTHER_DEVICE] = parseEther("0.4");
    const { result } = await loaded();
    expect(result.current.data?.keys.map((k) => k.gas)).toEqual([
      parseEther("1"),
      parseEther("0.4"),
    ]);
  });

  it("revokes everything: the wallet sends the voting account’s disable, and the kept link is forgotten", async () => {
    const { result } = await loaded();
    await act(() => result.current.revokeEverything());
    expect(net.senders).toEqual(["wallet"]);
    expect(isAddressEqual(net.sent[0].to, FRAMEWORK.entryPoint)).toBe(true);
    expect(
      await loadKeptManagerLink(CHAIN, OWNER.address, memoryKeyStorage()),
    ).toBeNull();
  });

  it("after a lost key, lists what it signed with its delegate and date, recent ones flagged", async () => {
    net.stored.clear();
    await keepManagerLink(CHAIN, OWNER.address, link, memoryKeyStorage());
    const { result } = await loaded();
    expect(result.current.data?.recovery.kind).toBe("no-key");
    const candidates = await result.current.resignCandidates();
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      hash: published.hash,
      kind: "delegation",
      delegate: DELEGATE.address,
      cap: parseEther("1"),
      quest: null,
      recent: true,
      // the old key still signs for the delegation account: nothing is void until it is removed (ADR 0094)
      void: false,
      signer: OLD_KEY.address,
    });
  });

  it("recovers: the wallet funds a new key, the key swaps itself in removing the picked one, and re-signs only the ticked", async () => {
    net.stored.clear();
    await keepManagerLink(CHAIN, OWNER.address, link, memoryKeyStorage());
    const { result } = await loaded();
    const candidates = await result.current.resignCandidates();
    const steps: string[] = [];
    await act(() =>
      result.current.recover(
        {
          remove: [OLD_KEY.address],
          float: parseEther("1"),
          resign: [published.hash],
        },
        candidates,
        (step, phase) => steps.push(`${step}:${phase}`),
      ),
    );
    const newKey = await loadManagerKey(
      CHAIN,
      OWNER.address,
      memoryKeyStorage(),
    );
    expect(newKey && !isAddressEqual(newKey.address, OLD_KEY.address)).toBe(
      true,
    );
    expect(net.senders).toEqual(["wallet", "key"]);
    expect(steps).toEqual([
      "float:start",
      "float:done",
      "replace:start",
      "replace:done",
      "resign:start",
      "resign:done",
    ]);
    // the publisher receives the re-signed copy: same hash, a new signature
    expect(fetchBodies).toHaveLength(1);
    const body = fetchBodies[0] as { payload: string; version: number }; // askPublisher's request body
    const resigned = decodeManagerPublication(body.payload)?.delegation;
    expect(resigned?.hash).toBe(published.hash);
    expect(resigned?.signature).not.toBe(published.signature);
  });

  it("sends a removed key’s gas back to the wallet before a new key replaces it (ADR 0085)", async () => {
    // this browser's key was removed but kept: it still holds gas
    net.signers[manager.address] = [OWNER.address, OTHER_DEVICE];
    net.balances[OLD_KEY.address] = parseEther("1");
    const { result } = await loaded();
    expect(result.current.data?.recovery.kind).toBe("key-not-signer");
    await act(() =>
      result.current.recover(
        { remove: [], float: parseEther("1"), resign: [] },
        [],
      ),
    );
    expect(net.senders).toEqual(["key", "wallet", "key"]);
    expect(net.sent[0]).toMatchObject({ to: OWNER.address, data: "0x" });
    expect(net.sent[0].value).toBe(
      parseEther("1") - 2n * 21_000n * net.maxFeePerGas,
    );
    const newKey = await loadManagerKey(
      CHAIN,
      OWNER.address,
      memoryKeyStorage(),
    );
    expect(newKey && !isAddressEqual(newKey.address, OLD_KEY.address)).toBe(
      true,
    );
  });

  it("stops a recovery before anything changes when the removed key’s gas cannot go back (ADR 0085)", async () => {
    net.signers[manager.address] = [OWNER.address, OTHER_DEVICE];
    net.balances[OLD_KEY.address] = parseEther("1");
    failKeyTransfers();
    const { result } = await loaded();
    await expect(
      result.current.recover(
        { remove: [], float: parseEther("1"), resign: [] },
        [],
      ),
    ).rejects.toThrow(
      /gas did not go back to your wallet .* nothing was changed/,
    );
    expect(net.senders).toEqual([]); // the failed transfer only: no float, no operation
    expect(net.sent).toHaveLength(1);
    expect(
      (await loadManagerKey(CHAIN, OWNER.address, memoryKeyStorage()))?.address,
    ).toBe(OLD_KEY.address);
    expect(net.signers[manager.address]).toEqual([OWNER.address, OTHER_DEVICE]);
  });

  it("re-signs nothing the user left unticked", async () => {
    net.stored.clear();
    await keepManagerLink(CHAIN, OWNER.address, link, memoryKeyStorage());
    const { result } = await loaded();
    const candidates = await result.current.resignCandidates();
    await act(() =>
      result.current.recover(
        { remove: [], float: parseEther("1"), resign: [] },
        candidates,
      ),
    );
    expect(fetchBodies).toHaveLength(0);
  });

  it("finishes a recovery stopped after the new key was added: no popup, the pending key promoted, the ticked re-signed", async () => {
    net.stored.clear();
    await keepManagerLink(CHAIN, OWNER.address, link, memoryKeyStorage());
    const pending = {
      privateKey:
        "0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356" as Hex,
      address: privateKeyToAccount(
        "0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356",
      ).address,
    };
    await savePendingManagerKey(
      CHAIN,
      OWNER.address,
      pending,
      memoryKeyStorage(),
    );
    net.signers[manager.address] = [OWNER.address, pending.address];
    const { result } = await loaded();
    expect(result.current.data?.recovery.kind).toBe("pending-key-signer");
    const candidates = await result.current.resignCandidates();
    await act(() =>
      result.current.recover(
        { remove: [], float: 0n, resign: [published.hash] },
        candidates,
      ),
    );
    expect(net.senders).toEqual([]);
    expect(
      (await loadManagerKey(CHAIN, OWNER.address, memoryKeyStorage()))?.address,
    ).toBe(pending.address);
    expect(fetchBodies).toHaveLength(1);
  });
});

describe("useManagerSecurity: declare another device’s key lost (ADR 0081)", () => {
  // this browser keeps its own key (a throwaway Hardhat key); the old key, now on a lost device, signed the published delegation
  const THIS = {
    privateKey:
      "0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356" as Hex,
    address: privateKeyToAccount(
      "0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356",
    ).address,
  };

  beforeEach(async () => {
    net.stored.clear();
    await keepManagerLink(CHAIN, OWNER.address, link, memoryKeyStorage());
    await saveManagerKey(CHAIN, OWNER.address, THIS, memoryKeyStorage());
    net.signers[manager.address] = [
      OWNER.address,
      THIS.address,
      OLD_KEY.address,
    ];
    net.balances[THIS.address] = parseEther("1");
  });

  it("removes the lost key: one wallet signature, this browser’s key submits, and its own key stays", async () => {
    const { result } = await loaded();
    expect(result.current.data?.recovery.kind).toBe("healthy");
    await act(() => result.current.declareLost([OLD_KEY.address]));
    expect(net.senders).toEqual(["key"]);
    expect(
      net.signers[manager.address].some((k) =>
        isAddressEqual(k, OLD_KEY.address),
      ),
    ).toBe(false);
    expect(
      (await loadManagerKey(CHAIN, OWNER.address, memoryKeyStorage()))?.address,
    ).toBe(THIS.address);
  });

  it("then lists only what the lost key signed, and re-signs the ticked with this browser’s key, same hash", async () => {
    const { result } = await loaded();
    expect(await result.current.resignCandidates()).toEqual([]);
    await act(() => result.current.declareLost([OLD_KEY.address]));
    await waitFor(async () =>
      expect(await result.current.resignCandidates()).toHaveLength(1),
    );
    const candidates = await result.current.resignCandidates();
    expect(candidates[0].void).toBe(true);
    expect(candidates[0]).toMatchObject({
      hash: published.hash,
      delegate: DELEGATE.address,
    });
    await act(() => result.current.resign(candidates, [published.hash]));
    expect(fetchBodies).toHaveLength(1);
  });

  it("refuses this browser’s own key before anything is signed", async () => {
    const { result } = await loaded();
    await expect(result.current.declareLost([THIS.address])).rejects.toThrow(
      /this browser/i,
    );
    expect(net.senders).toEqual([]);
  });

  it("removes this browser’s own key (ADR 0083): the key submits the removal, sends its gas back to the wallet, and is forgotten", async () => {
    const { result } = await loaded();
    let outcome:
      | Awaited<ReturnType<typeof result.current.removeOwnKey>>
      | undefined;
    await act(async () => {
      outcome = await result.current.removeOwnKey();
    });
    expect(outcome).toEqual({
      kind: "removed",
      returned: {
        amount: parseEther("1") - 2n * 21_000n * net.maxFeePerGas,
        hash: expect.any(String),
      },
    });
    expect(net.senders).toEqual(["key", "key"]);
    expect(
      net.signers[manager.address].some((k) => isAddressEqual(k, THIS.address)),
    ).toBe(false);
    expect(net.sent[1]).toMatchObject({ to: OWNER.address, data: "0x" });
    expect(
      await loadManagerKey(CHAIN, OWNER.address, memoryKeyStorage()),
    ).toBeNull();
    await waitFor(() =>
      expect(result.current.data?.recovery.kind).toBe("no-key"),
    );
  });

  it("says the gas stayed when the key’s transfer back fails, the key removed and kept", async () => {
    failKeyTransfers();
    const { result } = await loaded();
    let outcome:
      | Awaited<ReturnType<typeof result.current.removeOwnKey>>
      | undefined;
    await act(async () => {
      outcome = await result.current.removeOwnKey();
    });
    expect(outcome).toMatchObject({
      kind: "gas-kept",
      message: expect.stringMatching(
        /gas did not go back to your wallet .* kept in this browser/,
      ),
    });
    expect(
      net.signers[manager.address].some((k) => isAddressEqual(k, THIS.address)),
    ).toBe(false);
    expect(
      (await loadManagerKey(CHAIN, OWNER.address, memoryKeyStorage()))?.address,
    ).toBe(THIS.address);
  });
});
