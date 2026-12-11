import { getAddress, isAddress, type Address, type Hex } from "viem";
import { z } from "zod";

import type { GraphqlRequest } from "../quests/schedule";

/**
 * Participation (CONTEXT.md): the number of distinct quests an account holds
 * a vote on, FOR or AGAINST an entry `(entry, best of, quest)` of a quest in
 * the collection (spec/CONTEXT.md, ADR 0013). It ranks the delegate
 * suggestions after the approved members.
 *
 * Quests are matched by term_id, never by label (ADR 0013): anyone can create
 * an atom labelled `best of`, so a label filter would count look-alike quests.
 */

/** The term ids a quest is built from, as the enforcer's manifest holds them (ADR 0014). */
export type QuestTermIds = { bestOfId: Hex; collectionId: Hex };

export type Participant = {
  account: Address;
  label: string | null;
  quests: number;
};

/** Positions read at most, newest first; older ones are not counted past it. */
const POSITION_LIMIT = 1000;

const QUEST_POSITIONS = /* GraphQL */ `
  query QuestParticipation($where: positions_bool_exp!, $limit: Int!) {
    positions(where: $where, order_by: [{ created_at: desc }], limit: $limit) {
      account_id
      account {
        label
      }
      term {
        triple {
          object_id
        }
      }
    }
  }
`;

const positionsSchema = z.object({
  positions: z.array(
    z.object({
      account_id: z
        .string()
        .refine((v) => isAddress(v, { strict: false }), "not an address"),
      account: z.object({ label: z.string().nullable() }).nullable(),
      term: z
        .object({ triple: z.object({ object_id: z.string() }).nullable() })
        .nullable(),
    }),
  ),
});

/** Held positions on the entries of a quest in the collection, FOR (triple) and AGAINST (counter-triple) alike. */
const entryPositions = ({ bestOfId, collectionId }: QuestTermIds) => ({
  shares: { _gt: "0" },
  term: {
    triple: {
      predicate_id: { _eq: bestOfId.toLowerCase() },
      object: {
        as_subject_triples: {
          predicate_id: { _eq: bestOfId.toLowerCase() },
          object_id: { _eq: collectionId.toLowerCase() },
        },
      },
    },
  },
});

async function readParticipation(
  gql: GraphqlRequest,
  where: Record<string, unknown>,
): Promise<Participant[]> {
  const { positions } = positionsSchema.parse(
    await gql(QUEST_POSITIONS, { where, limit: POSITION_LIMIT }),
  );
  const byAccount = new Map<
    Address,
    { label: string | null; quests: Set<string> }
  >();
  for (const p of positions) {
    const quest = p.term?.triple?.object_id;
    if (!quest) continue;
    const account = getAddress(p.account_id);
    const entry = byAccount.get(account) ?? {
      label: p.account?.label ?? null,
      quests: new Set<string>(),
    };
    entry.quests.add(quest.toLowerCase());
    byAccount.set(account, entry);
  }
  return [...byAccount.entries()]
    .map(([account, { label, quests }]) => ({
      account,
      label,
      quests: quests.size,
    }))
    .sort(
      (a, b) =>
        b.quests - a.quests ||
        a.account.toLowerCase().localeCompare(b.account.toLowerCase()),
    );
}

/** Every account that voted on a quest, most quests first, ties by address; `exclude` is the owner asking. */
export async function participationSuggestions(
  gql: GraphqlRequest,
  ids: QuestTermIds,
  { exclude }: { exclude?: Address } = {},
): Promise<Participant[]> {
  const ranked = await readParticipation(gql, entryPositions(ids));
  return exclude
    ? ranked.filter((p) => p.account !== getAddress(exclude))
    : ranked;
}

/** The number of distinct quests `wallet` voted on. */
export async function participationOf(
  gql: GraphqlRequest,
  ids: QuestTermIds,
  wallet: Address,
): Promise<number> {
  const [own] = await readParticipation(gql, {
    ...entryPositions(ids),
    account_id: { _eq: getAddress(wallet) },
  });
  return own?.quests ?? 0;
}

export type DelegateSuggestion = Participant & { member: boolean };

const byParticipation = (a: Participant, b: Participant) =>
  b.quests - a.quests ||
  a.account.toLowerCase().localeCompare(b.account.toLowerCase());

/**
 * The delegates the app suggests (ADR 0013): every
 * approved member first (`useQuestMembers`), then the other accounts that
 * voted, each group by participation; the owner asking is left out. Search
 * still accepts any address, outside this list.
 */
export function delegateSuggestions({
  members,
  participants,
  exclude,
}: {
  members: readonly Address[];
  participants: readonly Participant[];
  exclude?: Address;
}): DelegateSuggestion[] {
  const excluded = exclude ? getAddress(exclude) : null;
  const known = new Map(participants.map((p) => [getAddress(p.account), p]));
  const memberSet = new Set(members.map((m) => getAddress(m)));
  const fromMembers = [...memberSet]
    .map((account) => ({
      ...(known.get(account) ?? { label: null, quests: 0 }),
      account,
    }))
    .sort(byParticipation);
  const others = [...known.entries()]
    .filter(([account]) => !memberSet.has(account))
    .map(([account, p]) => ({ ...p, account }))
    .sort(byParticipation);
  return [
    ...fromMembers.map((p) => ({ ...p, member: true })),
    ...others.map((p) => ({ ...p, member: false })),
  ].filter((s) => s.account !== excluded);
}
