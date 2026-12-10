import { describe, expect, it } from "vitest";

import {
  buildDelegationGraph,
  linksFor,
  type GraphLink,
} from "./delegation-graph";

const A = "0x00000000000000000000000000000000000000A1";
const B = "0x00000000000000000000000000000000000000B2";
const C = "0x00000000000000000000000000000000000000C3";
const D = "0x00000000000000000000000000000000000000D4";
const link = (
  from: string,
  to: string,
  owner = from,
  kind: GraphLink["kind"] = "delegation",
): GraphLink => ({
  from,
  to,
  kind,
  owner,
  domainId: "0x01",
  capPerQuest: 1n,
  expiresAt: null,
  publishedAt: "2026-12-01T00:00:00Z",
});
const node = (g: ReturnType<typeof buildDelegationGraph>, id: string) =>
  g.nodes.find((n) => n.id === id)!;

describe("buildDelegationGraph", () => {
  it("puts each wallet one column after the furthest wallet handing it a voice", () => {
    // A → B → C (B relays A's voice), and A → C directly
    const g = buildDelegationGraph(
      [link(A, B), link(B, C, A, "relay"), link(A, C)],
      [A, B, C, D],
    );
    expect(node(g, A).layer).toBe(0);
    expect(node(g, B).layer).toBe(1);
    expect(node(g, C).layer).toBe(2);
    // a member with no delegation is still drawn, in the first column
    expect(node(g, D)).toMatchObject({
      layer: 0,
      member: true,
      out: 0,
      owners: [],
    });
    expect(g.columns).toHaveLength(4);
    expect(node(g, A).x).toBeLessThan(node(g, B).x);
    expect(node(g, B).x).toBeLessThan(node(g, C).x);
    expect(node(g, C).x).toBeLessThan(g.ballot.x);
  });

  it("gives each edge its share of what the wallet delegates of its own voice", () => {
    const capped = (to: string, cap: bigint) => ({
      ...link(A, to),
      capPerQuest: cap,
    });
    // A gives 72 to B, 20 to C, 8 to D; C relays A's voice to D
    const g = buildDelegationGraph(
      [capped(B, 72n), capped(C, 20n), capped(D, 8n), link(C, D, A, "relay")],
      [A],
    );
    const share = (from: string, to: string) =>
      g.edges.find((e) => e.from === from && e.to === to)!.share;
    expect(share(A, B)).toBe(0.72);
    expect(share(A, C)).toBe(0.2);
    expect(share(A, D)).toBe(0.08);
    // a relay alone is not the wallet's own voice: no share
    expect(share(C, D)).toBeNull();
    // a lone delegate holds the whole of it
    expect(buildDelegationGraph([link(A, B)], []).edges[0].share).toBe(1);
  });

  it("counts the distinct owners a wallet carries, relays included", () => {
    const g = buildDelegationGraph(
      [link(A, C), link(B, C), link(C, D, A, "relay"), link(C, D, B, "relay")],
      [A],
    );
    expect(node(g, C).owners.sort()).toEqual([A, B].sort());
    expect(node(g, D).owners.sort()).toEqual([A, B].sort());
    expect(node(g, A)).toMatchObject({ member: true, out: 1 });
    expect(node(g, C).member).toBe(false);
  });

  it("groups the links of a pair of wallets, and says which kinds it holds", () => {
    const g = buildDelegationGraph(
      [
        link(A, B),
        { ...link(A, B), domainId: "0x02" },
        link(B, C, A, "relay"),
        link(B, C),
      ],
      [],
    );
    expect(g.edges).toHaveLength(2);
    expect(g.edges.find((e) => e.to === B)).toMatchObject({
      delegation: true,
      relay: false,
    });
    expect(g.edges.find((e) => e.to === B)!.links).toHaveLength(2);
    expect(g.edges.find((e) => e.to === C)).toMatchObject({
      delegation: true,
      relay: true,
    });
  });

  it("survives a loop and a wallet written in two cases", () => {
    const g = buildDelegationGraph(
      [link(A, B), link(B, A), link(A.toLowerCase(), C)],
      [],
    );
    expect(g.nodes).toHaveLength(3);
    expect(
      g.nodes.every(
        (n) => Number.isFinite(n.x) && Number.isFinite(n.y) && n.layer >= 0,
      ),
    ).toBe(true);
  });

  it("ignores a link from a wallet to itself, and gives an empty graph a size", () => {
    const g = buildDelegationGraph([link(A, A)], []);
    expect(g.edges).toHaveLength(0);
    expect(g.height).toBeGreaterThan(0);
  });
});

describe("linksFor", () => {
  const every = { ...link(A, B), domainId: "0xC0" };
  const q1 = { ...link(A, C), domainId: "0xaa" };
  const q2 = { ...link(A, D), domainId: "0xBB" };
  const unknown = { ...link(B, C), domainId: null };

  it("keeps the links for every quest, and adds those of the quest asked for", () => {
    expect(
      linksFor([every, q1, q2, unknown], { collectionId: "0xc0" }),
    ).toEqual([every]);
    expect(
      linksFor([every, q1, q2, unknown], {
        collectionId: "0xc0",
        questId: "0xAA",
      }),
    ).toEqual([every, q1]);
  });
});
