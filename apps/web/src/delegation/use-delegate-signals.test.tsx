import { loadQuestVoteEnforcer } from "@intuition-box/core/delegation/deployments";
import { INTUITION } from "@intuition-box/core/intuition/network";
import {
  DELEGATE,
  net,
  OTHER,
  OWNER,
  resetNet,
} from "@intuition-box/core/test/fake-network";
import { renderHook, waitFor } from "@testing-library/react";
import { getAddress, type Address, type Hex } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { newQueryClient, wrapperFor } from "@/test/delegation-harness";

import { useDelegateSignals } from "./use-delegate-signals";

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

const id = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hex;
const ONE = 10n ** 18n;
const ADMIN = getAddress("0x00000000000000000000000000000000000000ad");
const T0 = 1_000_000;
// the search starts at the enforcer's deployment block: the test chain is that block plus n
const deployment = loadQuestVoteEnforcer(13579, INTUITION.multivault);
const BASE = deployment.kind === "deployed" ? deployment.deployBlock : 0n;

// block n is mined at T0 + 10 n; a quest's end second falls inside block `block`'s 10 s: its snapshot (ADR 0076)
const endsAt = (block: number) =>
  new Date((T0 + block * 10 + 5) * 1000 + 999).toISOString();
const at = (block: number) => BASE + BigInt(block);
const quest = (n: number, block: number) => ({
  id: id(n),
  title: `Quest ${n}`,
  status: "past",
  endDate: endsAt(block),
});
const entry = (quest: number, name: string, n: number) => ({
  term_id: id(quest * 1000 + n * 2),
  counter_term_id: id(quest * 1000 + n * 2 + 1),
  subject: { term_id: id(quest * 1000 + 500 + n), label: `Entry ${name}` },
});
const holds = (account: Address, term: Hex, n: bigint) => {
  net.holdings[`${account}:${term}`.toLowerCase()] = n * ONE;
};

beforeEach(() => {
  resetNet(OWNER.address);
  net.blockTime = (n) => BigInt(T0) + (n - BASE) * 10n;
  net.latest = BASE + 1000n;
  // OTHER is the one member; the admin backs its claim
  net.claims = [{ term_id: id(900), subject: { data: OTHER.address } }];
  holds(ADMIN, id(900), 1n);
  net.questEntries = {
    [id(1)]: [entry(1, "A", 0), entry(1, "B", 1)],
    [id(2)]: [entry(2, "C", 0)],
  };
  // quest 1: the member backs A; the delegate splits 3 FOR A and 1 AGAINST B
  holds(OTHER.address, entry(1, "A", 0).term_id, 5n);
  holds(DELEGATE.address, entry(1, "A", 0).term_id, 3n);
  holds(DELEGATE.address, entry(1, "B", 1).counter_term_id, 1n);
});

const render = (
  props: Partial<Parameters<typeof useDelegateSignals>[0]> = {},
  client = newQueryClient(),
) =>
  renderHook(
    (p: Parameters<typeof useDelegateSignals>[0]) => useDelegateSignals(p),
    {
      wrapper: wrapperFor(client),
      initialProps: {
        quests: [quest(1, 300), quest(2, 400)],
        delegates: [DELEGATE.address],
        curveId: "1",
        admins: [ADMIN],
        ...props,
      },
    },
  );

describe('useDelegateSignals: the signal in "My delegates" (ADR 0021)', () => {
  it("reads each ended quest at its own snapshot block and splits the delegate FOR and AGAINST", async () => {
    const { result } = render();
    await waitFor(() =>
      expect(result.current.signals[DELEGATE.address]).toBeDefined(),
    );
    const signal = result.current.signals[DELEGATE.address];
    // newest first: quest 2 ends after quest 1
    expect(signal.votes[1].positions).toEqual([
      {
        entryId: id(1500),
        label: "Entry A",
        side: "for",
        percent: 75,
        top3: true,
      },
      {
        entryId: id(1501),
        label: "Entry B",
        side: "against",
        percent: 25,
        top3: false,
      },
    ]);
    // the delegate holds nothing on quest 2: kept, "Did not vote"
    expect(signal.votes[0]).toMatchObject({ questId: id(2), positions: [] });
    expect(signal.voted).toBe(1);
    // positions are read at the blocks, never at the latest
    const blocks = new Set(net.multicalls.map((m) => m.blockNumber));
    expect(blocks).toEqual(new Set([at(300), at(400)]));
    // the entries are those that existed at each snapshot
    expect(net.entryQueries.map((q) => q.before)).toEqual(
      expect.arrayContaining([
        new Date((T0 + 3000) * 1000).toISOString(),
        new Date((T0 + 4000) * 1000).toISOString(),
      ]),
    );
  });

  it("ranks with the members at the snapshot: a member the admin no longer backs now still counts then, and one not backed then does not", async () => {
    // the admin backs the claim at the block: the member counts. Without backing, nobody ranks and no entry is top 3
    delete net.holdings[`${ADMIN}:${id(900)}`.toLowerCase()];
    const { result } = render();
    await waitFor(() =>
      expect(result.current.signals[DELEGATE.address]).toBeDefined(),
    );
    const { positions } = result.current.signals[DELEGATE.address].votes[1];
    expect(positions).toHaveLength(2);
    expect(positions.every((p) => !p.top3)).toBe(true);
  });

  it("shows at most the 5 newest ended quests and ignores the ones still running", async () => {
    const many = [1, 2, 3, 4, 5, 6].map((n) => quest(n, 100 + n * 10));
    const running = {
      id: id(7),
      title: "Open",
      status: "ongoing",
      endDate: endsAt(900),
    };
    const { result } = render({ quests: [...many, running] });
    await waitFor(() =>
      expect(result.current.signals[DELEGATE.address]).toBeDefined(),
    );
    expect(
      result.current.signals[DELEGATE.address].votes.map((v) => v.questId),
    ).toEqual([6, 5, 4, 3, 2].map(id));
    expect(net.entryQueries.map((q) => q.questId)).not.toContain(id(7));
  });

  it("keeps an ended quest snapshot for the session: a new delegate reads only its own shares", async () => {
    const client = newQueryClient();
    const { result, rerender } = render({}, client);
    await waitFor(() =>
      expect(result.current.signals[DELEGATE.address]).toBeDefined(),
    );
    const entriesRead = net.entryQueries.length;
    holds(OTHER.address, id(1000), 0n);
    net.multicalls.length = 0;
    rerender({
      quests: [quest(1, 300), quest(2, 400)],
      delegates: [DELEGATE.address, OTHER.address],
      curveId: "1",
      admins: [ADMIN],
    });
    await waitFor(() =>
      expect(result.current.signals[OTHER.address]).toBeDefined(),
    );
    expect(net.entryQueries).toHaveLength(entriesRead);
    // one batch per quest: the delegates' shares and the prices, nothing about the members
    expect(net.multicalls).toHaveLength(4);
    // the first delegate's split is unchanged
    expect(result.current.signals[DELEGATE.address].voted).toBe(1);
  });

  it("asks nothing while there is no delegate or no ended quest", async () => {
    const { result } = render({ delegates: [] });
    expect(net.entryQueries).toHaveLength(0);
    expect(result.current.signals).toEqual({});
    const none = render({
      quests: [
        { id: id(7), title: "Open", status: "ongoing", endDate: endsAt(900) },
      ],
    });
    expect(net.entryQueries).toHaveLength(0);
    expect(none.result.current.signals).toEqual({});
  });

  it("reports a failed read and shows no signal", async () => {
    net.questEntries = { [id(1)]: [{}], [id(2)]: [{}] };
    const { result } = render();
    await waitFor(() => expect(result.current.error).toBeTruthy(), {
      timeout: 4000,
    });
    expect(result.current.signals).toEqual({});
  });
});
