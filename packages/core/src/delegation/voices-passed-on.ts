import type { Hex } from "viem";

/**
 * Of the voices the wallet carries, how many it passed on to its delegates (a
 * live relay names the voice as parent) and how many it keeps to cast itself
 * (ADR 0080). Keeping one is a choice, not a fault.
 */
export function countPassedOn(
  voices: ReadonlyArray<{ hash: Hex }>,
  relays: ReadonlyArray<{ parent: Hex }>,
): { passedOn: number; kept: number } {
  const parents = new Set(relays.map((r) => r.parent.toLowerCase()));
  const passedOn = voices.filter((v) =>
    parents.has(v.hash.toLowerCase()),
  ).length;
  return { passedOn, kept: voices.length - passedOn };
}
