import { describe, expect, it } from "vitest";

import {
  filterHistory,
  groupHistory,
  type HistoryEvent,
  type HistoryItem,
} from "./history-casts";

/**
 * The History's blocks and chips (ADR 0024), on events shaped like tx
 * 0x0bc4…5189 on 13579: delegate 0xE596…1AA1 cast for two owners on one
 * quest, five votes each, interleaved as the indexer returns them.
 */

const DELEGATE = "0xE596096F4176b682E300d73963e7B04B383C1AA1";
const OWNER_A = {
  id: "0xCd62c554bdEF0501158Bd6513e0654cd3cc8ae88",
  label: "0xCd62c554bdEF0501158Bd6513e0654cd3cc8ae88",
  image: null,
};
const OWNER_B = {
  id: "0xc634457aD68b037E2D5aA1C10c3930d7e4E2d551",
  label: "wieedze.eth",
  image: null,
};
const TX = "0x0bc44698cfc2a62f8192e70b2ead6960f86946e130daaa64f217d598c3de5189";
const QUEST = {
  id: "0x1c60bb00c33f779d7cd88a90b3eb853bb52770839fe3adf29e88da82b0a918f8",
  label: "Give actionable feedback",
};
const CAST_AT = new Date("2026-12-06T10:00:00Z");

const vote = (
  id: string,
  owner: HistoryEvent["account"],
  over: Partial<HistoryEvent> = {},
): HistoryEvent => ({
  id,
  txHash: TX,
  at: CAST_AT,
  delegated: true,
  account: owner,
  amount: 1_000n,
  quest: QUEST,
  ...over,
});

/** Ten delegated votes, the two owners alternating. */
const cast = Array.from({ length: 10 }, (_, i) =>
  vote(`d-${i}`, i % 2 === 0 ? OWNER_A : OWNER_B),
);
/** An own vote of OWNER_B, later than the cast. */
const own = vote("own-1", OWNER_B, {
  txHash: `0x${"11".repeat(32)}`,
  delegated: false,
  at: new Date("2026-12-06T11:00:00Z"),
});
/** A submission of OWNER_B, earlier than the cast. */
const submitted = vote("submitted:t", OWNER_B, {
  txHash: `0x${"22".repeat(32)}`,
  delegated: false,
  at: new Date("2026-12-06T09:00:00Z"),
});

const castBy = { [TX]: DELEGATE };
const kinds = (items: HistoryItem<HistoryEvent>[]) =>
  items.map((i) => (i.kind === "cast" ? `cast:${i.txHash}` : i.event.id));

describe("groupHistory: one block per delegated cast (ADR 0024)", () => {
  it("folds the delegated votes of one transaction into one block, in the place of its newest vote", () => {
    const items = groupHistory([own, ...cast, submitted], {
      castBy,
      wallet: OWNER_B.id,
      redeemedTxs: [],
    });
    expect(kinds(items)).toEqual(["own-1", `cast:${TX}`, "submitted:t"]);
  });

  it("counts the voices as distinct owners, totals the amounts and names the delegate who sent the transaction", () => {
    const [block] = groupHistory(cast, {
      castBy,
      wallet: null,
      redeemedTxs: [],
    });
    expect(block).toMatchObject({
      kind: "cast",
      txHash: TX,
      delegate: DELEGATE,
      total: 10_000n,
      at: CAST_AT,
    });
    if (block.kind !== "cast") throw new Error("expected a cast");
    expect(block.owners).toEqual([OWNER_A, OWNER_B]);
    expect(block.quests).toEqual([QUEST]);
  });

  it("lists the detail grouped by owner, in the order owners first appear", () => {
    const [block] = groupHistory(cast, {
      castBy,
      wallet: null,
      redeemedTxs: [],
    });
    if (block.kind !== "cast") throw new Error("expected a cast");
    expect(block.votes.map((v) => v.account.id)).toEqual([
      ...Array(5).fill(OWNER_A.id),
      ...Array(5).fill(OWNER_B.id),
    ]);
    expect(block.votes.map((v) => v.id)).toEqual([
      "d-0",
      "d-2",
      "d-4",
      "d-6",
      "d-8",
      "d-1",
      "d-3",
      "d-5",
      "d-7",
      "d-9",
    ]);
  });

  it("matches owners and hashes whatever their case", () => {
    const mixed = [
      vote("d-0", OWNER_A),
      vote(
        "d-1",
        { ...OWNER_A, id: OWNER_A.id.toLowerCase() },
        { txHash: TX.toUpperCase().replace("0X", "0x") },
      ),
    ];
    const items = groupHistory(mixed, {
      castBy,
      wallet: null,
      redeemedTxs: [],
    });
    expect(items).toHaveLength(1);
    if (items[0].kind !== "cast") throw new Error("expected a cast");
    expect(items[0].owners).toHaveLength(1);
  });

  it("names every quest of a cast over several", () => {
    const other = { id: "0xq2", label: "Second quest" };
    const [block] = groupHistory(
      [vote("d-0", OWNER_A), vote("d-1", OWNER_A, { quest: other })],
      { castBy, wallet: null, redeemedTxs: [] },
    );
    if (block.kind !== "cast") throw new Error("expected a cast");
    expect(block.quests).toEqual([QUEST, other]);
  });

  it("takes the wallet as the delegate of a transaction it redeemed when the sender read failed", () => {
    const [block] = groupHistory(cast, {
      castBy: {},
      wallet: DELEGATE,
      redeemedTxs: [TX],
    });
    expect(block).toMatchObject({ kind: "cast", delegate: DELEGATE });
  });

  it("leaves the delegate unknown when neither the sender nor the logs give it", () => {
    const [block] = groupHistory(cast, {
      castBy: {},
      wallet: OWNER_A.id,
      redeemedTxs: [],
    });
    expect(block).toMatchObject({ kind: "cast", delegate: null });
  });

  it("keeps every non-delegated event as its own row", () => {
    const items = groupHistory([own, submitted], {
      castBy,
      wallet: OWNER_B.id,
      redeemedTxs: [],
    });
    expect(items).toEqual([
      { kind: "event", event: own },
      { kind: "event", event: submitted },
    ]);
  });
});

describe("filterHistory: the chips of the History (ADR 0024)", () => {
  const history = (wallet: string) =>
    groupHistory([own, ...cast, submitted], {
      castBy,
      wallet,
      redeemedTxs: [],
    });

  it("All keeps every row", () => {
    expect(
      kinds(filterHistory(history(OWNER_B.id), "all", OWNER_B.id)),
    ).toEqual(["own-1", `cast:${TX}`, "submitted:t"]);
  });

  it("My votes keeps the personal rows: own votes and submissions, no cast", () => {
    expect(
      kinds(filterHistory(history(OWNER_B.id), "mine", OWNER_B.id)),
    ).toEqual(["own-1", "submitted:t"]);
  });

  it("Cast for me keeps the casts in which the wallet is an owner", () => {
    expect(
      kinds(
        filterHistory(history(OWNER_B.id), "for-me", OWNER_B.id.toLowerCase()),
      ),
    ).toEqual([`cast:${TX}`]);
    expect(
      filterHistory(history(OWNER_B.id), "for-others", OWNER_B.id),
    ).toEqual([]);
  });

  it("Cast for others keeps the casts the wallet sent as a delegate", () => {
    const items = groupHistory(cast, {
      castBy,
      wallet: DELEGATE,
      redeemedTxs: [TX],
    });
    expect(
      kinds(filterHistory(items, "for-others", DELEGATE.toLowerCase())),
    ).toEqual([`cast:${TX}`]);
    expect(filterHistory(items, "for-me", DELEGATE)).toEqual([]);
    expect(filterHistory(items, "mine", DELEGATE)).toEqual([]);
  });

  it("a cast the wallet sent for itself and others shows under both chips", () => {
    const self = [
      ...cast,
      vote("d-self", { id: DELEGATE, label: "", image: null }),
    ];
    const items = groupHistory(self, {
      castBy,
      wallet: DELEGATE,
      redeemedTxs: [TX],
    });
    expect(filterHistory(items, "for-others", DELEGATE)).toHaveLength(1);
    expect(filterHistory(items, "for-me", DELEGATE)).toHaveLength(1);
  });

  it('a delegate’s DM that votes its own and casts for others in one transaction: the own vote is a personal row, the rest a block (plan "Reading and attribution")', () => {
    // castBy holds the wallet behind the redeeming DM (delegated-votes.ts castByOf), never the browser key that sent the transaction
    const ownThroughDm = vote(
      "own-dm",
      { id: DELEGATE, label: "", image: null },
      { delegated: false },
    );
    const items = groupHistory([ownThroughDm, ...cast], {
      castBy,
      wallet: DELEGATE,
      redeemedTxs: [TX],
    });
    expect(kinds(items)).toEqual(["own-dm", `cast:${TX}`]);
    expect(kinds(filterHistory(items, "mine", DELEGATE))).toEqual(["own-dm"]);
    expect(kinds(filterHistory(items, "for-others", DELEGATE))).toEqual([
      `cast:${TX}`,
    ]);
    expect(filterHistory(items, "for-me", DELEGATE)).toEqual([]);
  });

  it("a cast with no known delegate is under no role chip but stays in All", () => {
    const items = groupHistory(cast, {
      castBy: {},
      wallet: DELEGATE,
      redeemedTxs: [],
    });
    expect(filterHistory(items, "for-others", DELEGATE)).toEqual([]);
    expect(filterHistory(items, "all", DELEGATE)).toHaveLength(1);
  });
});
