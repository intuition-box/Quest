/**
 * The delegation graph as a drawing (the Delegations page): wallets in
 * columns, left to right, by how far a voice has travelled to reach them,
 * and the ballot on the right. Pure, no React and no chain read: it takes the
 * live publications (`delegationLinks`) and the member list.
 */

export type GraphLink = {
  from: string;
  to: string;
  kind: "delegation" | "relay";
  /** The wallet whose voice the link hands on. */
  owner: string | null;
  domainId: string | null;
  capPerQuest: bigint | null;
  expiresAt: bigint | null;
  publishedAt: string;
};

export type GraphNode = {
  id: string;
  member: boolean;
  /** 0 for a wallet nobody delegates to, else one more than the furthest wallet handing it a voice. */
  layer: number;
  x: number;
  y: number;
  /** The other wallets whose voice this one can cast, directly or through relays. */
  owners: string[];
  /** How many wallets this one hands a voice to. */
  out: number;
};

/** The links between one pair of wallets: one line per kind present. */
export type GraphEdge = {
  from: string;
  to: string;
  links: GraphLink[];
  /** at least one link is the wallet's own voice */
  delegation: boolean;
  /** at least one link hands on a voice the wallet carries */
  relay: boolean;
  /**
   * The part of what `from` delegates of its own voice that goes to `to`, 0 to 1:
   * the caps of its delegations to `to` over the caps of all its delegations
   * shown. Null without a delegation of its own, or when no cap is readable.
   */
  share: number | null;
};

export type DelegationGraph = {
  nodes: GraphNode[];
  edges: GraphEdge[];
  /** One label position per column, the ballot's included. */
  columns: Array<{ layer: number; x: number }>;
  width: number;
  height: number;
  ballot: { x: number; y: number };
};

export const GRAPH_WIDTH = 1000;
const FIRST_X = 120;
const LAST_X = 700;
const BALLOT_X = 900;
const ROW = 46;
const MARGIN = 56;
const MIN_HEIGHT = 480;

const key = (a: string) => a.toLowerCase();

export function buildDelegationGraph(
  links: readonly GraphLink[],
  members: readonly string[],
): DelegationGraph {
  // one spelling per wallet: the first one met
  const spelling = new Map<string, string>();
  const id = (a: string) =>
    spelling.get(key(a)) ?? (spelling.set(key(a), a), a);
  const memberSet = new Set(members.map((m) => key(id(m))));
  const clean = links
    .filter((l) => key(l.from) !== key(l.to))
    .map((l) => ({ ...l, from: id(l.from), to: id(l.to) }));

  const edgesByPair = new Map<string, GraphEdge>();
  for (const l of clean) {
    const pair = `${key(l.from)}>${key(l.to)}`;
    const edge = edgesByPair.get(pair) ?? {
      from: l.from,
      to: l.to,
      links: [],
      delegation: false,
      relay: false,
      share: null,
    };
    edge.links.push(l);
    if (l.kind === "delegation") edge.delegation = true;
    else edge.relay = true;
    edgesByPair.set(pair, edge);
  }
  const edges = [...edgesByPair.values()];
  // how a wallet splits its own voice between its delegates: each edge's caps over the wallet's total
  const own = (e: GraphEdge) =>
    e.links.reduce(
      (sum, l) => (l.kind === "delegation" ? sum + (l.capPerQuest ?? 0n) : sum),
      0n,
    );
  const given = new Map<string, bigint>();
  for (const e of edges)
    given.set(key(e.from), (given.get(key(e.from)) ?? 0n) + own(e));
  for (const e of edges) {
    const total = given.get(key(e.from)) ?? 0n;
    // to the basis point: enough for a line's width and a percentage
    e.share =
      e.delegation && total > 0n
        ? Number((own(e) * 10_000n) / total) / 10_000
        : null;
  }
  const ids = [...spelling.values()];

  const incoming = new Map<string, string[]>();
  for (const e of edges)
    incoming.set(e.to, [...(incoming.get(e.to) ?? []), e.from]);

  // longest path from a wallet nobody delegates to; a link that closes a loop is not followed
  const layerOf = new Map<string, number>();
  const walking = new Set<string>();
  const layer = (n: string): number => {
    const known = layerOf.get(n);
    if (known !== undefined) return known;
    if (walking.has(n)) return -1;
    walking.add(n);
    let depth = 0;
    for (const source of incoming.get(n) ?? [])
      depth = Math.max(depth, layer(source) + 1);
    walking.delete(n);
    layerOf.set(n, depth);
    return depth;
  };
  ids.forEach(layer);
  const last = Math.max(0, ...layerOf.values());

  const owners = new Map<string, Set<string>>();
  for (const l of clean) {
    if (!l.owner || key(l.owner) === key(l.to)) continue;
    owners.set(l.to, (owners.get(l.to) ?? new Set()).add(id(l.owner)));
  }
  const out = new Map<string, Set<string>>();
  for (const e of edges)
    out.set(e.from, (out.get(e.from) ?? new Set()).add(e.to));

  const byLayer: string[][] = Array.from({ length: last + 1 }, () => []);
  for (const n of ids) byLayer[layerOf.get(n) ?? 0].push(n);
  const tallest = Math.max(1, ...byLayer.map((l) => l.length));
  const height = Math.max(MIN_HEIGHT, MARGIN * 2 + (tallest - 1) * ROW);
  const xOf = (l: number) =>
    last === 0 ? FIRST_X : FIRST_X + ((LAST_X - FIRST_X) * l) / last;

  // later columns first, by voices carried; then each earlier column follows the wallets it points at, to cross fewer lines
  const rank = new Map<string, number>();
  const y = new Map<string, number>();
  const place = (column: string[]) =>
    column.forEach((n, i) => {
      rank.set(n, i);
      y.set(
        n,
        column.length === 1
          ? height / 2
          : MARGIN + ((height - MARGIN * 2) * i) / (column.length - 1),
      );
    });
  for (let l = last; l >= 0; l--) {
    const column = byLayer[l];
    const pull = (n: string) => {
      const targets = [...(out.get(n) ?? [])].filter((t) => y.has(t));
      return targets.length
        ? targets.reduce((s, t) => s + (y.get(t) ?? 0), 0) / targets.length
        : null;
    };
    const pulls = new Map(column.map((n) => [n, pull(n)]));
    column.sort((a, b) => {
      const [pa, pb] = [pulls.get(a) ?? null, pulls.get(b) ?? null];
      if (pa !== null && pb !== null && pa !== pb) return pa - pb;
      // wallets that point at nobody go after those that do
      if ((pa === null) !== (pb === null)) return pa === null ? 1 : -1;
      const carried = (owners.get(b)?.size ?? 0) - (owners.get(a)?.size ?? 0);
      return carried !== 0 ? carried : key(a) < key(b) ? -1 : 1;
    });
    place(column);
  }

  const nodes: GraphNode[] = ids.map((n) => {
    const l = layerOf.get(n) ?? 0;
    const column = byLayer[l];
    // the first column bows out, as a crowd does; the others are straight
    const t =
      column.length > 1 ? (rank.get(n) ?? 0) / (column.length - 1) : 0.5;
    return {
      id: n,
      member: memberSet.has(key(n)),
      layer: l,
      x: xOf(l) + (l === 0 && last > 0 ? Math.sin(t * Math.PI) * 50 : 0),
      y: y.get(n) ?? height / 2,
      owners: [...(owners.get(n) ?? [])],
      out: out.get(n)?.size ?? 0,
    };
  });

  return {
    nodes,
    edges,
    columns: [
      ...byLayer.map((_, l) => ({ layer: l, x: xOf(l) })),
      { layer: last + 1, x: BALLOT_X },
    ],
    width: GRAPH_WIDTH,
    height,
    ballot: { x: BALLOT_X, y: height / 2 },
  };
}

/**
 * The links of one perspective: those that apply to every quest (their domain
 * is the collection), and, when a quest is given, also those signed for that
 * quest alone.
 */
export function linksFor<L extends Pick<GraphLink, "domainId">>(
  links: readonly L[],
  { collectionId, questId }: { collectionId: string; questId?: string | null },
): L[] {
  const wanted = new Set([
    collectionId.toLowerCase(),
    ...(questId ? [questId.toLowerCase()] : []),
  ]);
  return links.filter(
    (l) => l.domainId !== null && wanted.has(l.domainId.toLowerCase()),
  );
}
