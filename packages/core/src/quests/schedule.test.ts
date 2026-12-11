import {
  getAddress,
  stringToHex,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { describe, expect, it, vi } from "vitest";
import { ZodError } from "zod";

import {
  findHeldScheduleTriples,
  type GraphqlRequest,
  parseTimestampAtomText,
  planDateSchedule,
  resolveQuestSchedule,
  scheduleWitnessCandidates,
  timestampAtomText,
  type ScheduleTriple,
  utcDayEnd,
  utcDayStart,
} from "./schedule";

describe("timestampAtomText (ADR 0002, ADR 0009)", () => {
  it("writes unix seconds as plain decimal text", () => {
    expect(timestampAtomText(1765152000)).toBe("1765152000");
    expect(timestampAtomText(0)).toBe("0");
    expect(timestampAtomText(999_999_999_999)).toBe("999999999999");
  });

  it("refuses what the enforcer could not read: negatives, fractions, more than 12 digits", () => {
    expect(() => timestampAtomText(-1)).toThrow(RangeError);
    expect(() => timestampAtomText(1.5)).toThrow(RangeError);
    expect(() => timestampAtomText(1_000_000_000_000)).toThrow(RangeError);
    expect(() => timestampAtomText(Number.NaN)).toThrow(RangeError);
  });
});

describe("parseTimestampAtomText", () => {
  it("reads 1 to 12 decimal digits", () => {
    expect(parseTimestampAtomText("1765152000")).toBe(1765152000);
    expect(parseTimestampAtomText("0")).toBe(0);
    expect(parseTimestampAtomText("999999999999")).toBe(999_999_999_999);
  });

  it("reads leading zeros as the enforcer does, digit by digit", () => {
    expect(parseTimestampAtomText("01765152000")).toBe(1765152000);
  });

  it("refuses anything else: signs, spaces, decimals, 13 digits, IPFS data, non-strings", () => {
    for (const bad of [
      "",
      "+1765152000",
      "-1",
      " 1765152000",
      "1765152000 ",
      "1.5",
      "1e9",
      "0x10",
      "1000000000000",
      "ipfs://bafkrei",
      "2026-12-08",
    ]) {
      expect(parseTimestampAtomText(bad), bad).toBeNull();
    }
    expect(parseTimestampAtomText(null)).toBeNull();
    expect(parseTimestampAtomText(undefined)).toBeNull();
    expect(parseTimestampAtomText(1765152000)).toBeNull();
  });

  it("round-trips every written value", () => {
    for (const s of [0, 1, 9, 10, 1765152000, 999_999_999_999]) {
      expect(parseTimestampAtomText(timestampAtomText(s))).toBe(s);
    }
  });
});

describe("UTC day instants (ADR 0010)", () => {
  it("starts a day at 00:00:00 UTC", () => {
    expect(utcDayStart("2026-12-08")).toBe(Date.UTC(2026, 11, 8) / 1000);
    expect(utcDayStart("2026-12-08")).toBe(1796688000);
  });

  it("ends a day at 23:59:59 UTC, its last whole second", () => {
    expect(utcDayEnd("2026-12-14")).toBe(
      Date.UTC(2026, 11, 14, 23, 59, 59) / 1000,
    );
    expect(utcDayEnd("2026-12-14") - utcDayStart("2026-12-14")).toBe(86_399);
  });

  it("handles month, year and leap-day edges", () => {
    expect(utcDayStart("2028-02-29")).toBe(Date.UTC(2028, 1, 29) / 1000);
    expect(utcDayEnd("2026-12-31") + 1).toBe(utcDayStart("2027-01-01"));
  });

  it("refuses a day that is not YYYY-MM-DD or does not exist", () => {
    for (const bad of [
      "2026-02-30",
      "2026-13-01",
      "2026-12-8",
      "08/12/2026",
      "",
      "2026-12-08T00:00:00Z",
    ]) {
      expect(() => utcDayStart(bad), bad).toThrow(RangeError);
      expect(() => utcDayEnd(bad), bad).toThrow(RangeError);
    }
  });
});

describe("resolveQuestSchedule", () => {
  const ADMIN = "0xd9ef903b26ab22e7fcf113be92f9444a8a49fb18";
  const OTHER_ADMIN = "0x00000000000000000000000000000000000000bb";
  const STRANGER = "0x00000000000000000000000000000000000000aa";
  const opts = {
    admins: [ADMIN, OTHER_ADMIN],
    durationDays: 7,
    startsOn: "starts_on",
    endsOn: "ends_on",
  };
  const START = utcDayStart("2026-12-08");
  const END = utcDayEnd("2026-12-14");

  /** A schedule triple on a timestamp atom; `holders` hold shares on it (checksummed ids, as the indexer). */
  const stamp = (
    predicate: string,
    seconds: number | string,
    holders: Array<[string, string]> = [
      ["0xD9EF903B26Ab22e7FCf113bE92f9444a8A49FB18", "990000000000000"],
    ],
    creator = STRANGER,
  ): ScheduleTriple => ({
    creator_id: creator,
    predicate: { label: predicate },
    object: { label: String(seconds), data: String(seconds) },
    positions: holders.map(([account_id, shares]) => ({ account_id, shares })),
  });
  const ipfs = (
    predicate: string,
    day: string,
    creator = ADMIN,
  ): ScheduleTriple => ({
    creator_id: creator,
    predicate: { label: predicate },
    object: { label: day, data: "ipfs://bafkreidate" },
  });

  it("reads a timestamp schedule an admin holds shares on, whoever created it", () => {
    const s = resolveQuestSchedule(
      [stamp("starts_on", START), stamp("ends_on", END)],
      {
        ...opts,
        now: new Date(START * 1000),
      },
    );
    expect(s.start?.toISOString()).toBe("2026-12-08T00:00:00.000Z");
    expect(s.end?.toISOString()).toBe("2026-12-14T23:59:59.999Z");
    expect(s.status).toBe("ongoing");
  });

  it("says a timestamp schedule is in UTC days and IPFS dates in local days (ADR 0010)", () => {
    const now = new Date();
    expect(
      resolveQuestSchedule([stamp("starts_on", START), stamp("ends_on", END)], {
        ...opts,
        now,
      }).timeZone,
    ).toBe("UTC");
    expect(
      resolveQuestSchedule([ipfs("starts_on", "2026-11-30")], { ...opts, now })
        .timeZone,
    ).toBeUndefined();
    expect(resolveQuestSchedule([], { ...opts, now }).timeZone).toBeUndefined();
  });

  it("is upcoming before 00:00:00 UTC, ongoing through 23:59:59 UTC of the last day, past after", () => {
    const meta = [stamp("starts_on", START), stamp("ends_on", END)];
    const at = (ms: number) =>
      resolveQuestSchedule(meta, { ...opts, now: new Date(ms) }).status;
    expect(at(START * 1000 - 1)).toBe("upcoming");
    expect(at(START * 1000)).toBe("ongoing");
    expect(at(END * 1000 + 999)).toBe("ongoing");
    expect(at((END + 1) * 1000)).toBe("past");
  });

  it("ignores timestamp triples no admin holds shares on, even when an admin created them", () => {
    const meta = [
      stamp("starts_on", START, [[STRANGER, "5"]], ADMIN),
      stamp(
        "ends_on",
        END,
        [["0xD9EF903B26Ab22e7FCf113bE92f9444a8A49FB18", "0"]],
        ADMIN,
      ),
    ];
    expect(
      resolveQuestSchedule(meta, { ...opts, now: new Date() }).status,
    ).toBe("proposed");
  });

  it("ignores positions whose share count is not a number", () => {
    const meta = [stamp("starts_on", START, [[ADMIN, "lots"]])];
    expect(
      resolveQuestSchedule(meta, { ...opts, now: new Date() }).status,
    ).toBe("proposed");
  });

  it("without an ends_on timestamp, lasts the default duration", () => {
    const s = resolveQuestSchedule([stamp("starts_on", START)], {
      ...opts,
      now: new Date(),
    });
    expect(s.end?.toISOString()).toBe("2026-12-14T23:59:59.999Z");
  });

  it("prefers a held timestamp schedule over IPFS dates", () => {
    const meta = [
      ipfs("starts_on", "2026-11-30"),
      ipfs("ends_on", "2026-12-06"),
      stamp("starts_on", START),
      stamp("ends_on", END),
    ];
    const s = resolveQuestSchedule(meta, { ...opts, now: new Date() });
    expect(s.start?.toISOString()).toBe("2026-12-08T00:00:00.000Z");
  });

  it("falls back to the IPFS dates once the admin redeemed the timestamp schedule", () => {
    const meta = [
      ipfs("starts_on", "2026-11-30"),
      ipfs("ends_on", "2026-12-06"),
      stamp("starts_on", START, [], ADMIN),
      stamp("ends_on", END, [], ADMIN),
    ];
    const s = resolveQuestSchedule(meta, { ...opts, now: new Date() });
    expect(s.start).toEqual(new Date(2026, 10, 30));
  });

  it("never reads an admin-created timestamp atom as an IPFS day", () => {
    const meta = [stamp("starts_on", "0000000000", [], ADMIN)];
    expect(
      resolveQuestSchedule(meta, { ...opts, now: new Date() }).status,
    ).toBe("proposed");
  });

  it("takes the latest instant when admins hold several schedules", () => {
    const later = utcDayStart("2026-12-15");
    const meta = [
      stamp("starts_on", START),
      stamp("starts_on", later, [
        ["0x00000000000000000000000000000000000000BB", "1"],
      ]),
      stamp("ends_on", END),
      stamp("ends_on", utcDayEnd("2026-12-21")),
    ];
    const s = resolveQuestSchedule(meta, { ...opts, now: new Date() });
    expect(s.start?.toISOString()).toBe("2026-12-15T00:00:00.000Z");
    expect(s.end?.toISOString()).toBe("2026-12-21T23:59:59.999Z");
  });
});

// ------------------------------------------------------------------ writes

const MULTIVAULT: Address = "0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91";
const SCHEDULER: Address = "0xD9EF903B26Ab22e7FCf113bE92f9444a8A49FB18";
const QUEST: Hex = `0x${"71".repeat(32)}`;
const OTHER_QUEST: Hex = `0x${"72".repeat(32)}`;
const STARTS_ON: Hex =
  "0x2cb1ffb607e726d6e4b375acc63c114b6b9f84d8eae1a2da64cfa6d5de308d5c";
const ENDS_ON: Hex =
  "0xe8fc2097d0de4dbc436cd0a1a3e89e9e7da875cf9d86c99a5ced86b15f5477d6";
const MIN_DEPOSIT = 10n ** 15n;
const CURVE = 1n;

/** Fake ids the vault would derive: atom = "a:<text>", triple = "t:<s>,<p>,<o>", hashed to 32 bytes. */
const fakeId = (key: string): Hex =>
  `0x${Array.from(key)
    .reduce((h, c) => (h * 31n + BigInt(c.charCodeAt(0))) % 2n ** 256n, 7n)
    .toString(16)
    .padStart(64, "0")}`;
const atomIdOf = (text: string) => fakeId(`a:${text}`);
const tripleIdOf = (s: Hex, p: Hex, o: Hex) => fakeId(`t:${s},${p},${o}`);

/**
 * A MultiVault behind a mocked PublicClient (the network boundary): `created`
 * terms exist, `shares` maps a term to the scheduler's shares on the default
 * curve, `triples` maps an existing triple id to its (s, p, o).
 */
function vault(
  state: {
    created?: Hex[];
    shares?: Record<Hex, bigint>;
    triples?: Record<Hex, [Hex, Hex, Hex]>;
    held?: Record<string, bigint>;
  } = {},
) {
  const created = new Set(state.created ?? []);
  const readContract = vi.fn<
    (call: {
      address: Address;
      functionName: string;
      args?: readonly unknown[];
    }) => Promise<unknown>
  >(async ({ address, functionName, args }) => {
    expect(address).toBe(MULTIVAULT);
    // the casts below follow the ABI: each function's args are those bytes32 / address values
    switch (functionName) {
      case "calculateAtomId":
        return atomIdOf(
          Buffer.from((args![0] as Hex).slice(2), "hex").toString("utf8"),
        );
      case "calculateTripleId":
        return tripleIdOf(...(args as [Hex, Hex, Hex]));
      case "isTermCreated":
        return created.has(args![0] as Hex);
      case "getShares":
        // getShares(account, term, curve): only the default curve
        if (args![2] !== CURVE)
          throw new Error(`unexpected curve ${String(args![2])}`);
        // `held`: another account's shares, keyed `account:term`; getShares(account, termId, curve): args[1] is a term id
        return args![0] === SCHEDULER
          ? (state.shares?.[args![1] as Hex] ?? 0n)
          : (state.held?.[`${String(args![0])}:${String(args![1])}`] ?? 0n);
      case "triple":
        return (
          state.triples?.[args![0] as Hex] ?? [
            `0x${"0".repeat(64)}`,
            `0x${"0".repeat(64)}`,
            `0x${"0".repeat(64)}`,
          ]
        );
      case "getGeneralConfig":
        return { minDeposit: MIN_DEPOSIT };
      case "getBondingCurveConfig":
        return { registry: MULTIVAULT, defaultCurveId: CURVE };
      default:
        throw new Error(`unexpected read ${functionName}`);
    }
  });
  // only readContract is used: the plan never writes
  return { client: { readContract } as unknown as PublicClient, readContract };
}

const START_TEXT = "1796688000"; // 2026-12-08T00:00:00Z
const END_TEXT = "1797292799"; // 2026-12-14T23:59:59Z
const START_TRIPLE = tripleIdOf(QUEST, STARTS_ON, atomIdOf(START_TEXT));
const END_TRIPLE = tripleIdOf(QUEST, ENDS_ON, atomIdOf(END_TEXT));

const request = (previous: Hex[] = []) => ({
  multivault: MULTIVAULT,
  questId: QUEST,
  admin: SCHEDULER,
  startsOnId: STARTS_ON,
  endsOnId: ENDS_ON,
  startDay: "2026-12-08",
  endDay: "2026-12-14",
  previous,
});

describe("planDateSchedule (ADRs 0009-0011)", () => {
  it("writes both dates as plain-text timestamp atoms, derived from their UTF-8 bytes", async () => {
    const { client, readContract } = vault();
    const plan = await planDateSchedule(client, request());
    expect(plan.atoms).toEqual([START_TEXT, END_TEXT]);
    const atomReads = readContract.mock.calls
      .filter(([c]) => c.functionName === "calculateAtomId")
      .map(([c]) => c.args?.[0]);
    expect(atomReads).toEqual([stringToHex(START_TEXT), stringToHex(END_TEXT)]);
  });

  it("on a fresh quest creates both schedule triples and stakes the minimum deposit on each", async () => {
    const plan = await planDateSchedule(vault().client, request());
    expect(plan.create).toEqual([
      {
        subjectId: QUEST,
        predicateId: STARTS_ON,
        objectId: atomIdOf(START_TEXT),
      },
      { subjectId: QUEST, predicateId: ENDS_ON, objectId: atomIdOf(END_TEXT) },
    ]);
    expect(plan.startTripleId).toBe(START_TRIPLE);
    expect(plan.endTripleId).toBe(END_TRIPLE);
    expect(plan.stake).toBe(MIN_DEPOSIT);
    expect(plan.stakes).toEqual([START_TRIPLE, END_TRIPLE]);
    expect(plan.redeem).toEqual([]);
  });

  it("reuses existing atoms and triples, and stakes only where the admin holds no shares", async () => {
    const { client } = vault({
      created: [
        atomIdOf(START_TEXT),
        atomIdOf(END_TEXT),
        START_TRIPLE,
        END_TRIPLE,
      ],
      shares: { [END_TRIPLE]: 5n },
    });
    const plan = await planDateSchedule(client, request());
    expect(plan.atoms).toEqual([]);
    expect(plan.create).toEqual([]);
    expect(plan.stakes).toEqual([START_TRIPLE]);
  });

  it("creates one atom when start and end share a timestamp atom already there", async () => {
    const { client } = vault({ created: [atomIdOf(START_TEXT)] });
    const plan = await planDateSchedule(client, request());
    expect(plan.atoms).toEqual([END_TEXT]);
  });

  it("accepts a one-day quest, refuses an end before the start", async () => {
    const oneDay = await planDateSchedule(vault().client, {
      ...request(),
      endDay: "2026-12-08",
    });
    expect(oneDay.atoms).toEqual([START_TEXT, String(1796688000 + 86_399)]);
    await expect(
      planDateSchedule(vault().client, { ...request(), endDay: "2026-12-07" }),
    ).rejects.toThrow(RangeError);
  });

  it("on a reschedule redeems the admin's earlier schedule triples of this quest, nothing else", async () => {
    const OLD_START = tripleIdOf(QUEST, STARTS_ON, atomIdOf("1796083200"));
    const OLD_END = tripleIdOf(QUEST, ENDS_ON, atomIdOf("1796687999"));
    const EMPTY = tripleIdOf(QUEST, STARTS_ON, atomIdOf("1795478400"));
    const FOREIGN = tripleIdOf(OTHER_QUEST, STARTS_ON, atomIdOf("1796083200"));
    const OFF_PREDICATE = tripleIdOf(
      QUEST,
      `0x${"99".repeat(32)}`,
      atomIdOf("1796083200"),
    );
    const { client } = vault({
      created: [
        START_TRIPLE,
        OLD_START,
        OLD_END,
        EMPTY,
        FOREIGN,
        OFF_PREDICATE,
      ],
      shares: {
        [START_TRIPLE]: 7n,
        [OLD_START]: 3n,
        [OLD_END]: 4n,
        [FOREIGN]: 1n,
        [OFF_PREDICATE]: 1n,
      },
      triples: {
        [START_TRIPLE]: [QUEST, STARTS_ON, atomIdOf(START_TEXT)],
        [OLD_START]: [QUEST, STARTS_ON, atomIdOf("1796083200")],
        [OLD_END]: [QUEST, ENDS_ON, atomIdOf("1796687999")],
        [EMPTY]: [QUEST, STARTS_ON, atomIdOf("1795478400")],
        [FOREIGN]: [OTHER_QUEST, STARTS_ON, atomIdOf("1796083200")],
        [OFF_PREDICATE]: [
          QUEST,
          `0x${"99".repeat(32)}`,
          atomIdOf("1796083200"),
        ],
      },
    });
    const plan = await planDateSchedule(
      client,
      request([
        START_TRIPLE,
        OLD_START,
        OLD_END,
        EMPTY,
        FOREIGN,
        OFF_PREDICATE,
      ]),
    );
    expect(plan.redeem).toEqual([OLD_START, OLD_END]);
    // the new start is kept, and already held
    expect(plan.stakes).toEqual([END_TRIPLE]);
  });
});

describe("planDateSchedule: another admin's later schedule (PR #21 review, finding 8)", () => {
  const OTHER_ADMIN = getAddress("0x868f0000000000000000000000000000000daf00");
  const LATER_START = "1797292800"; // 2026-12-15T00:00:00Z
  const LATER_END = "1797897599"; // 2026-12-21T23:59:59Z
  const EARLIER_END = "1796687999";
  const candidate = (timestamp: string, admin: Address) => ({
    timestamp,
    admin,
    seconds: Number(timestamp),
  });
  const others = {
    startsOn: [
      candidate(LATER_START, OTHER_ADMIN),
      candidate(START_TEXT, SCHEDULER),
    ],
    endsOn: [
      candidate(LATER_END, OTHER_ADMIN),
      candidate(EARLIER_END, OTHER_ADMIN),
    ],
  };

  it("names the admins still holding a later schedule, read on chain: it outlasts the earlier one being set", async () => {
    const laterStart = tripleIdOf(QUEST, STARTS_ON, atomIdOf(LATER_START));
    const laterEnd = tripleIdOf(QUEST, ENDS_ON, atomIdOf(LATER_END));
    const earlierEnd = tripleIdOf(QUEST, ENDS_ON, atomIdOf(EARLIER_END));
    const { client } = vault({
      held: {
        [`${OTHER_ADMIN}:${laterStart}`]: 1n,
        [`${OTHER_ADMIN}:${laterEnd}`]: 1n,
        [`${OTHER_ADMIN}:${earlierEnd}`]: 1n,
      },
    });
    const plan = await planDateSchedule(client, { ...request(), others });
    expect(plan.blockedBy).toEqual([
      {
        admin: OTHER_ADMIN,
        schedule: "starts-on",
        seconds: Number(LATER_START),
        tripleId: laterStart,
      },
      {
        admin: OTHER_ADMIN,
        schedule: "ends-on",
        seconds: Number(LATER_END),
        tripleId: laterEnd,
      },
    ]);
  });

  it("names nobody when the indexer's later schedule is no longer held on chain", async () => {
    const plan = await planDateSchedule(vault().client, {
      ...request(),
      others,
    });
    expect(plan.blockedBy).toEqual([]);
  });

  it("names nobody without candidates", async () => {
    expect(
      (await planDateSchedule(vault().client, request())).blockedBy,
    ).toEqual([]);
  });
});

describe("findHeldScheduleTriples", () => {
  const T1: Hex = `0x${"a1".repeat(32)}`;

  it("asks the indexer for this quest's schedule triples the admin holds shares on", async () => {
    const gql = vi.fn<GraphqlRequest>(
      async (_query: string, _variables: Record<string, unknown>) => ({
        triples: [{ term_id: T1 }],
      }),
    );
    const ids = await findHeldScheduleTriples(gql, {
      questId: QUEST,
      predicateIds: [STARTS_ON, ENDS_ON],
      // lowercasing an address keeps it an address
      admin: SCHEDULER.toLowerCase() as Address,
    });
    expect(ids).toEqual([T1]);
    const [, vars] = gql.mock.calls[0];
    expect(vars).toEqual({
      questId: QUEST,
      predicates: [STARTS_ON, ENDS_ON],
      admin: getAddress(SCHEDULER),
    });
  });

  it("refuses a malformed indexer answer", async () => {
    await expect(
      findHeldScheduleTriples(
        async () => ({ triples: [{ term_id: "nope" }] }),
        {
          questId: QUEST,
          predicateIds: [STARTS_ON],
          admin: SCHEDULER,
        },
      ),
    ).rejects.toThrow(ZodError);
    await expect(
      findHeldScheduleTriples(async () => null, {
        questId: QUEST,
        predicateIds: [STARTS_ON],
        admin: SCHEDULER,
      }),
    ).rejects.toThrow(ZodError);
  });
});

describe("scheduleWitnessCandidates: who holds which timestamp, for the enforcer's args (ADRs 0002, 0008)", () => {
  const ADMIN_1 = "0x1111111111111111111111111111111111111111";
  const ADMIN_2 = "0x2222222222222222222222222222222222222222";
  const STRANGER = "0x3333333333333333333333333333333333333333";
  const opts = {
    admins: [ADMIN_1, ADMIN_2.toUpperCase().replace("0X", "0x")],
    startsOn: "starts_on",
    endsOn: "ends_on",
  };
  const triple = (
    predicate: string,
    data: string | null,
    positions: Array<[string, string]>,
  ): ScheduleTriple => ({
    creator_id: STRANGER,
    predicate: { label: predicate },
    object: { label: data, data },
    positions: positions.map(([account_id, shares]) => ({
      account_id,
      shares,
    })),
  });

  it("lists each admin holding shares on a timestamp schedule triple, latest instant first", () => {
    const candidates = scheduleWitnessCandidates(
      [
        triple("starts_on", "1796688000", [[ADMIN_1, "1000"]]),
        triple("starts_on", "1796774400", [
          [ADMIN_2, "5"],
          [ADMIN_1, "7"],
        ]),
        triple("ends_on", "1797292799", [[ADMIN_1, "1"]]),
      ],
      opts,
    );
    expect(candidates.startsOn).toEqual([
      {
        timestamp: "1796774400",
        admin: getAddress(ADMIN_2),
        seconds: 1796774400,
      },
      {
        timestamp: "1796774400",
        admin: getAddress(ADMIN_1),
        seconds: 1796774400,
      },
      {
        timestamp: "1796688000",
        admin: getAddress(ADMIN_1),
        seconds: 1796688000,
      },
    ]);
    expect(candidates.endsOn).toEqual([
      {
        timestamp: "1797292799",
        admin: getAddress(ADMIN_1),
        seconds: 1797292799,
      },
    ]);
  });

  it("keeps the atom text verbatim: a leading zero is another atom on chain", () => {
    const { startsOn } = scheduleWitnessCandidates(
      [triple("starts_on", "01796688000", [[ADMIN_1, "1"]])],
      opts,
    );
    expect(startsOn[0].timestamp).toBe("01796688000");
  });

  it("skips IPFS dates, empty positions, non-admins and other predicates", () => {
    const candidates = scheduleWitnessCandidates(
      [
        triple("starts_on", "ipfs://bafkreiexample", [[ADMIN_1, "1"]]),
        triple("starts_on", "1796688000", [
          [ADMIN_1, "0"],
          [STRANGER, "9"],
        ]),
        triple("total cash prize", "1796688000", [[ADMIN_1, "1"]]),
        triple("ends_on", null, [[ADMIN_1, "1"]]),
      ],
      opts,
    );
    expect(candidates).toEqual({ startsOn: [], endsOn: [] });
    expect(scheduleWitnessCandidates(null, opts)).toEqual({
      startsOn: [],
      endsOn: [],
    });
  });
});
