import { getAddress, isAddressEqual, type Address, type Hex } from "viem";

import {
  capOf,
  planDelegateChanges,
  sharesOfCaps,
  type CurrentDelegation,
  type DelegateRow,
  type DelegateToSign,
} from "./delegate-split";

/**
 * Passing on carried voices (ADR 0017, spec/plan/profile.md "Decided" 8): a
 * wallet that delegates hands on every voice it carries, one relay per
 * delegate, at the same split. A relay keeps the carried voice's domain, has
 * the carried delegation's hash as authority and a cap of carried cap × the
 * delegate's share. A changed split revokes the changed relays and signs new
 * ones, as `planDelegateChanges` does for the wallet's own delegations.
 */

/** Shares are percentages with two decimals: basis points underneath. */
const bps = (percent: number) => Math.round(percent * 100);

/** A voice the wallet carries, as relaying needs it. */
export type RelayableVoice = {
  /** The carried delegation's hash: the relay's authority. */
  hash: Hex;
  owner: Address;
  /** Every wallet of its chain, the owner and each link's delegate: none may receive it again. */
  chain: Address[];
  /** The carried delegation's domain, which the relay keeps. */
  domainId: Hex;
  /** The cap per quest the wallet carries: the lowest of its chain. */
  cap: bigint;
};

/** A relay the wallet signed, live on chain. */
export type LiveRelay = {
  hash: Hex;
  parent: Hex;
  delegate: Address;
  domainId: Hex;
  cap: bigint;
};

export type RelayToSign = {
  parent: Hex;
  delegate: Address;
  domainId: Hex;
  cap: bigint;
};

export type DelegateShare = { delegate: Address; percent: number };

/** One share per delegate: a delegate listed on two domains gets one relay at the sum of its rows. */
export function sharesByDelegate(
  rows: readonly DelegateShare[],
): DelegateShare[] {
  const byDelegate = new Map<Address, number>();
  for (const { delegate, percent } of rows) {
    const key = getAddress(delegate);
    byDelegate.set(key, (byDelegate.get(key) ?? 0) + bps(percent));
  }
  return [...byDelegate].map(([delegate, points]) => ({
    delegate,
    percent: points / 100,
  }));
}

/** The wallet's current shares, from its live delegations' caps (a voice passed on later, ADR 0017). */
export function currentShares(
  delegations: readonly { delegate: Address; cap: bigint }[],
): DelegateShare[] {
  const shares = sharesOfCaps(delegations.map((d) => d.cap));
  return sharesByDelegate(
    delegations.map((d, i) => ({ delegate: d.delegate, percent: shares[i] })),
  );
}

/** Why a carried voice is not passed on (ADR 0018): the delegate that would loop it, or whose share rounds to zero. */
export type SkippedVoice = {
  hash: Hex;
  reason: "loop" | "zero-cap";
  delegate: Address;
};

/** The one short line a skipped voice shows on its row in "Voices I carry"; `name` shortens an address. */
export function skippedLine(
  skipped: SkippedVoice,
  name: (a: Address) => string = (a) => a,
): string {
  return skipped.reason === "loop"
    ? `Not passed on: it would loop back to ${name(skipped.delegate)}`
    : "Not passed on: its cap rounds to zero at your shares";
}

export type RelayChanges<R extends LiveRelay = LiveRelay> = {
  kind: "ok";
  revoke: R[];
  sign: RelayToSign[];
  /** Voices left out of the plan, each with its reason; their live relays are left alone. */
  skipped: SkippedVoice[];
};

/** Why `delegate` may not receive `voice`, or null: never its owner nor anyone already in its chain (ADR 0017). */
function loops(voice: RelayableVoice, delegate: Address): boolean {
  return (
    isAddressEqual(voice.owner, delegate) ||
    voice.chain.some((w) => isAddressEqual(w, delegate))
  );
}

/**
 * The relays saving `shares` signs and revokes for `voices`: a live relay of
 * one of these voices is kept when its delegate is still a delegate, its
 * domain is the voice's and its cap is exactly the voice's cap at the new
 * share; every other relay of these voices is revoked. Relays of
 * other voices are left alone. A voice whose relay would loop back (to its
 * owner or into its chain) or whose cap rounds to zero at a share is skipped
 * whole, with its reason (ADR 0018): anyone can publish such a voice, so it
 * must not block the rest.
 */
export function planRelayChanges<R extends LiveRelay>({
  voices,
  shares,
  live,
}: {
  voices: readonly RelayableVoice[];
  shares: readonly DelegateShare[];
  live: readonly R[];
}): RelayChanges<R> {
  const kept = new Set<string>();
  const sign: RelayToSign[] = [];
  const skipped: SkippedVoice[] = [];
  const planned = new Set<string>();
  for (const voice of voices) {
    const parent = voice.hash.toLowerCase();
    const looping = shares.find(({ delegate }) => loops(voice, delegate));
    if (looping) {
      skipped.push({
        hash: voice.hash,
        reason: "loop",
        delegate: getAddress(looping.delegate),
      });
      continue;
    }
    const keptHere: string[] = [];
    const signHere: RelayToSign[] = [];
    let tooSmall: Address | null = null;
    for (const { delegate, percent } of shares) {
      // a relay is signed at exactly capOf(voice cap, share): any other cap is a changed share (PR #21 review, finding 9)
      const same = live.find(
        (r) =>
          !kept.has(r.hash.toLowerCase()) &&
          !keptHere.includes(r.hash.toLowerCase()) &&
          r.parent.toLowerCase() === parent &&
          isAddressEqual(r.delegate, delegate) &&
          r.domainId.toLowerCase() === voice.domainId.toLowerCase() &&
          r.cap === capOf(voice.cap, percent),
      );
      if (same) {
        keptHere.push(same.hash.toLowerCase());
        continue;
      }
      const cap = capOf(voice.cap, percent);
      if (cap === 0n) {
        tooSmall = getAddress(delegate);
        break;
      }
      signHere.push({
        parent: voice.hash,
        delegate: getAddress(delegate),
        domainId: voice.domainId,
        cap,
      });
    }
    if (tooSmall) {
      skipped.push({
        hash: voice.hash,
        reason: "zero-cap",
        delegate: tooSmall,
      });
      continue;
    }
    planned.add(parent);
    keptHere.forEach((h) => kept.add(h));
    sign.push(...signHere);
  }
  const revoke = live.filter(
    (r) =>
      planned.has(r.parent.toLowerCase()) && !kept.has(r.hash.toLowerCase()),
  );
  return { kind: "ok", revoke, sign, skipped };
}

/**
 * What passing a voice on asks the wallet for: the browser key signs each new
 * relay and revokes the outdated ones (spec/plan/delegation-account.md); the
 * wallet sends up to two transactions to publish each new relay, none when
 * the Quest publisher shares them (ADR 0027).
 */
export function relayCost(
  changes: { sign: readonly unknown[] },
  { publisher }: { publisher: boolean },
): { transactions: number } {
  return { transactions: publisher ? 0 : 2 * changes.sign.length };
}

export type SavePlan<
  T extends CurrentDelegation = CurrentDelegation,
  R extends LiveRelay = LiveRelay,
> =
  | {
      kind: "ok";
      revoke: T[];
      sign: DelegateToSign[];
      revokeRelays: R[];
      signRelays: RelayToSign[];
      /** Carried voices left out of the relays, each with its reason (ADR 0018). */
      skipped: SkippedVoice[];
      /** Wallet popups that sign: one per delegation and relay, one for the revocation user operation. */
      signatures: number;
      /** At most: the revocation's `handleOps`, one `disableDelegation` per relay, two to publish each new one. */
      transactions: number;
    }
  | { kind: "invalid"; reason: string };

/**
 * What saving "My delegates" does (ADRs 0016, 0017): the wallet's own
 * delegations as `planDelegateChanges` plans them, and every carried voice
 * passed on at the edited shares; with how many signatures and transactions
 * it asks for, stated before the first popup.
 */
export function planSave<T extends CurrentDelegation, R extends LiveRelay>({
  total,
  rows,
  current,
  voices,
  relays,
}: {
  total: bigint;
  rows: readonly DelegateRow[];
  current: readonly T[];
  voices: readonly RelayableVoice[];
  relays: readonly R[];
}): SavePlan<T, R> {
  const own = planDelegateChanges({ total, rows, current });
  if (own.kind === "invalid") return own;
  const passed = planRelayChanges({
    voices,
    shares: sharesByDelegate(rows),
    live: relays,
  });
  const revokeOp = own.revoke.length > 0 ? 1 : 0;
  const signed = own.sign.length + passed.sign.length;
  return {
    kind: "ok",
    revoke: own.revoke,
    sign: own.sign,
    revokeRelays: passed.revoke,
    signRelays: passed.sign,
    skipped: passed.skipped,
    signatures: signed + revokeOp,
    transactions: revokeOp + passed.revoke.length + 2 * signed,
  };
}
