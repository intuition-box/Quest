import { getAddress, isAddress, type Address } from "viem";
import { z } from "zod";

import type { GraphqlRequest } from "../quests/schedule";

/**
 * What other accounts say about a delegate, read from the Intuition graph
 * only (spec/brainstorm/delegate-picker-signals.md "Atlas signals"): who
 * trusts it, follows it, interacted or collaborates with it, and the skills
 * and tools it is said to have, each with who endorses or opposes it. Atlas
 * (atlas.box) writes these attestations on the wallet's account atom, so a
 * delegate is matched by its address.
 *
 * Read on both Intuition networks and merged, whatever network Quest votes
 * on (user, 2026-12-08): atlas.box has minted on each, and a wallet has the
 * same address on both. Only minted attestations are on the graph: atlas.box
 * also lists the ones still in its database.
 *
 * Anyone can write these triples and one person can hold many wallets: every
 * list of accounts says which of them are members.
 */

/** Atlas's predicate atoms (`atlas/src/lib/attestations/definitions.ts`): the same ids on testnet 13579 and mainnet 1155. */
export const ATLAS = {
  trusts: "0x3a73f3b1613d166eea141a25a2adc70db9304ab3c4e90daecad05f86487c3ee9",
  follows: "0xffd07650dc7ab341184362461ebf52144bf8bcac5a19ef714571de15f1319260",
  interactedWith:
    "0x6e4659631eae2d115a8d2a557a1705dead1b0d8e8987b5f7a0f567d8cc676b8a",
  collaboratesWith:
    "0x314e6d36910ee516b9fc5f20470b0bca0e36137f5dbcb38e30356fc5396cccdc",
  skilledIn:
    "0xe332e7d663cda20970d2e9a9278b6a5be9575c0514379e8574aa61203c549103",
  uses: "0x5c0bde1cc696456c0268248c4656acdf9621fdb39e605bc99b0a83dc8ff6e800",
  /** The label of the skill that matters most here, listed first: matched by label, in any case. */
  governance: "governance",
} as const;

/** What one account says of another, in the order shown. */
export const RELATIONS = [
  "trust",
  "follow",
  "interacted",
  "collaborates",
] as const;
export type Relation = (typeof RELATIONS)[number];
const RELATION_OF: Record<string, Relation> = {
  [ATLAS.trusts]: "trust",
  [ATLAS.follows]: "follow",
  [ATLAS.interactedWith]: "interacted",
  [ATLAS.collaboratesWith]: "collaborates",
};
const ATTRIBUTE_OF: Record<string, "skills" | "tools"> = {
  [ATLAS.skilledIn]: "skills",
  [ATLAS.uses]: "tools",
};

/** Triples the indexer returns per request and kind, whatever limit is asked (seen on both networks, 2026-12-08). */
const PAGE = 250;
/** Pages read at most per kind: past it, the delegates shown are undercounted. */
const MAX_PAGES = 16;
/** Positions read per triple and side. */
const POSITION_LIMIT = 500;

const ATLAS_SIGNALS = /* GraphQL */ `
  query DelegateAtlasSignals(
    $delegates: [String!]!
    $relations: [String!]!
    $attributes: [String!]!
    $limit: Int!
    $offset: Int!
    $positions: Int!
  ) {
    relations: triples(
      where: {
        predicate_id: { _in: $relations }
        object: { data: { _in: $delegates } }
      }
      order_by: [{ term_id: asc }]
      limit: $limit
      offset: $offset
    ) {
      predicate_id
      subject {
        type
        data
      }
      object {
        data
      }
      positions(where: { shares: { _gt: "0" } }, limit: $positions) {
        account_id
        account {
          label
        }
      }
    }
    attributes: triples(
      where: {
        predicate_id: { _in: $attributes }
        subject: { data: { _in: $delegates } }
      }
      order_by: [{ term_id: asc }]
      limit: $limit
      offset: $offset
    ) {
      predicate_id
      subject {
        data
      }
      object {
        label
      }
      positions(where: { shares: { _gt: "0" } }, limit: $positions) {
        account_id
        account {
          label
        }
      }
      counter_positions(where: { shares: { _gt: "0" } }, limit: $positions) {
        account_id
        account {
          label
        }
      }
    }
  }
`;

const holders = z.array(
  z.object({
    account_id: z.string(),
    account: z.object({ label: z.string().nullable() }).nullish(),
  }),
);
const schema = z.object({
  relations: z.array(
    z.object({
      predicate_id: z.string(),
      subject: z
        .object({ type: z.string().nullable(), data: z.string().nullable() })
        .nullable(),
      object: z.object({ data: z.string().nullable() }).nullable(),
      positions: holders,
    }),
  ),
  attributes: z.array(
    z.object({
      predicate_id: z.string(),
      subject: z.object({ data: z.string().nullable() }).nullable(),
      object: z.object({ label: z.string().nullable() }).nullable(),
      positions: holders,
      counter_positions: holders,
    }),
  ),
});
export type AtlasRows = z.infer<typeof schema>;

/** The accounts behind a signal, members first, and which of them are members (one per person, admin-backed). */
export type Who = { accounts: Address[]; members: Address[] };

/** A skill or a tool the delegate is said to have. */
export type Attribute = {
  label: string;
  /** Accounts that endorse it, and that oppose it; the delegate itself is in neither. */
  for: Who;
  against: Who;
  /** The delegate holds the claim itself. */
  claimed: boolean;
};

export type AtlasSignals = Record<Relation, Who> & {
  /** Most endorsed first, Governance before all. */
  skills: Attribute[];
  tools: Attribute[];
};

const address = (value: string | null | undefined): Address | null =>
  value && isAddress(value, { strict: false }) ? getAddress(value) : null;

/**
 * The signals per delegate (checksummed address), from the indexer's rows.
 *
 * Relations (trust, follow, interacted with, collaborates with): a triple
 * `(attester, predicate, delegate)` counts for its attester only when the
 * attester itself holds a position on it: a stranger staking on
 * `(Max, trusts, Saulo)` does not make Max trust Saulo. On a triple whose
 * subject is no account (the shared `(I, follows, delegate)`), every holder
 * is an attester. The delegate's own position is left out.
 *
 * Skills and tools: the holders of `(delegate, is skilled in, X)` or
 * `(delegate, uses, X)` endorse, the holders of its counter-triple oppose.
 * The delegate's own position is not an endorsement: it marks the claim as
 * its own. Two atoms with the same label are one attribute.
 */
export function countAtlasSignals(
  rows: AtlasRows,
  delegates: readonly Address[],
  isMember: (address: string) => boolean,
): Record<string, AtlasSignals> {
  type Sets = {
    for: Set<Address>;
    against: Set<Address>;
    claimed: boolean;
    label: string;
  };
  const empty = () => ({
    relations: Object.fromEntries(
      RELATIONS.map((r) => [r, new Set<Address>()]),
    ) as Record<Relation, Set<Address>>,
    skills: new Map<string, Sets>(),
    tools: new Map<string, Sets>(),
  });
  const sets = new Map(delegates.map((d) => [getAddress(d), empty()]));
  const accounts = (list: z.infer<typeof holders>) =>
    list.flatMap((p) => address(p.account_id) ?? []);

  for (const t of rows.relations) {
    const relation = RELATION_OF[t.predicate_id.toLowerCase()];
    const delegate = address(t.object?.data);
    const set = delegate && sets.get(delegate);
    if (!relation || !delegate || !set) continue;
    const attester =
      t.subject?.type === "Account" ? address(t.subject.data) : null;
    for (const holder of accounts(t.positions)) {
      if (
        holder === delegate ||
        (t.subject?.type === "Account" && holder !== attester)
      )
        continue;
      set.relations[relation].add(holder);
    }
  }
  for (const t of rows.attributes) {
    const kind = ATTRIBUTE_OF[t.predicate_id.toLowerCase()];
    const delegate = address(t.subject?.data);
    const set = delegate && sets.get(delegate);
    const label = t.object?.label?.trim();
    if (!kind || !delegate || !set || !label) continue;
    const key = label.toLowerCase();
    const entry = set[kind].get(key) ?? {
      for: new Set<Address>(),
      against: new Set<Address>(),
      claimed: false,
      label,
    };
    for (const holder of accounts(t.positions)) {
      if (holder === delegate) entry.claimed = true;
      else entry.for.add(holder);
    }
    for (const holder of accounts(t.counter_positions))
      if (holder !== delegate) entry.against.add(holder);
    set[kind].set(key, entry);
  }

  const who = (set: Set<Address>): Who => {
    const members = [...set].filter((a) => isMember(a)).sort();
    return {
      accounts: [...members, ...[...set].filter((a) => !isMember(a)).sort()],
      members,
    };
  };
  const listed = (map: Map<string, Sets>): Attribute[] =>
    [...map.values()]
      // an attribute nobody holds any more says nothing
      .filter((e) => e.claimed || e.for.size + e.against.size > 0)
      .map((e) => ({
        label: e.label,
        for: who(e.for),
        against: who(e.against),
        claimed: e.claimed,
      }))
      .sort(
        (a, b) =>
          Number(b.label.toLowerCase() === ATLAS.governance) -
            Number(a.label.toLowerCase() === ATLAS.governance) ||
          b.for.accounts.length - a.for.accounts.length ||
          a.label.localeCompare(b.label),
      );
  return Object.fromEntries(
    [...sets].map(([delegate, s]) => [
      delegate,
      {
        ...(Object.fromEntries(
          RELATIONS.map((r) => [r, who(s.relations[r])]),
        ) as Record<Relation, Who>),
        skills: listed(s.skills),
        tools: listed(s.tools),
      },
    ]),
  );
}

/**
 * The label the indexer gives each account holding one of these attestations
 * (checksummed address): its name on the network they were read from. The
 * caller keeps the ones that are names.
 */
export function atlasLabels(rows: AtlasRows): Record<string, string> {
  const labels: Record<string, string> = {};
  const lists = [
    ...rows.relations.map((t) => t.positions),
    ...rows.attributes.flatMap((t) => [t.positions, t.counter_positions]),
  ];
  for (const list of lists) {
    for (const p of list) {
      const a = address(p.account_id);
      if (a && p.account?.label) labels[a] = p.account.label;
    }
  }
  return labels;
}

/**
 * Every attestation on the delegates shown, read page after page: the indexer
 * returns 250 triples per kind at most. Account atoms hold the checksummed
 * address; the lowercase form is asked for too.
 */
export async function readAtlasRows(
  gql: GraphqlRequest,
  delegates: readonly Address[],
): Promise<AtlasRows> {
  const asked = [
    ...new Set(delegates.flatMap((d) => [getAddress(d), d.toLowerCase()])),
  ];
  const rows: AtlasRows = { relations: [], attributes: [] };
  for (let page = 0; page < MAX_PAGES; page++) {
    const read = schema.parse(
      await gql(ATLAS_SIGNALS, {
        delegates: asked,
        relations: Object.keys(RELATION_OF),
        attributes: Object.keys(ATTRIBUTE_OF),
        limit: PAGE,
        offset: page * PAGE,
        positions: POSITION_LIMIT,
      }),
    );
    rows.relations.push(...read.relations);
    rows.attributes.push(...read.attributes);
    if (read.relations.length < PAGE && read.attributes.length < PAGE) break;
  }
  return rows;
}

const ATLAS_ACCOUNTS = /* GraphQL */ `
  query AtlasAccounts(
    $relations: [String!]!
    $attributes: [String!]!
    $limit: Int!
    $offset: Int!
  ) {
    relations: triples(
      where: {
        predicate_id: { _in: $relations }
        object: { type: { _eq: "Account" } }
        positions: { shares: { _gt: "0" } }
      }
      order_by: [{ term_id: asc }]
      limit: $limit
      offset: $offset
    ) {
      object {
        data
        label
      }
      positions_aggregate(where: { shares: { _gt: "0" } }) {
        aggregate {
          count
        }
      }
    }
    attributes: triples(
      where: {
        predicate_id: { _in: $attributes }
        subject: { type: { _eq: "Account" } }
        positions: { shares: { _gt: "0" } }
      }
      order_by: [{ term_id: asc }]
      limit: $limit
      offset: $offset
    ) {
      subject {
        data
        label
      }
    }
  }
`;
const atom = z
  .object({ data: z.string().nullable(), label: z.string().nullable() })
  .nullable();
const accountsSchema = z.object({
  relations: z.array(
    z.object({
      object: atom,
      positions_aggregate: z.object({
        aggregate: z.object({ count: z.number() }).nullable(),
      }),
    }),
  ),
  attributes: z.array(z.object({ subject: atom })),
});

/** An account Atlas's attestations are about: how many relations others hold on it, how many skills and tools it is given. */
export type AtlasAccount = {
  account: Address;
  label: string | null;
  attestations: number;
};

/**
 * Every account with an Atlas attestation on one network (user, 2026-12-08:
 * the onboarding offers Atlas's people as delegates). Atlas keeps its member
 * list in its own database, not on the graph, so a held attestation stands
 * for it: trust, interacted with, collaborates with, a skill or a tool.
 * "Follow" is left out of the test: all of Intuition uses that claim (859
 * accounts followed on mainnet against 89 with another attestation, about
 * Atlas's size, 2026-12-08). Most attested first, ties by address.
 */
export async function readAtlasAccounts(
  gql: GraphqlRequest,
): Promise<AtlasAccount[]> {
  const found = new Map<Address, AtlasAccount>();
  const add = (a: z.infer<typeof atom>, count: number) => {
    const account = address(a?.data);
    if (!account) return;
    const known = found.get(account) ?? {
      account,
      label: a?.label ?? null,
      attestations: 0,
    };
    found.set(account, { ...known, attestations: known.attestations + count });
  };
  for (let page = 0; page < MAX_PAGES; page++) {
    const read = accountsSchema.parse(
      await gql(ATLAS_ACCOUNTS, {
        relations: Object.keys(RELATION_OF).filter(
          (id) => id !== ATLAS.follows,
        ),
        attributes: Object.keys(ATTRIBUTE_OF),
        limit: PAGE,
        offset: page * PAGE,
      }),
    );
    for (const t of read.relations)
      add(t.object, t.positions_aggregate.aggregate?.count ?? 0);
    for (const t of read.attributes) add(t.subject, 1);
    if (read.relations.length < PAGE && read.attributes.length < PAGE) break;
  }
  return [...found.values()].sort(
    (a, b) =>
      b.attestations - a.attestations ||
      a.account.toLowerCase().localeCompare(b.account.toLowerCase()),
  );
}
