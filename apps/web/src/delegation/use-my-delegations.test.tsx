import { delegationTerms } from "@intuition-box/core/delegation/delegations";
import { loadQuestVoteEnforcer } from "@intuition-box/core/delegation/deployments";
import { FRAMEWORK } from "@intuition-box/core/delegation/framework";
import {
  decodeManagerPublication,
  type ManagerPublication,
} from "@intuition-box/core/delegation/publication";
import type { QuestVoteEnforcerConfig } from "@intuition-box/core/delegation/quest-vote-enforcer";
import { INTUITION } from "@intuition-box/core/intuition/network";
import {
  CHAIN,
  DELEGATE,
  net,
  onboard,
  OTHER,
  OWNER,
  publishDelegation,
  publishRelay,
  resetNet,
} from "@intuition-box/core/test/fake-network";
import { act, renderHook, waitFor } from "@testing-library/react";
import { getAddress, parseEther } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { wrapper } from "@/test/delegation-harness";

import { useMyDelegations } from "./use-my-delegations";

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
vi.mock(
  "@/intuition/indexer",
  async () => (await import("@/test/delegation-harness")).indexerMock,
);
vi.mock(
  "@/intuition/ipfs-utils",
  async () => (await import("@/test/delegation-harness")).ipfsMock,
);

const deployment = loadQuestVoteEnforcer(CHAIN, INTUITION.multivault);
if (deployment.kind !== "deployed")
  throw new Error("the testnet manifest ships with the app");
const config: QuestVoteEnforcerConfig = deployment.config;
const QUEST = `0x${"0a".repeat(32)}` as const;

/** The Quest publisher's answer to each request; unset, it is unreachable and the wallet publishes. */
let publisherAnswer: (() => Response) | null;
let publisherBodies: unknown[];
beforeEach(() => {
  resetNet(OWNER.address);
  publisherAnswer = null;
  publisherBodies = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      if (!publisherAnswer) throw new TypeError("fetch failed");
      publisherBodies.push(JSON.parse(init.body as string));
      return publisherAnswer();
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

/** OWNER set up as the setup leaves it (voting account approved and funded, DA and key), its key holding gas. */
const funded = async () => {
  const member = await onboard(config, OWNER);
  net.approvalLogs = [
    { blockNumber: 1n, logIndex: 0, args: { approvalType: 1 } },
  ];
  net.balances[member.votingAccount] = parseEther("5");
  net.balances[member.key.address] = parseEther("1");
  return member;
};

/** What the hook pinned, decoded from each pinned Thing's v2 description. */
const pinnedPublications = (): ManagerPublication[] =>
  net.pinned.flatMap((thing) => {
    const publication = decodeManagerPublication(
      (thing as { description: string }).description,
    ); // the pin mock records the Thing pinned
    return publication ? [publication] : [];
  });
const pinnedRelays = () =>
  pinnedPublications().filter((p) => p.kind === "relay");

const loaded = async () => {
  const hook = renderHook(() => useMyDelegations(), { wrapper: wrapper() });
  await waitFor(() =>
    expect(hook.result.current.error ?? hook.result.current.data).toBeDefined(),
  );
  if (hook.result.current.error) throw hook.result.current.error;
  return hook;
};

describe("useMyDelegations: the delegations a wallet gives (spec/plan/profile.md)", () => {
  it("lists the live ones with domain and cap, their sum as the total per quest, and the relays under each", async () => {
    const toDelegate = await publishDelegation(
      config,
      OWNER,
      DELEGATE.address,
      { cap: parseEther("6") },
    );
    await publishDelegation(config, OWNER, OTHER.address, {
      cap: parseEther("4"),
      domainId: QUEST,
    });
    const revoked = await publishDelegation(config, OWNER, OTHER.address, {
      cap: parseEther("9"),
    });
    net.disabled.add(revoked.hash.toLowerCase());
    // DELEGATE relays OWNER's voice to OTHER, narrowed to one quest with a lower cap
    const relay = await publishRelay(
      config,
      DELEGATE,
      toDelegate,
      OTHER.address,
      { domainId: QUEST, cap: parseEther("2") },
    );

    const { result } = await loaded();
    const data = result.current.data;
    if (data?.kind !== "found") throw new Error("not found");
    expect(data.totalPerQuest).toBe(parseEther("10"));
    expect(
      data.delegations.map((d) => [d.delegate, d.domainId, d.cap]),
    ).toEqual([
      [OTHER.address, QUEST, parseEther("4")],
      [DELEGATE.address, config.collectionId, parseEther("6")],
    ]);
    expect(data.delegations[1].relays).toEqual([
      {
        hash: relay.hash,
        carrier: DELEGATE.address,
        delegate: OTHER.address,
        domainId: QUEST,
        cap: parseEther("2"),
      },
    ]);
    expect(result.current.collectionId).toBe(config.collectionId);
  });

  it("reports a missing “delegates to” predicate rather than inventing one (ADR 0014)", async () => {
    net.predicateExists = false;
    const { result } = await loaded();
    expect(result.current.data).toEqual({
      kind: "predicate-missing",
      label: "delegates to",
    });
  });

  it("refuses to sign before the voting account is set up", async () => {
    const { result } = await loaded();
    await expect(
      result.current.save({
        total: parseEther("1"),
        rows: [
          {
            delegate: DELEGATE.address,
            percent: 100,
            domainId: config.collectionId,
          },
        ],
      }),
    ).rejects.toThrow(
      "Set up and fund your voting account before you sign a delegation.",
    );
    expect(net.sent).toEqual([]);
  });

  it("refuses to sign when this browser holds no key for the delegation account", async () => {
    await funded();
    net.stored.clear();
    const { result } = await loaded();
    await expect(
      result.current.save({
        total: parseEther("1"),
        rows: [
          {
            delegate: DELEGATE.address,
            percent: 100,
            domainId: config.collectionId,
          },
        ],
      }),
    ).rejects.toThrow(
      "This browser can’t sign for you yet: add it on your Browser account card.",
    );
    expect(net.sent).toEqual([]);
  });

  it("refuses shares that do not add up to 100 %", async () => {
    await funded();
    const { result } = await loaded();
    await expect(
      result.current.save({
        total: parseEther("1"),
        rows: [
          {
            delegate: DELEGATE.address,
            percent: 60,
            domainId: config.collectionId,
          },
        ],
      }),
    ).rejects.toThrow("The shares add up to 60 %");
  });

  it("signs a new delegation with the browser key, DA to the delegate’s DA, and the wallet publishes it when the publisher is unreachable", async () => {
    const owner = await funded();
    const delegate = await onboard(config, DELEGATE);
    net.reads.isTermCreated = () => false;
    const { result } = await loaded();
    await act(() =>
      result.current.save({
        total: parseEther("2"),
        rows: [
          {
            delegate: DELEGATE.address,
            percent: 100,
            domainId: config.collectionId,
          },
        ],
      }),
    );
    const [publication] = pinnedPublications();
    expect(publication).toMatchObject({
      kind: "delegation",
      from: OWNER.address,
      to: DELEGATE.address,
    });
    expect(publication.delegation).toMatchObject({
      delegator: owner.manager.address,
      delegate: delegate.manager.address,
      authority: owner.link.hash,
    });
    expect(delegationTerms(publication.delegation, config)).toMatchObject({
      capPerQuest: parseEther("2"),
      delegateLink: delegate.delegateLink,
    });
    expect(net.sent.map((s) => s.to)).toEqual([
      INTUITION.multivault,
      INTUITION.multivault,
    ]);
    expect(net.senders).toEqual(["wallet", "wallet"]);
  });

  it("hands a new delegation to the Quest publisher: no wallet transaction", async () => {
    await funded();
    publisherAnswer = () =>
      new Response(
        JSON.stringify({
          tripleId: `0x${"ab".repeat(32)}`,
          atoms: ["delegation"],
          triple: true,
          transactions: [],
        }),
        { status: 200 },
      );
    const { result } = await loaded();
    await act(() =>
      result.current.save({
        total: parseEther("2"),
        rows: [
          {
            delegate: DELEGATE.address,
            percent: 100,
            domainId: config.collectionId,
          },
        ],
      }),
    );
    expect(publisherBodies).toHaveLength(1);
    const body = publisherBodies[0] as { payload: string; version: number }; // askPublisher's request body
    expect(body.version).toBe(2);
    expect(decodeManagerPublication(body.payload)).toMatchObject({
      kind: "delegation",
      from: OWNER.address,
      to: DELEGATE.address,
    });
    expect(net.sent).toEqual([]);
  });

  it("edits a cap by revoking the old delegation in a DA operation the key sends, then signing a new one", async () => {
    await funded();
    const old = await publishDelegation(config, OWNER, DELEGATE.address, {
      cap: parseEther("1"),
    });
    const { result } = await loaded();
    await act(() =>
      result.current.save({
        total: parseEther("3"),
        rows: [
          {
            delegate: DELEGATE.address,
            percent: 100,
            domainId: config.collectionId,
            current: old.hash,
          },
        ],
      }),
    );
    expect(net.sent[0].to).toBe(FRAMEWORK.entryPoint);
    expect(net.senders[0]).toBe("key");
    expect(
      pinnedPublications().map(
        (p) => delegationTerms(p.delegation, config)?.capPerQuest,
      ),
    ).toEqual([parseEther("3")]);
  });

  it("refuses a delegation that would close a loop", async () => {
    await funded();
    await publishDelegation(config, OTHER, OWNER.address);
    const { result } = await loaded();
    await expect(
      result.current.save({
        total: parseEther("1"),
        rows: [
          {
            delegate: OTHER.address,
            percent: 100,
            domainId: config.collectionId,
          },
        ],
      }),
    ).rejects.toThrow(
      `This delegation would close a loop: ${OWNER.address} → ${OTHER.address} → ${OWNER.address}.`,
    );
  });

  it("revokes one delegation by a DA operation the browser key signs and sends: no wallet popup", async () => {
    await funded();
    await publishDelegation(config, OWNER, DELEGATE.address);
    const { result } = await loaded();
    const data = result.current.data;
    if (data?.kind !== "found") throw new Error("not found");
    await act(() => result.current.revoke(data.delegations[0]));
    expect(net.sent.map((s) => s.to)).toEqual([FRAMEWORK.entryPoint]);
    expect(net.senders).toEqual(["key"]);
  });

  it("refuses to revoke when the browser key cannot pay the gas, naming what it holds and what it needs", async () => {
    const owner = await funded();
    net.balances[owner.key.address] = 0n;
    await publishDelegation(config, OWNER, DELEGATE.address);
    const { result } = await loaded();
    const data = result.current.data;
    if (data?.kind !== "found") throw new Error("not found");
    await expect(result.current.revoke(data.delegations[0])).rejects.toThrow(
      /^Browser key low on gas: it holds 0, revoking needs/,
    );
    expect(net.sent).toEqual([]);
  });

  it("a save stopped midway re-reads the chain, says what is left, and a retry runs only that (PR #21 review, finding 5)", async () => {
    await funded();
    net.reads.isTermCreated = () => false;
    // the indexer sees each claim the wallet creates; the third transaction fails
    net.onSend = () => {
      if (net.sent.length === 3) throw new Error("network down");
      if (net.sent.length % 2 === 0) {
        const pinned = net.pinned.at(-1) as { description: string }; // the pin mock records the Thing the hook pinned
        const publication = decodeManagerPublication(pinned.description);
        if (!publication) throw new Error("pinned a delegation");
        net.rows.push({
          tripleId: `0x${net.sent.length.toString(16).padStart(64, "0")}`,
          createdAt: new Date().toISOString(),
          creator: OWNER.address,
          account: getAddress(publication.to),
          description: pinned.description,
        });
      }
    };
    const { result } = await loaded();
    const rows = [
      {
        delegate: DELEGATE.address,
        percent: 50,
        domainId: config.collectionId,
      },
      { delegate: OTHER.address, percent: 50, domainId: config.collectionId },
    ];
    const first = await act(() =>
      result.current.save({ total: parseEther("2"), rows }),
    );
    expect(first).toMatchObject({
      kind: "interrupted",
      message: "network down",
      done: 1,
      left: { sign: 1, revoke: 0, signRelays: 0, revokeRelays: 0 },
    });
    if (first.kind !== "interrupted") throw new Error("interrupted");
    expect(first.rows.map((r) => r.current !== undefined)).toEqual([
      true,
      false,
    ]);

    net.onSend = undefined;
    await waitFor(() =>
      expect(
        result.current.data?.kind === "found" &&
          result.current.data.delegations,
      ).toHaveLength(1),
    );
    const sentBefore = net.sent.length;
    const second = await act(() =>
      result.current.save({ total: parseEther("2"), rows: first.rows }),
    );
    expect(second).toEqual({ kind: "saved" });
    // one more delegation pinned and published, nothing revoked
    expect(net.pinned).toHaveLength(3);
    expect(net.sent.slice(sentBefore).map((s) => s.to)).toEqual([
      INTUITION.multivault,
      INTUITION.multivault,
    ]);
  });
});

describe("useMyDelegations: passing on the voices the wallet carries (ADR 0017)", () => {
  it("reads the live relays the wallet signed and the voices it carries", async () => {
    const carried = await publishDelegation(config, OTHER, OWNER.address, {
      cap: parseEther("4"),
    });
    const relay = await publishRelay(config, OWNER, carried, DELEGATE.address, {
      cap: parseEther("1"),
    });
    const { result } = await loaded();
    const data = result.current.data;
    if (data?.kind !== "found") throw new Error("not found");
    expect(
      data.relays.map((r) => [r.hash, r.parent, r.delegate, r.cap]),
    ).toEqual([[relay.hash, carried.hash, DELEGATE.address, parseEther("1")]]);
    expect(data.voices.map((v) => [v.hash, v.owner])).toEqual([
      [carried.hash, OTHER.address],
    ]);
  });

  it("saving signs one relay per delegate and carried voice, with the browser key, at carried cap × share, each published", async () => {
    const owner = await funded();
    const carried = await publishDelegation(config, OTHER, OWNER.address, {
      cap: parseEther("10"),
      domainId: QUEST,
    });
    const THIRD = getAddress("0x3333333333333333333333333333333333333333");
    const { result } = await loaded();
    await act(() =>
      result.current.save({
        total: parseEther("2"),
        rows: [
          {
            delegate: DELEGATE.address,
            percent: 70,
            domainId: config.collectionId,
          },
          { delegate: THIRD, percent: 30, domainId: config.collectionId },
        ],
      }),
    );
    expect(net.pinned).toHaveLength(4);
    expect(
      pinnedRelays().map(({ from, to, delegation: r }) => [
        from,
        to,
        r.delegator,
        r.authority,
        delegationTerms(r, config)?.domainId,
        delegationTerms(r, config)?.capPerQuest,
      ]),
    ).toEqual([
      [
        OWNER.address,
        DELEGATE.address,
        owner.manager.address,
        carried.hash,
        QUEST,
        parseEther("7"),
      ],
      [
        OWNER.address,
        THIRD,
        owner.manager.address,
        carried.hash,
        QUEST,
        parseEther("3"),
      ],
    ]);
  });

  it("a changed split revokes the changed relay by a DA operation the key sends, then signs the new one", async () => {
    await funded();
    const carried = await publishDelegation(config, OTHER, OWNER.address, {
      cap: parseEther("10"),
    });
    const given = await publishDelegation(config, OWNER, DELEGATE.address, {
      cap: parseEther("1"),
    });
    await publishRelay(config, OWNER, carried, DELEGATE.address, {
      cap: parseEther("10"),
    });
    const THIRD = getAddress("0x3333333333333333333333333333333333333333");
    const { result } = await loaded();
    await act(() =>
      result.current.save({
        total: parseEther("1"),
        rows: [
          {
            delegate: DELEGATE.address,
            percent: 50,
            domainId: config.collectionId,
            current: given.hash,
          },
          { delegate: THIRD, percent: 50, domainId: config.collectionId },
        ],
      }),
    );
    // the delegation's revocation, then the relay's: both DA operations the key sends
    expect(net.sent.slice(0, 2).map((s) => s.to)).toEqual([
      FRAMEWORK.entryPoint,
      FRAMEWORK.entryPoint,
    ]);
    expect(net.senders.slice(0, 2)).toEqual(["key", "key"]);
    expect(
      pinnedRelays().map((p) => [
        p.to,
        delegationTerms(p.delegation, config)?.capPerQuest,
      ]),
    ).toEqual([
      [DELEGATE.address, parseEther("5")],
      [THIRD, parseEther("5")],
    ]);
  });

  it("skips a voice whose chain holds a delegate and saves the rest (ADR 0018)", async () => {
    await funded();
    await publishDelegation(config, OWNER, DELEGATE.address, {
      cap: parseEther("1"),
    });
    const carried = await publishDelegation(config, OTHER, DELEGATE.address);
    const relayed = await publishRelay(
      config,
      DELEGATE,
      carried,
      OWNER.address,
    );
    const { result } = await loaded();
    expect(result.current.passOnPlan(relayed.hash)).toMatchObject({
      kind: "ok",
      sign: [],
      skipped: [
        { hash: relayed.hash, reason: "loop", delegate: DELEGATE.address },
      ],
    });
    await expect(result.current.passOn(relayed.hash)).rejects.toThrow(
      "Not passed on: it would loop back to",
    );
  });

  it("a carried voice whose cap rounds to zero at the shares is skipped, and the save goes through (ADR 0018)", async () => {
    await funded();
    const given = await publishDelegation(config, OWNER, DELEGATE.address, {
      cap: parseEther("1"),
    });
    const THIRD = getAddress("0x3333333333333333333333333333333333333333");
    const trap = await publishDelegation(config, OTHER, OWNER.address, {
      cap: 1n,
    });
    const { result } = await loaded();
    await act(() =>
      result.current.save({
        total: parseEther("2"),
        rows: [
          {
            delegate: DELEGATE.address,
            percent: 50,
            domainId: config.collectionId,
            current: given.hash,
          },
          { delegate: THIRD, percent: 50, domainId: config.collectionId },
        ],
      }),
    );
    expect(net.pinned).toHaveLength(1); // THIRD's delegation only; the trap voice got no relay
    expect(
      pinnedRelays().filter((p) => p.delegation.authority === trap.hash),
    ).toEqual([]);
  });

  it("a voice received later is passed on at the current shares, one key signature per delegate", async () => {
    await funded();
    await publishDelegation(config, OWNER, DELEGATE.address, {
      cap: parseEther("3"),
    });
    const carried = await publishDelegation(config, OTHER, OWNER.address, {
      cap: parseEther("2"),
    });
    const { result } = await loaded();
    const plan = result.current.passOnPlan(carried.hash);
    expect(plan).toMatchObject({
      kind: "ok",
      revoke: [],
      sign: [{ delegate: DELEGATE.address, cap: parseEther("2") }],
    });
    await act(() => result.current.passOn(carried.hash));
    expect(pinnedRelays().map((p) => [p.to, p.delegation.authority])).toEqual([
      [DELEGATE.address, carried.hash],
    ]);
  });

  it("has nothing to pass on without a delegate, or once every delegate has its relay", async () => {
    const carried = await publishDelegation(config, OTHER, OWNER.address, {
      cap: parseEther("2"),
    });
    const first = await loaded();
    expect(first.result.current.passOnPlan(carried.hash)).toBeNull();
    first.unmount();

    await publishDelegation(config, OWNER, DELEGATE.address, {
      cap: parseEther("3"),
    });
    await publishRelay(config, OWNER, carried, DELEGATE.address);
    const { result } = await loaded();
    expect(result.current.passOnPlan(carried.hash)).toEqual({
      kind: "ok",
      revoke: [],
      sign: [],
      skipped: [],
    });
  });
});
