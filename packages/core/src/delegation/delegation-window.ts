import { stringToHex, type Address, type Hex, type PublicClient } from "viem";

import { multivaultV2Abi } from "../intuition/abi";
import type { ScheduleCandidate } from "../quests/schedule";
import {
  DELEGATE_CLOSES,
  DELEGATE_OPENS,
  questVoteEnforcerAbi,
  type QuestVoteEnforcerConfig,
  type ScheduleWitness,
} from "./quest-vote-enforcer";

/**
 * A quest's delegation window (spec/plan/quest-delegation.md "Quest window",
 * ADRs 0002, 0005, 0008): `start + 3 days ≤ now ≤ end − 1 day`, the dates
 * read from timestamp atoms a listed admin holds shares on. The candidates
 * come from the indexer (`scheduleWitnessCandidates` in `lib/quest/schedule.ts`);
 * each is checked on chain as the enforcer checks it before it is used.
 */

export type DelegationWindow =
  | { kind: "unscheduled" }
  | {
      kind: "scheduled";
      start: bigint;
      end: bigint;
      /** `start + DELEGATE_OPENS`: the first second delegates vote. */
      opensAt: bigint;
      /** `end − DELEGATE_CLOSES`: the last second delegates vote. */
      closesAt: bigint;
      /** The witnesses a delegated vote's args carry. */
      startsOn: ScheduleWitness;
      endsOn: ScheduleWitness;
    };

export type WindowStatus = "unscheduled" | "not-open" | "open" | "closed";

type Reads = Pick<PublicClient, "readContract">;

/**
 * The first candidate, latest first, that passes the enforcer's schedule
 * checks: a listed admin, the schedule triple created, the admin's shares on
 * it on the default curve above zero (ADR 0008).
 */
async function firstHeld(
  client: Reads,
  config: QuestVoteEnforcerConfig,
  {
    questId,
    predicateId,
    curveId,
    candidates,
  }: {
    questId: Hex;
    predicateId: Hex;
    curveId: bigint;
    candidates: readonly ScheduleCandidate[];
  },
): Promise<ScheduleCandidate | null> {
  const vault = { address: config.multivault, abi: multivaultV2Abi } as const;
  for (const candidate of candidates) {
    const listed = await client.readContract({
      address: config.enforcer,
      abi: questVoteEnforcerAbi,
      functionName: "isAdmin",
      args: [candidate.admin],
    });
    if (!listed) continue;
    const atomId = await client.readContract({
      ...vault,
      functionName: "calculateAtomId",
      args: [stringToHex(candidate.timestamp)],
    });
    const tripleId = await client.readContract({
      ...vault,
      functionName: "calculateTripleId",
      args: [questId, predicateId, atomId],
    });
    if (
      !(await client.readContract({
        ...vault,
        functionName: "isTermCreated",
        args: [tripleId],
      }))
    )
      continue;
    const shares = await client.readContract({
      ...vault,
      functionName: "getShares",
      args: [candidate.admin, tripleId, curveId],
    });
    if (shares > 0n) return candidate;
  }
  return null;
}

const witnessOf = ({
  timestamp,
  admin,
}: {
  timestamp: string;
  admin: Address;
}): ScheduleWitness => ({ timestamp, admin });

/** The quest's delegation window, from the first verified holder of each date. */
export async function readDelegationWindow(
  client: Reads,
  {
    config,
    questId,
    candidates,
  }: {
    config: QuestVoteEnforcerConfig;
    questId: Hex;
    candidates: {
      startsOn: readonly ScheduleCandidate[];
      endsOn: readonly ScheduleCandidate[];
    };
  },
): Promise<DelegationWindow> {
  if (candidates.startsOn.length === 0 || candidates.endsOn.length === 0)
    return { kind: "unscheduled" };
  const { defaultCurveId: curveId } = await client.readContract({
    address: config.multivault,
    abi: multivaultV2Abi,
    functionName: "getBondingCurveConfig",
  });
  const [startsOn, endsOn] = await Promise.all([
    firstHeld(client, config, {
      questId,
      predicateId: config.startsOnId,
      curveId,
      candidates: candidates.startsOn,
    }),
    firstHeld(client, config, {
      questId,
      predicateId: config.endsOnId,
      curveId,
      candidates: candidates.endsOn,
    }),
  ]);
  if (!startsOn || !endsOn) return { kind: "unscheduled" };
  const start = BigInt(startsOn.seconds);
  const end = BigInt(endsOn.seconds);
  return {
    kind: "scheduled",
    start,
    end,
    opensAt: start + DELEGATE_OPENS,
    closesAt: end - DELEGATE_CLOSES,
    startsOn: witnessOf(startsOn),
    endsOn: witnessOf(endsOn),
  };
}

/** Where `now` (unix seconds, ideally the latest block's) falls, by the enforcer's inclusive bounds. */
export function windowStatus(
  window: DelegationWindow,
  now: bigint,
): WindowStatus {
  if (window.kind === "unscheduled") return "unscheduled";
  if (now < window.opensAt) return "not-open";
  if (now > window.closesAt) return "closed";
  return "open";
}

/**
 * A scheduled quest's phase (spec/plan/delegate-phase.md "Flow" 1): owners
 * vote from the start, delegates join from start + 3 days to end − 1 day by
 * the enforcer's inclusive bounds, and the last day is the owners' again.
 */
export type QuestPhase =
  | "not-started"
  | "owners"
  | "delegates"
  | "last-day"
  | "ended";

/** The phase at `now`, all in unix seconds; `end` is the quest's last second. */
export function questPhase(
  { start, end }: { start: bigint; end: bigint },
  now: bigint,
): QuestPhase {
  if (now < start) return "not-started";
  if (now > end) return "ended";
  if (now < start + DELEGATE_OPENS) return "owners";
  if (now <= end - DELEGATE_CLOSES) return "delegates";
  return "last-day";
}
