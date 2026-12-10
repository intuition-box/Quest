// @vitest-environment node
import { getAddress, parseEther, type Address, type Hex } from "viem";
import { describe, expect, it } from "vitest";

import { capOf, type CurrentDelegation } from "./delegate-split";
import {
  currentShares,
  planRelayChanges,
  planSave,
  relayCost,
  skippedLine,
  sharesByDelegate,
  type LiveRelay,
  type RelayableVoice,
} from "./relay-plan";

const COLLECTION: Hex = `0x${"c0".repeat(32)}`;
const QUEST: Hex = `0x${"0a".repeat(32)}`;
const ALICE = getAddress("0xa11ce00000000000000000000000000000000001");
const BOB = getAddress("0xb0b0000000000000000000000000000000000002");
const ZET: Address = "0x1111111111111111111111111111111111111111";
const SAULO: Address = "0x2222222222222222222222222222222222222222";
const MAX: Address = "0x3333333333333333333333333333333333333333";

const hash = (c: string) => `0x${c.repeat(64)}` as Hex; // test fixture: 64 hex digits

/** ALICE → BOB, collection, cap 10: the voice BOB (the wallet planning) carries. */
const voice = (over: Partial<RelayableVoice> = {}): RelayableVoice => ({
  hash: hash("a"),
  owner: ALICE,
  chain: [ALICE, BOB],
  domainId: COLLECTION,
  cap: parseEther("10"),
  ...over,
});

const relay = (
  h: string,
  parent: Hex,
  delegate: Address,
  cap: bigint,
  domainId: Hex = COLLECTION,
): LiveRelay => ({
  hash: hash(h),
  parent,
  delegate,
  domainId,
  cap,
});

describe("sharesByDelegate: one relay per delegate (ADR 0017)", () => {
  it("adds up the rows of a delegate listed on two domains", () => {
    expect(
      sharesByDelegate([
        { delegate: ZET, percent: 50 },
        { delegate: SAULO, percent: 30 },
        {
          delegate:
            ZET.toLowerCase() as Address /* the same wallet, other case */,
          percent: 20,
        },
      ]),
    ).toEqual([
      { delegate: ZET, percent: 70 },
      { delegate: SAULO, percent: 30 },
    ]);
  });

  it("reads the current shares from the live caps", () => {
    expect(
      currentShares([
        { delegate: ZET, cap: parseEther("7") },
        { delegate: SAULO, cap: parseEther("3") },
      ]),
    ).toEqual([
      { delegate: ZET, percent: 70 },
      { delegate: SAULO, percent: 30 },
    ]);
    expect(currentShares([])).toEqual([]);
  });
});

describe("planRelayChanges: passing on every carried voice at the same split (ADR 0017)", () => {
  const shares = [
    { delegate: ZET, percent: 70 },
    { delegate: SAULO, percent: 30 },
  ];

  it("signs one relay per delegate and voice: the carried hash as authority, its domain, carried cap × share", () => {
    const quest = voice({
      hash: hash("b"),
      domainId: QUEST,
      cap: parseEther("2"),
    });
    expect(
      planRelayChanges({ voices: [voice(), quest], shares, live: [] }),
    ).toEqual({
      kind: "ok",
      revoke: [],
      skipped: [],
      sign: [
        {
          parent: hash("a"),
          delegate: ZET,
          domainId: COLLECTION,
          cap: parseEther("7"),
        },
        {
          parent: hash("a"),
          delegate: SAULO,
          domainId: COLLECTION,
          cap: parseEther("3"),
        },
        {
          parent: hash("b"),
          delegate: ZET,
          domainId: QUEST,
          cap: parseEther("1.4"),
        },
        {
          parent: hash("b"),
          delegate: SAULO,
          domainId: QUEST,
          cap: parseEther("0.6"),
        },
      ],
    });
  });

  // a relay is signed at exactly capOf(voice cap, share): the fixture's caps are those, not a 3-wei
  // voice whose thirds this code could never have signed (capOf(3 wei, 33.33 %) is 0)
  const thirds = [
    { delegate: ZET, percent: 33.33 },
    { delegate: SAULO, percent: 33.33 },
    { delegate: MAX, percent: 33.34 },
  ];

  it("leaves a relay alone when its delegate, domain and share are unchanged, rounding included", () => {
    const v = voice({ cap: parseEther("1") + 7n });
    const live = thirds.map((t, i) =>
      relay(String(i + 1), v.hash, t.delegate, capOf(v.cap, t.percent)),
    );
    expect(planRelayChanges({ voices: [v], shares: thirds, live })).toEqual({
      kind: "ok",
      revoke: [],
      sign: [],
      skipped: [],
    });
  });

  it("re-signs a relay whose share moved by a basis point or two (PR #21 review, finding 9)", () => {
    const v = voice();
    const live = thirds.map((t, i) =>
      relay(String(i + 1), v.hash, t.delegate, capOf(v.cap, t.percent)),
    );
    const edited = [
      { delegate: ZET, percent: 33.35 },
      { delegate: SAULO, percent: 33.31 },
      { delegate: MAX, percent: 33.34 },
    ];
    const plan = planRelayChanges({ voices: [v], shares: edited, live });
    expect(plan.revoke).toEqual([live[0], live[1]]);
    expect(plan.sign).toEqual([
      {
        parent: v.hash,
        delegate: ZET,
        domainId: COLLECTION,
        cap: capOf(v.cap, 33.35),
      },
      {
        parent: v.hash,
        delegate: SAULO,
        domainId: COLLECTION,
        cap: capOf(v.cap, 33.31),
      },
    ]);
  });

  it("revokes and re-signs the relays whose share changed, keeps the others", () => {
    const v = voice();
    const zet = relay("1", v.hash, ZET, parseEther("5"));
    const saulo = relay("2", v.hash, SAULO, parseEther("5"));
    const plan = planRelayChanges({
      voices: [v],
      shares: [
        { delegate: ZET, percent: 50 },
        { delegate: MAX, percent: 50 },
      ],
      live: [zet, saulo],
    });
    expect(plan).toEqual({
      kind: "ok",
      revoke: [saulo],
      skipped: [],
      sign: [
        {
          parent: v.hash,
          delegate: MAX,
          domainId: COLLECTION,
          cap: parseEther("5"),
        },
      ],
    });
  });

  it("revokes every relay when the wallet has no delegate left", () => {
    const v = voice();
    const zet = relay("1", v.hash, ZET, parseEther("10"));
    expect(planRelayChanges({ voices: [v], shares: [], live: [zet] })).toEqual({
      kind: "ok",
      revoke: [zet],
      sign: [],
      skipped: [],
    });
  });

  it("revokes a relay whose domain is not its voice’s, and a second relay to the same delegate", () => {
    const v = voice();
    const narrowed = relay("1", v.hash, ZET, parseEther("10"), QUEST);
    const first = relay("2", v.hash, SAULO, parseEther("10"));
    const twice = relay("3", v.hash, SAULO, parseEther("10"));
    const plan = planRelayChanges({
      voices: [v],
      shares: [
        { delegate: ZET, percent: 50 },
        { delegate: SAULO, percent: 50 },
      ],
      live: [narrowed, first, twice],
    });
    expect(plan).toEqual({
      kind: "ok",
      revoke: [narrowed, first, twice],
      skipped: [],
      sign: [
        {
          parent: v.hash,
          delegate: ZET,
          domainId: COLLECTION,
          cap: parseEther("5"),
        },
        {
          parent: v.hash,
          delegate: SAULO,
          domainId: COLLECTION,
          cap: parseEther("5"),
        },
      ],
    });
  });

  it("leaves alone the relays of a voice it does not plan for", () => {
    const other = relay("1", hash("f"), ZET, parseEther("1"));
    expect(
      planRelayChanges({
        voices: [voice()],
        shares: [{ delegate: ZET, percent: 100 }],
        live: [other],
      }),
    ).toEqual({
      kind: "ok",
      revoke: [],
      skipped: [],
      sign: [
        {
          parent: hash("a"),
          delegate: ZET,
          domainId: COLLECTION,
          cap: parseEther("10"),
        },
      ],
    });
  });

  it("skips a voice whose owner is a delegate: it would loop back", () => {
    expect(
      planRelayChanges({
        voices: [voice()],
        shares: [{ delegate: ALICE, percent: 100 }],
        live: [],
      }),
    ).toEqual({
      kind: "ok",
      revoke: [],
      sign: [],
      skipped: [{ hash: hash("a"), reason: "loop", delegate: ALICE }],
    });
  });

  it("skips a voice whose chain holds a delegate, and passes on the others", () => {
    const relayed = voice({ chain: [ALICE, ZET, BOB] });
    const other = voice({ hash: hash("b") });
    expect(
      planRelayChanges({
        voices: [relayed, other],
        shares: [{ delegate: ZET, percent: 100 }],
        live: [],
      }),
    ).toEqual({
      kind: "ok",
      revoke: [],
      sign: [
        {
          parent: hash("b"),
          delegate: ZET,
          domainId: COLLECTION,
          cap: parseEther("10"),
        },
      ],
      skipped: [{ hash: hash("a"), reason: "loop", delegate: ZET }],
    });
  });

  it("skips a voice whose cap rounds to zero at a share, whole: none of its relays is signed", () => {
    const trap = voice({ cap: 10n });
    const plan = planRelayChanges({
      voices: [trap, voice({ hash: hash("b") })],
      shares: [
        { delegate: ZET, percent: 99.99 },
        { delegate: SAULO, percent: 0.01 },
      ],
      live: [],
    });
    expect(plan).toMatchObject({
      kind: "ok",
      revoke: [],
      skipped: [{ hash: hash("a"), reason: "zero-cap", delegate: SAULO }],
    });
    expect(plan.sign.map((r) => r.parent)).toEqual([hash("b"), hash("b")]);
  });

  it("leaves the live relays of a skipped voice alone", () => {
    const trap = voice({ cap: 10n });
    const live = relay("1", trap.hash, ZET, 9n);
    const plan = planRelayChanges({
      voices: [trap],
      shares: [
        { delegate: ZET, percent: 99.99 },
        { delegate: SAULO, percent: 0.01 },
      ],
      live: [live],
    });
    expect(plan).toMatchObject({ revoke: [], sign: [] });
  });
});

describe("skippedLine: the reason shown on the voice’s row (ADR 0018)", () => {
  it("names the delegate it would loop back to, or the zero cap", () => {
    expect(
      skippedLine(
        { hash: hash("a"), reason: "loop", delegate: ZET },
        () => "zet",
      ),
    ).toBe("Not passed on: it would loop back to zet");
    expect(
      skippedLine({ hash: hash("a"), reason: "zero-cap", delegate: ZET }),
    ).toBe("Not passed on: its cap rounds to zero at your shares");
  });
});

describe('planSave: what saving "My delegates" asks for (ADR 0017)', () => {
  const current = (
    h: string,
    delegate: Address,
    cap: bigint,
  ): CurrentDelegation => ({
    hash: hash(h),
    delegate,
    domainId: COLLECTION,
    cap,
  });

  it("signs the delegations and one relay per delegate and carried voice: 2 + 6 signatures for 3 voices and 2 delegates", () => {
    const voices = [
      voice(),
      voice({ hash: hash("b") }),
      voice({ hash: hash("c") }),
    ];
    const plan = planSave({
      total: parseEther("10"),
      rows: [
        { delegate: ZET, percent: 70, domainId: COLLECTION },
        { delegate: SAULO, percent: 30, domainId: COLLECTION },
      ],
      current: [],
      voices,
      relays: [],
    });
    if (plan.kind !== "ok") throw new Error(plan.reason);
    expect(plan.sign).toHaveLength(2);
    expect(plan.signRelays).toHaveLength(6);
    expect(plan.signatures).toBe(8);
    // each new delegation or relay: up to two transactions to publish it
    expect(plan.transactions).toBe(16);
  });

  it("counts the revocation user operation as one signature and one transaction, each revoked relay as a transaction", () => {
    const v = voice();
    const zet = current("1", ZET, parseEther("5"));
    const saulo = current("2", SAULO, parseEther("5"));
    const plan = planSave({
      total: parseEther("10"),
      rows: [
        {
          delegate: ZET,
          percent: 100,
          domainId: COLLECTION,
          current: zet.hash,
        },
      ],
      current: [zet, saulo],
      voices: [v],
      relays: [
        relay("3", v.hash, ZET, parseEther("5")),
        relay("4", v.hash, SAULO, parseEther("5")),
      ],
    });
    if (plan.kind !== "ok") throw new Error(plan.reason);
    expect(plan.revoke).toEqual([zet, saulo]);
    expect(plan.sign).toEqual([
      { delegate: ZET, domainId: COLLECTION, cap: parseEther("10") },
    ]);
    expect(plan.revokeRelays.map((r) => r.delegate)).toEqual([ZET, SAULO]);
    expect(plan.signRelays).toEqual([
      {
        parent: v.hash,
        delegate: ZET,
        domainId: COLLECTION,
        cap: parseEther("10"),
      },
    ]);
    expect(plan.signatures).toBe(1 + 1 + 1);
    expect(plan.transactions).toBe(1 + 2 + 2 * 2);
  });

  it("keeps the relays when only the total changes", () => {
    const v = voice();
    const zet = current("1", ZET, parseEther("5"));
    const plan = planSave({
      total: parseEther("8"),
      rows: [
        {
          delegate: ZET,
          percent: 100,
          domainId: COLLECTION,
          current: zet.hash,
        },
      ],
      current: [zet],
      voices: [v],
      relays: [relay("3", v.hash, ZET, parseEther("10"))],
    });
    expect(plan).toMatchObject({
      kind: "ok",
      revokeRelays: [],
      signRelays: [],
      signatures: 2,
    });
  });

  it("refuses the delegations’ split, but only skips a voice that would loop (ADR 0018)", () => {
    expect(
      planSave({
        total: parseEther("1"),
        rows: [{ delegate: ZET, percent: 60, domainId: COLLECTION }],
        current: [],
        voices: [],
        relays: [],
      }),
    ).toEqual({
      kind: "invalid",
      reason: "The shares add up to 60 %: make them 100 %.",
    });
    expect(
      planSave({
        total: parseEther("1"),
        rows: [{ delegate: ALICE, percent: 100, domainId: COLLECTION }],
        current: [],
        voices: [voice()],
        relays: [],
      }),
    ).toMatchObject({
      kind: "ok",
      signRelays: [],
      skipped: [{ hash: hash("a"), reason: "loop", delegate: ALICE }],
    });
  });
});

describe('relayCost: what "Pass on to my delegates" asks the wallet for (ADR 0018, spec/plan/delegation-manager.md)', () => {
  const v = voice();
  const changes = {
    revoke: [relay("1", v.hash, ZET, 1n)],
    sign: [{ parent: v.hash, delegate: SAULO, domainId: COLLECTION, cap: 1n }],
  };

  it("asks no wallet signature and no transaction to revoke, the browser key does both; up to two transactions publish each new relay", () => {
    expect(relayCost(changes, { publisher: false })).toEqual({
      transactions: 2,
    });
  });

  it("asks nothing when the Quest publisher shares the new relays", () => {
    expect(relayCost(changes, { publisher: true })).toEqual({
      transactions: 0,
    });
  });
});
