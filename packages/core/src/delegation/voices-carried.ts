import { getAddress, type Address } from "viem";

/**
 * How many voices each delegate carries now
 * (spec/brainstorm/delegate-picker-signals.md "Voices carried"): the count a
 * delegator reads before adding one more to a loaded delegate. Built from
 * the live links read through the delegation managers
 * (`delegationLinksThroughManager`, ADR 0047), wallet to wallet, as the
 * Delegations page is: chains are not rebuilt and signatures are not checked
 * here, this informs a choice and carries no vote.
 */

/** One live link, as `delegationLinksThroughManager` reads it: not revoked, wallet to wallet. */
export type VoiceLink = {
  /** The wallet that hands the voice on: the owner of a delegation, the carrier of a relay. */
  from: Address;
  to: Address;
  kind: "delegation" | "relay";
  /** The wallet whose voice it is, from the link's terms; null when they do not decode. */
  owner: Address | null;
  /** Unix seconds; null without an expiry. */
  expiresAt: bigint | null;
};

/** One voice a delegate can cast now. */
export type LiveVoice = { owner: Address; delegate: Address };

/** Relays followed from a delegation before giving up, as chain rebuilding does. */
const MAX_DEPTH = 8;

/**
 * The voices that stand at `now`: each delegation not expired, and each
 * relay not expired whose carrier holds that owner's voice itself, through
 * a delegation or a relay that stands. A relay left behind by a revoked or
 * expired delegation carries nothing. A voice handed back to its owner is
 * not carried.
 */
export function liveVoices(
  links: readonly VoiceLink[],
  now: bigint,
): LiveVoice[] {
  const usable = links.flatMap((l) =>
    l.owner && (l.expiresAt === null || now < l.expiresAt)
      ? [
          {
            ...l,
            owner: getAddress(l.owner),
            from: getAddress(l.from),
            to: getAddress(l.to),
          },
        ]
      : [],
  );
  const pair = (owner: string, holder: string) => `${owner}>${holder}`;
  // who holds whose voice: the delegations first, then the relays standing on what is held, one hop per pass
  const held = new Set<string>();
  const standing = new Set<number>();
  usable.forEach((l, i) => {
    if (l.kind === "delegation" && l.from === l.owner) {
      standing.add(i);
      held.add(pair(l.owner, l.to));
    }
  });
  for (let depth = 0; depth < MAX_DEPTH; depth++) {
    let grew = false;
    usable.forEach((l, i) => {
      if (
        standing.has(i) ||
        l.kind !== "relay" ||
        !held.has(pair(l.owner, l.from))
      )
        return;
      standing.add(i);
      held.add(pair(l.owner, l.to));
      grew = true;
    });
    if (!grew) break;
  }
  return usable.flatMap((l, i) =>
    standing.has(i) && l.owner !== l.to
      ? [{ owner: l.owner, delegate: l.to }]
      : [],
  );
}

export type VoicesCarried = {
  /** Distinct owners whose voice the delegate can cast. */
  voices: number;
  /** Those of them who are members: the voices that pick the winners. */
  members: number;
};

/**
 * The count per delegate (checksummed address). A relayed voice counts for
 * every wallet that can cast it: its carrier and whom it was relayed to. An
 * owner counts once per delegate, whatever the number of its delegations.
 */
export function voicesCarried(
  voices: readonly LiveVoice[],
  isMember: (address: string) => boolean,
): Record<string, VoicesCarried> {
  const owners = new Map<string, Set<string>>();
  for (const { owner, delegate } of voices) {
    const set = owners.get(delegate) ?? new Set<string>();
    owners.set(delegate, set.add(owner));
  }
  return Object.fromEntries(
    [...owners].map(([delegate, set]) => [
      delegate,
      { voices: set.size, members: [...set].filter((o) => isMember(o)).length },
    ]),
  );
}

/** The share of the members' voices a delegate carries, 0 to 1; 0 without members. */
export const memberShare = (
  carried: VoicesCarried | undefined,
  memberCount: number,
) => (carried && memberCount > 0 ? carried.members / memberCount : 0);

/** Above this share of the members' voices, the picker warns before one more is added (brainstorm "A soft limit"). */
export const LOADED_SHARE = 0.25;
