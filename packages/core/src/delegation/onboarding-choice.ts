import { getAddress, isAddress, type Address, type Hex } from "viem";

import { equalShares, type DelegateRow } from "./delegate-split";

/**
 * The onboarding's first choice (spec/brainstorm/onboarding.md, user
 * 2026-12-08): after the explanation, the newcomer picks a set of delegates,
 * 5 to 10 recommended. Nothing is signed there: the set is kept in this
 * browser until "My delegates" opens with it, split in equal parts.
 */

/** How many delegates the onboarding recommends. A recommendation: fewer or more can be chosen. */
export const RECOMMENDED_DELEGATES = { min: 5, max: 10 } as const;

export type ChoiceAdvice = "none" | "few" | "recommended" | "many";

/** Where a number of chosen delegates stands against the recommendation. */
export function choiceAdvice(count: number): ChoiceAdvice {
  if (count <= 0) return "none";
  if (count < RECOMMENDED_DELEGATES.min) return "few";
  return count > RECOMMENDED_DELEGATES.max ? "many" : "recommended";
}

/** The set with `address` added last, or removed when it was in. */
export function toggleDelegate(
  chosen: readonly Address[],
  address: Address,
): Address[] {
  const a = getAddress(address);
  return chosen.includes(a) ? chosen.filter((c) => c !== a) : [...chosen, a];
}

/** The share each of `count` delegates starts with, as text: "20 %", "14.28 %". */
export function equalShareText(count: number): string {
  if (count <= 0) return "";
  return `${equalShares(count)[0]} %`;
}

const KEY = "quest:onboarding:delegates";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** This browser's storage, or nothing on the server and where storage is refused. */
export function browserStore(): Store | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** The delegates chosen in the onboarding and not saved yet, in the order they were chosen. */
export function readChoice(store: Store | null): Address[] {
  try {
    const parsed: unknown = JSON.parse(store?.getItem(KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    const valid = parsed
      .filter((a): a is string => typeof a === "string" && isAddress(a))
      .map((a) => getAddress(a));
    return [...new Set(valid)];
  } catch {
    return [];
  }
}

export function writeChoice(
  store: Store | null,
  chosen: readonly Address[],
): void {
  try {
    if (chosen.length === 0) store?.removeItem(KEY);
    else store?.setItem(KEY, JSON.stringify(chosen));
  } catch {
    // a full or refused storage: the choice lives for this page only
  }
}

export const clearChoice = (store: Store | null) => writeChoice(store, []);

/**
 * The editor's rows for a chosen set: every delegate for every quest, in equal
 * parts. The wallet itself is left out: delegating to oneself is a loop.
 */
export function rowsFromChoice(
  chosen: readonly Address[],
  collectionId: Hex,
  wallet?: Address | null,
): DelegateRow[] {
  const self = wallet ? getAddress(wallet) : null;
  const delegates = chosen.filter((a) => a !== self);
  const shares = equalShares(delegates.length);
  return delegates.map((delegate, i) => ({
    delegate,
    percent: shares[i],
    domainId: collectionId,
  }));
}
