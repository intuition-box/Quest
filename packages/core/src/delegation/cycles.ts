import { getAddress, type Address } from "viem";

/**
 * Cycle warning (spec/plan/quest-delegation.md "Delegations", ADR 0004):
 * cycles are not blocked on chain, so before a delegation is signed the app
 * checks whether it would close one. The graph is the published delegations,
 * each an edge from the wallet that hands a voice on (the owner of a
 * delegation, the carrier of a relay) to the delegate's wallet.
 */

export type DelegationEdge = { from: Address; to: Address };

export type CycleCheck = { cycle: false } | { cycle: true; path: Address[] };

/**
 * Whether `proposed` would close a cycle, and if so the shortest one, as a
 * path from the delegator back to itself: `[C, A, B, C]` for C → A over
 * A → B → C. Breadth-first over the edges, each wallet visited once.
 */
export function findCycle(
  edges: readonly DelegationEdge[],
  proposed: DelegationEdge,
): CycleCheck {
  const from = getAddress(proposed.from);
  const to = getAddress(proposed.to);
  if (from === to) return { cycle: true, path: [from, to] };

  const next = new Map<Address, Address[]>();
  for (const edge of edges) {
    const source = getAddress(edge.from);
    next.set(source, [...(next.get(source) ?? []), getAddress(edge.to)]);
  }

  // breadth-first from the delegate back to the delegator; `cameFrom` rebuilds the path
  const cameFrom = new Map<Address, Address | null>([[to, null]]);
  const queue: Address[] = [to];
  for (let head = 0; head < queue.length; head++) {
    const wallet = queue[head];
    for (const target of next.get(wallet) ?? []) {
      if (cameFrom.has(target)) continue;
      cameFrom.set(target, wallet);
      if (target === from) {
        const back: Address[] = [];
        for (
          let step: Address | null = from;
          step;
          step = cameFrom.get(step) ?? null
        )
          back.unshift(step);
        return { cycle: true, path: [from, ...back] };
      }
      queue.push(target);
    }
  }
  return { cycle: false };
}
