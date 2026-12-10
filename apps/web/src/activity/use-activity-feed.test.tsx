import { net, resetNet } from "@intuition-box/core/test/fake-network";
import { renderHook, waitFor } from "@testing-library/react";
import type { Hex } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { wrapper } from "@/test/delegation-harness";

import { useActivityFeed } from "./use-activity-feed";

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

/** The indexer's subscriptions: the variables each one was opened with. */
const opened = vi.hoisted(
  () => [] as Array<{ where: Record<string, unknown>; limit: number }>,
);
/** What the indexer sends to each subscription, by the document's name. */
const rows = vi.hoisted(() => ({
  signals: [] as unknown[],
  triples: [] as unknown[],
}));
vi.mock("@intuition-box/core/intuition/graphql", () => ({
  gqlRequest: async () => ({ signals: [], triples: [] }),
  gqlSubscribe: (
    query: string,
    variables: { where: Record<string, unknown>; limit: number },
    sink: { next: (d: unknown) => void },
  ) => {
    opened.push(variables);
    sink.next(
      query.includes("ActivitySignals")
        ? { signals: rows.signals }
        : { triples: rows.triples },
    );
    return () => {};
  },
}));

const WALLET = "0x0478c3b20204ab3ab93241dff3a04fa178ae0f74";
const CHECKSUMMED = "0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74";
/** The enforcer's deployment block in `deployments/13579.json`. */
const DEPLOY_BLOCK = 9_659_862n;
const REDEEMED: Hex =
  "0x0bc44698cfc2a62f8192e70b2ead6960f86946e130daaa64f217d598c3de5189";

beforeEach(() => {
  resetNet(undefined);
  opened.length = 0;
});

/** The variables of the signals subscriptions: only theirs filter on `term`. */
const signalSubs = () => opened.filter((v) => "term" in v.where);

describe('useActivityFeed: the account filter of the profile’s history (spec/plan/profile.md "Decided" 7)', () => {
  it("keeps the wallet’s votes, the deposits cast for it included (ADR 0020), and its submissions, by its checksummed address", async () => {
    renderHook(() => useActivityFeed({ account: WALLET }), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(opened).toHaveLength(2));
    const [signals, triples] = opened;
    expect(signals.where).toMatchObject({
      _or: [
        { account_id: { _eq: CHECKSUMMED } },
        { deposit: { receiver_id: { _eq: CHECKSUMMED } } },
      ],
    });
    expect(triples.where).toMatchObject({ creator_id: { _eq: CHECKSUMMED } });
  });

  it("reads everyone without an account, as before, and no log", async () => {
    renderHook(() => useActivityFeed({}), { wrapper: wrapper() });
    await waitFor(() => expect(opened).toHaveLength(2));
    const [signals, triples] = opened;
    expect(signals.where).not.toHaveProperty("_or");
    expect(triples.where).not.toHaveProperty("creator_id");
    expect(net.logQueries).toEqual([]);
  });
});

describe("useActivityFeed: a delegate’s History lists the votes it cast for others (ADR 0023)", () => {
  it("clears the previous wallet’s rows while the next wallet’s transactions load", async () => {
    rows.signals = [signal("d-1")];
    const { result, rerender } = renderHook(
      ({ account }) => useActivityFeed({ account }),
      {
        wrapper: wrapper(),
        initialProps: { account: WALLET },
      },
    );
    await waitFor(() => expect(result.current.events).toHaveLength(1));
    net.logsError = new Error("429 Too Many Requests"); // the next wallet's read stays pending through its retry
    rerender({ account: OWNER });
    await waitFor(() => expect(result.current.loading).toBe(true));
    expect(result.current.events).toEqual([]);
    rows.signals = [];
  });

  it("reads the transactions the wallet redeemed from the deployment block, then subscribes once with their deposits", async () => {
    // one transaction redeeming two chains: two logs, one hash
    net.redeemedLogs = [
      { transactionHash: REDEEMED },
      { transactionHash: REDEEMED },
    ];
    const { result } = renderHook(() => useActivityFeed({ account: WALLET }), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(opened).toHaveLength(2));
    // the History's "Cast for others" chip reads them too (ADR 0024)
    expect(result.current.redeemedTxs).toEqual([REDEEMED]);
    expect(net.logQueries).toHaveLength(1);
    expect(net.logQueries[0]).toMatchObject({
      args: { redeemer: CHECKSUMMED },
      fromBlock: DEPLOY_BLOCK,
    });
    expect(signalSubs()).toHaveLength(1);
    expect(signalSubs()[0].where).toMatchObject({
      _or: [
        { account_id: { _eq: CHECKSUMMED } },
        { deposit: { receiver_id: { _eq: CHECKSUMMED } } },
        { deposit: { transaction_hash: { _in: [REDEEMED] } } },
      ],
    });
  });

  it("still shows the wallet’s own activity when the log read fails", async () => {
    net.logsError = new Error("429 Too Many Requests");
    const { result } = renderHook(() => useActivityFeed({ account: WALLET }), {
      wrapper: wrapper(),
    });
    // the failed read is retried once (DELEGATION_QUERY) before the History gives up on it
    await waitFor(() => expect(opened).toHaveLength(2), { timeout: 4000 });
    expect(net.logQueries.length).toBeGreaterThan(0);
    expect(signalSubs()[0].where).toMatchObject({
      _or: [
        { account_id: { _eq: CHECKSUMMED } },
        { deposit: { receiver_id: { _eq: CHECKSUMMED } } },
      ],
    });
    expect((signalSubs()[0].where._or as unknown[]).length).toBe(2); // the filter is an array of branches
    await waitFor(() => expect(result.current.loading).toBe(false));
  });
});

const VOTING_ACCOUNT = "0x2c2fD7d0292f0f51138621dF21C2B0ED02743197";
const OWNER = "0xCd62c554bdEF0501158Bd6513e0654cd3cc8ae88";
const TX = "0x0bc44698cfc2a62f8192e70b2ead6960f86946e130daaa64f217d598c3de5189";

/** Indexer rows shaped like tx 0x0bc4…c5189 on 13579: a deposit the owner's voting account paid for the owner. */
const signal = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  created_at: "2026-12-06T10:00:00Z",
  transaction_hash: TX,
  delta: "1000",
  deposit_id: id,
  redemption_id: null,
  account: { id: VOTING_ACCOUNT, label: "0x2c2f...3197", image: null },
  deposit: {
    sender_id: VOTING_ACCOUNT,
    receiver_id: OWNER,
    receiver: { id: OWNER, label: "alice", image: "a.png" },
  },
  term: {
    type: "Triple",
    triple: {
      term_id: "t",
      subject: { term_id: "s", label: "Entry", image: null },
      object: { term_id: "q", label: "Quest" },
    },
  },
  ...over,
});

describe("useActivityFeed: a delegated vote reads as the owner’s (ADR 0020)", () => {
  it("shows the owner wallet as the account and flags the vote delegated; an own vote is not flagged", async () => {
    rows.signals = [
      signal("d-1"),
      signal("o-1", {
        transaction_hash: "0x" + "11".repeat(32),
        account: { id: OWNER, label: "alice", image: "a.png" },
        deposit: {
          sender_id: OWNER,
          receiver_id: OWNER,
          receiver: { id: OWNER, label: "alice", image: "a.png" },
        },
      }),
    ];
    const { result } = renderHook(() => useActivityFeed({}), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(result.current.events).toHaveLength(2));
    const [delegated, own] = [...result.current.events].sort((a) =>
      a.id === "d-1" ? -1 : 1,
    );
    expect(delegated).toMatchObject({
      kind: "voted",
      account: { id: OWNER, label: "alice" },
      delegated: true,
      txHash: TX,
    });
    expect(own).toMatchObject({ account: { id: OWNER }, delegated: false });
    rows.signals = [];
  });
});
