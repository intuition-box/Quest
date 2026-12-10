import type { Address, Hex, PublicClient } from "viem";

import { multivaultV2Abi } from "../intuition/abi";
import type { QuestVoteEnforcerConfig } from "./quest-vote-enforcer";

/**
 * The MultiVault refuses a deposit for a receiver that holds the other side of
 * the term (`MultiVault_HasCounterStake`, 0x332c26cd), and a refused execution
 * reverts the whole `redeemDelegations` with it. Planners read the receiver's
 * shares on the opposite side first and leave such a line out with this
 * reason, instead of building a doomed execution (ADR 0013;
 * spec/plan/delegation-manager.md, step 4 carried items).
 */

/** A line left out because its receiver already holds the other side of the entry. */
export type CounterStake = {
  owner: Address;
  /** The term the split stakes. */
  termId: Hex;
  entryId: Hex;
  /** The side the owner already holds. */
  holds: "for" | "against";
};

/** A split term's entry, the side an owner would hold to block it, and that side's term. */
export type Side = {
  entryId: Hex;
  holds: CounterStake["holds"];
  opposite: Hex;
};

type Reads = Pick<PublicClient, "readContract">;

/**
 * Each term's entry, the side an owner would already hold to block it, and
 * that side's term: `(entry, best of, quest)` and its counter-triple. A term
 * that is neither is left to the enforcer, which refuses it.
 */
export async function readSides(
  client: Reads,
  {
    config,
    questId,
    entryOf,
    termIds,
  }: {
    config: QuestVoteEnforcerConfig;
    questId: Hex;
    entryOf: (termId: Hex) => Hex | undefined;
    termIds: readonly Hex[];
  },
): Promise<Map<string, Side>> {
  const vault = { address: config.multivault, abi: multivaultV2Abi } as const;
  const sides = new Map<string, Side>();
  for (const termId of termIds) {
    const entryId = entryOf(termId);
    if (!entryId || sides.has(termId.toLowerCase())) continue;
    const triple = await client.readContract({
      ...vault,
      functionName: "calculateTripleId",
      args: [entryId, config.bestOfId, questId],
    });
    const counter = await client.readContract({
      ...vault,
      functionName: "getCounterIdFromTripleId",
      args: [triple],
    });
    const term = termId.toLowerCase();
    if (term === triple.toLowerCase())
      sides.set(term, { entryId, holds: "against", opposite: counter });
    else if (term === counter.toLowerCase())
      sides.set(term, { entryId, holds: "for", opposite: triple });
  }
  return sides;
}

/** The terms `owner` holds the other side of, on `curveId`: each with the side it holds. */
export async function readCounterStakes(
  client: Reads,
  {
    multivault,
    curveId,
    sides,
    owner,
    terms,
  }: {
    multivault: Address;
    curveId: bigint;
    sides: ReadonlyMap<string, Side>;
    owner: Address;
    terms: readonly Hex[];
  },
): Promise<CounterStake[]> {
  const out: CounterStake[] = [];
  for (const termId of terms) {
    const side = sides.get(termId.toLowerCase());
    if (!side) continue;
    const shares = await client.readContract({
      address: multivault,
      abi: multivaultV2Abi,
      functionName: "getShares",
      args: [owner, side.opposite, curveId],
    });
    if (shares > 0n)
      out.push({ owner, termId, entryId: side.entryId, holds: side.holds });
  }
  return out;
}

/** Whether `termId` is one of the lines `stakes` leaves out. */
export const isBlocked = (stakes: readonly CounterStake[], termId: Hex) =>
  stakes.some((c) => c.termId.toLowerCase() === termId.toLowerCase());
