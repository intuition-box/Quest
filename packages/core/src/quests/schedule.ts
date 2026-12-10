import {
  getAddress,
  stringToHex,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { z } from "zod";

import { multivaultV2Abi } from "../intuition/abi";

/**
 * Quest dates as timestamp atoms (ADR 0002): the atom data is the unix time in
 * seconds as plain decimal text, which `QuestVoteEnforcer` parses on chain
 * (1 to 12 digits, nothing else). Shared by the app and the seed script, so no
 * React and no path aliases here.
 */

const MAX_TIMESTAMP = 999_999_999_999;

/** What the enforcer reads as a timestamp: 1 to 12 decimal digits. */
const timestampText = z.string().regex(/^\d{1,12}$/);

/** Unix seconds as the text of a timestamp atom: canonical, no leading zeros. */
export function timestampAtomText(seconds: number): string {
  if (
    !Number.isSafeInteger(seconds) ||
    seconds < 0 ||
    seconds > MAX_TIMESTAMP
  ) {
    throw new RangeError(`Not a timestamp the enforcer can read: ${seconds}`);
  }
  return String(seconds);
}

/** Unix seconds from a timestamp atom's data, or null when it is not one. */
export function parseTimestampAtomText(data: unknown): number | null {
  const parsed = timestampText.safeParse(data);
  return parsed.success ? Number(parsed.data) : null;
}

/** "YYYY-MM-DD" → that day's 00:00:00 UTC, in unix seconds (ADR 0010). */
export function utcDayStart(day: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  const ms = m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : Number.NaN;
  // Date.UTC rolls 2026-02-30 over to March: refuse days that do not exist
  if (!m || new Date(ms).toISOString().slice(0, 10) !== day) {
    throw new RangeError(`Not a calendar day (YYYY-MM-DD): "${day}"`);
  }
  return ms / 1000;
}

/** "YYYY-MM-DD" → that day's 23:59:59 UTC, its last whole second (ADR 0010). */
export const utcDayEnd = (day: string): number => utcDayStart(day) + 86_399;

// ------------------------------------------------------------------ reading a quest's schedule

/** `proposed`: no admin has scheduled it yet. */
export type QuestStatus = "proposed" | "upcoming" | "ongoing" | "past";

/** The part of a quest's outgoing triple the schedule reads (GraphQL `as_subject_triples`). */
export type ScheduleTriple = {
  creator_id: string;
  predicate: { label: string | null } | null;
  object: { label: string | null; data: string | null } | null;
  /** positions on the triple's FOR side, default curve, of the listed admins */
  positions?: Array<{ account_id: string; shares: string }> | null;
};

export type ScheduleOptions = {
  /** quest admin addresses, any case */
  admins: string[];
  now: Date;
  /** length of a quest with a start and no end */
  durationDays: number;
  /** predicate labels of the schedule triples */
  startsOn: string;
  endsOn: string;
};

/** Indexer share counts are wei strings. */
const shareCount = z.string().regex(/^\d+$/).transform(BigInt);

type Position = NonNullable<ScheduleTriple["positions"]>[number];

const adminHolds = (p: Position, admins: Set<string>) => {
  const shares = shareCount.safeParse(p.shares);
  return (
    admins.has(p.account_id.toLowerCase()) && shares.success && shares.data > 0n
  );
};

const heldByAdmin = (t: ScheduleTriple, admins: Set<string>) =>
  (t.positions ?? []).some((p) => adminHolds(p, admins));

/**
 * Latest timestamp among this predicate's schedule triples that an admin holds
 * shares on: the rule QuestVoteEnforcer applies (ADR 0002). One admin keeps one
 * schedule by redeeming the old one (ADR 0011); "latest" only settles two admins
 * holding different ones.
 */
function heldTimestamp(
  meta: ScheduleTriple[],
  predicate: string,
  admins: Set<string>,
) {
  const times = meta
    .filter((t) => t.predicate?.label === predicate && heldByAdmin(t, admins))
    .map((t) => parseTimestampAtomText(t.object?.data))
    .filter((s): s is number => s !== null);
  return times.length ? Math.max(...times) : null;
}

/** An admin holding shares on a timestamp schedule triple: what the enforcer's args witness (ADR 0008). */
export type ScheduleCandidate = {
  /** the atom's data, verbatim: its id is computed from these exact bytes */
  timestamp: string;
  admin: Address;
  seconds: number;
};

function candidatesOf(
  meta: ScheduleTriple[],
  predicate: string,
  admins: Set<string>,
): ScheduleCandidate[] {
  return meta
    .filter((t) => t.predicate?.label === predicate)
    .flatMap((t) => {
      const timestamp = t.object?.data;
      const seconds = parseTimestampAtomText(timestamp);
      if (seconds === null || !timestamp) return [];
      return (t.positions ?? [])
        .filter((p) => adminHolds(p, admins))
        .map((p) => ({ timestamp, admin: getAddress(p.account_id), seconds }));
    })
    .sort((a, b) => b.seconds - a.seconds);
}

/**
 * Every admin holding shares on one of the quest's timestamp schedule
 * triples, per predicate, latest instant first, as the indexer reports them:
 * the candidates for the enforcer's schedule witnesses. The delegation layer
 * checks each on chain before it uses one.
 */
export function scheduleWitnessCandidates(
  triples: ScheduleTriple[] | null | undefined,
  {
    admins,
    startsOn,
    endsOn,
  }: Pick<ScheduleOptions, "admins" | "startsOn" | "endsOn">,
): { startsOn: ScheduleCandidate[]; endsOn: ScheduleCandidate[] } {
  const meta = triples ?? [];
  const adminSet = new Set(admins.map((a) => a.toLowerCase()));
  return {
    startsOn: candidatesOf(meta, startsOn, adminSet),
    endsOn: candidatesOf(meta, endsOn, adminSet),
  };
}

/** "2026-11-30" → that day at local midnight (not UTC); other formats as Date parses them. */
function parseLocalDay(label?: string | null) {
  if (!label) return null;
  const m = label.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const d = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(label);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Object label of the first admin-created triple with this predicate, among the
 * pinned IPFS dates of quests scheduled before ADR 0002 (timestamp atoms excluded).
 */
function ipfsDateLabel(
  meta: ScheduleTriple[],
  predicate: string,
  admins: Set<string>,
) {
  return meta.find(
    (t) =>
      admins.has(t.creator_id.toLowerCase()) &&
      t.predicate?.label === predicate &&
      parseTimestampAtomText(t.object?.data) === null,
  )?.object?.label;
}

const statusAt = (now: Date, start: Date, end: Date): QuestStatus =>
  now < start ? "upcoming" : now <= end ? "ongoing" : "past";

/**
 * A quest's start, end (its last instant, inclusive) and status, from either format:
 * - timestamp atoms an admin holds shares on (ADR 0002): UTC instants, the end
 *   second read as its last millisecond (ADR 0010);
 * - otherwise the pinned `{ name: "YYYY-MM-DD" }` dates of admin-created triples,
 *   whole days in the visitor's timezone: a quest from the 30th to the 6th starts
 *   at local midnight on the 30th and closes at the end of the 6th.
 */
export function resolveQuestSchedule(
  triples: ScheduleTriple[] | null | undefined,
  { admins, now, durationDays, startsOn, endsOn }: ScheduleOptions,
): {
  status: QuestStatus;
  start: Date | undefined;
  end: Date | undefined;
  /** the zone whose calendar days the dates are: 'UTC' for timestamp atoms, else the visitor's (ADR 0010) */
  timeZone: "UTC" | undefined;
} {
  const meta = triples ?? [];
  const adminSet = new Set(admins.map((a) => a.toLowerCase()));

  const startSec = heldTimestamp(meta, startsOn, adminSet);
  if (startSec !== null) {
    const endSec =
      heldTimestamp(meta, endsOn, adminSet) ??
      startSec + durationDays * 86_400 - 1;
    const start = new Date(startSec * 1000);
    const end = new Date(endSec * 1000 + 999);
    return { status: statusAt(now, start, end), start, end, timeZone: "UTC" };
  }

  const start = parseLocalDay(ipfsDateLabel(meta, startsOn, adminSet));
  if (!start)
    return {
      status: "proposed",
      start: undefined,
      end: undefined,
      timeZone: undefined,
    };
  const lastDay =
    parseLocalDay(ipfsDateLabel(meta, endsOn, adminSet)) ??
    new Date(
      start.getFullYear(),
      start.getMonth(),
      start.getDate() + durationDays - 1,
    );
  const end = new Date(
    lastDay.getFullYear(),
    lastDay.getMonth(),
    lastDay.getDate() + 1,
    0,
    0,
    0,
    -1,
  );
  return { status: statusAt(now, start, end), start, end, timeZone: undefined };
}

// ------------------------------------------------------------------ writing a schedule

type Triple = { subjectId: Hex; predicateId: Hex; objectId: Hex };

export type DateScheduleRequest = {
  multivault: Address;
  questId: Hex;
  /** the scheduling admin: deposits on the new schedule, redeems the old one */
  admin: Address;
  /** `starts_on` / `ends_on` predicate atom ids (they may still be uncreated) */
  startsOnId: Hex;
  endsOnId: Hex;
  /** calendar days, "YYYY-MM-DD", the end day inclusive */
  startDay: string;
  endDay: string;
  /** schedule triples of this quest the admin may still hold (`findHeldScheduleTriples`) */
  previous: Hex[];
  /**
   * The admins the indexer shows holding a schedule of this quest
   * (`scheduleWitnessCandidates`): those still holding a later one, on chain,
   * come back in `blockedBy`.
   */
  others?: { startsOn: ScheduleCandidate[]; endsOn: ScheduleCandidate[] };
};

/**
 * Another admin's schedule triple, held on chain, later than the one being
 * set: the latest held counts (ADR 0002) and only its holder can redeem it,
 * so the acting admin asks them to (PR #21 review, finding 8).
 */
export type ScheduleBlocker = {
  admin: Address;
  schedule: "starts-on" | "ends-on";
  seconds: number;
  tripleId: Hex;
};

export type DateSchedulePlan = {
  startTripleId: Hex;
  endTripleId: Hex;
  /** timestamp atom data to create: plain text, not pinned (ADR 0009) */
  atoms: string[];
  /** schedule triples to create, at the bare triple cost */
  create: Triple[];
  /** what the admin deposits FOR on each of `stakes`: the vault's minimum deposit (ADR 0011) */
  stake: bigint;
  /** schedule triples the admin holds no shares on yet */
  stakes: Hex[];
  /** earlier schedule triples of this quest the admin still holds shares on (ADR 0011) */
  redeem: Hex[];
  /** other admins still holding a later schedule: the new dates do not count until they redeem it */
  blockedBy: ScheduleBlocker[];
};

/**
 * The calls that schedule a quest's dates (ADRs 0002, 0009-0011): the timestamp
 * atoms and schedule triples to create, the FOR deposits that make the admin a
 * holder of both, and the earlier schedule to redeem so only one stays valid.
 * Reads the vault only: ids, existence, shares and the minimum deposit.
 */
export async function planDateSchedule(
  client: PublicClient,
  req: DateScheduleRequest,
): Promise<DateSchedulePlan> {
  const startSec = utcDayStart(req.startDay);
  const endSec = utcDayEnd(req.endDay);
  if (endSec < startSec) {
    throw new RangeError(
      `The end day ${req.endDay} is before the start day ${req.startDay}`,
    );
  }
  const mv = { address: req.multivault, abi: multivaultV2Abi } as const;
  const texts = [timestampAtomText(startSec), timestampAtomText(endSec)];

  const [atomIds, general, curve] = await Promise.all([
    Promise.all(
      texts.map((t) =>
        client.readContract({
          ...mv,
          functionName: "calculateAtomId",
          args: [stringToHex(t)],
        }),
      ),
    ),
    client.readContract({ ...mv, functionName: "getGeneralConfig" }),
    client.readContract({ ...mv, functionName: "getBondingCurveConfig" }),
  ]);
  const curveId = curve.defaultCurveId;
  const atomExists = await Promise.all(
    atomIds.map((id) =>
      client.readContract({ ...mv, functionName: "isTermCreated", args: [id] }),
    ),
  );

  const wanted: Triple[] = [
    {
      subjectId: req.questId,
      predicateId: req.startsOnId,
      objectId: atomIds[0],
    },
    { subjectId: req.questId, predicateId: req.endsOnId, objectId: atomIds[1] },
  ];
  const tripleIds = await Promise.all(
    wanted.map((t) =>
      client.readContract({
        ...mv,
        functionName: "calculateTripleId",
        args: [t.subjectId, t.predicateId, t.objectId],
      }),
    ),
  );
  const tripleExists = await Promise.all(
    tripleIds.map((id) =>
      client.readContract({ ...mv, functionName: "isTermCreated", args: [id] }),
    ),
  );
  const sharesOn = (termId: Hex) =>
    client.readContract({
      ...mv,
      functionName: "getShares",
      args: [req.admin, termId, curveId],
    });
  const held = await Promise.all(
    tripleIds.map((id, i) =>
      tripleExists[i] ? sharesOn(id) : Promise.resolve(0n),
    ),
  );

  // An earlier schedule counts only if it is this quest's, on a schedule
  // predicate, and the admin still holds shares on it: checked on chain, not
  // taken from the indexer.
  const predicates = [req.startsOnId, req.endsOnId].map((p) => p.toLowerCase());
  // lowercasing hex keeps it hex
  const earlier = [
    ...new Set(req.previous.map((id) => id.toLowerCase() as Hex)),
  ].filter((id) => !tripleIds.some((t) => t.toLowerCase() === id));
  const redeem = (
    await Promise.all(
      earlier.map(async (id) => {
        const [[subject, predicate], shares] = await Promise.all([
          client.readContract({ ...mv, functionName: "triple", args: [id] }),
          sharesOn(id),
        ]);
        const ours =
          subject.toLowerCase() === req.questId.toLowerCase() &&
          predicates.includes(predicate.toLowerCase());
        return ours && shares > 0n ? id : null;
      }),
    )
  ).filter((id): id is Hex => id !== null);

  // another admin's later schedule outlasts this one: read on chain, not taken from the indexer
  const later = [
    ...(req.others?.startsOn ?? [])
      .filter((c) => c.seconds > startSec)
      .map((c) => ({
        ...c,
        schedule: "starts-on" as const,
        predicateId: req.startsOnId,
      })),
    ...(req.others?.endsOn ?? [])
      .filter((c) => c.seconds > endSec)
      .map((c) => ({
        ...c,
        schedule: "ends-on" as const,
        predicateId: req.endsOnId,
      })),
  ].filter((c) => getAddress(c.admin) !== getAddress(req.admin));
  const blockedBy = (
    await Promise.all(
      later.map(async (c): Promise<ScheduleBlocker | null> => {
        const atomId = await client.readContract({
          ...mv,
          functionName: "calculateAtomId",
          args: [stringToHex(c.timestamp)],
        });
        const tripleId = await client.readContract({
          ...mv,
          functionName: "calculateTripleId",
          args: [req.questId, c.predicateId, atomId],
        });
        const shares = await client.readContract({
          ...mv,
          functionName: "getShares",
          args: [getAddress(c.admin), tripleId, curveId],
        });
        return shares > 0n
          ? {
              admin: getAddress(c.admin),
              schedule: c.schedule,
              seconds: c.seconds,
              tripleId,
            }
          : null;
      }),
    )
  ).filter((b): b is ScheduleBlocker => b !== null);

  return {
    blockedBy,
    startTripleId: tripleIds[0],
    endTripleId: tripleIds[1],
    atoms: texts.filter((t, i) => !atomExists[i] && texts.indexOf(t) === i),
    create: wanted.filter((_, i) => !tripleExists[i]),
    stake: general.minDeposit,
    stakes: tripleIds.filter((_, i) => held[i] === 0n),
    redeem,
  };
}

/** A GraphQL request to the Intuition indexer (the app's `gqlRequest`, or the seed's fetch). */
export type GraphqlRequest = (
  query: string,
  variables: Record<string, unknown>,
) => Promise<unknown>;

const HELD_SCHEDULE_TRIPLES = /* GraphQL */ `
  query HeldScheduleTriples(
    $questId: String!
    $predicates: [String!]!
    $admin: String!
  ) {
    triples(
      where: {
        subject_id: { _eq: $questId }
        predicate_id: { _in: $predicates }
        positions: { account_id: { _eq: $admin }, shares: { _gt: "0" } }
      }
    ) {
      term_id
    }
  }
`;

const heldScheduleTriples = z.object({
  triples: z.array(
    z.object({ term_id: z.string().regex(/^0x[0-9a-fA-F]{64}$/) }),
  ),
});

/**
 * Schedule triples of a quest the admin holds shares on, as the indexer sees
 * them: the candidates a reschedule redeems. `planDateSchedule` checks each on chain.
 */
export async function findHeldScheduleTriples(
  request: GraphqlRequest,
  {
    questId,
    predicateIds,
    admin,
  }: { questId: Hex; predicateIds: Hex[]; admin: Address },
): Promise<Hex[]> {
  const data = heldScheduleTriples.parse(
    await request(HELD_SCHEDULE_TRIPLES, {
      questId,
      predicates: predicateIds,
      // the indexer's account ids are checksummed
      admin: getAddress(admin),
    }),
  );
  // the regex above admits only 32-byte hex
  return data.triples.map((t) => t.term_id as Hex);
}
