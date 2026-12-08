import { getAddress, isAddress, type Address } from 'viem'
import { z } from 'zod'

import type { GraphqlRequest } from '../quest/schedule'

/**
 * What other accounts say about a delegate, read from the Intuition graph
 * only (spec/brainstorm/delegate-picker-signals.md "Atlas signals"): who
 * trusts it, and who endorses or opposes its Governance skill. Atlas
 * (atlas.box) writes these attestations on the wallet's account atom, so a
 * delegate is matched by its address.
 *
 * Anyone can write these triples and one person can hold many wallets: every
 * count comes twice, from members and from everyone.
 */

/** Atlas's predicate atoms (`atlas/src/lib/attestations/definitions.ts`): the same ids on testnet 13579 and mainnet 1155. */
export const ATLAS = {
  trusts: '0x3a73f3b1613d166eea141a25a2adc70db9304ab3c4e90daecad05f86487c3ee9',
  skilledIn: '0xe332e7d663cda20970d2e9a9278b6a5be9575c0514379e8574aa61203c549103',
  /** The label of the skill atom, a pinned Thing whose id depends on its pin: matched by label, in any case. */
  governance: 'governance',
} as const

/** Triples read per signal; a delegate shown with more attestations than this is undercounted. */
const TRIPLE_LIMIT = 1000
/** Positions read per triple and side. */
const POSITION_LIMIT = 500

const ATLAS_SIGNALS = /* GraphQL */ `
  query DelegateAtlasSignals($delegates: [String!]!, $trusts: String!, $skilledIn: String!, $skill: String!, $limit: Int!, $positions: Int!) {
    trust: triples(where: { predicate_id: { _eq: $trusts }, object: { data: { _in: $delegates } } }, limit: $limit) {
      subject {
        type
        data
      }
      object {
        data
      }
      positions(where: { shares: { _gt: "0" } }, limit: $positions) {
        account_id
      }
    }
    skill: triples(
      where: { predicate_id: { _eq: $skilledIn }, subject: { data: { _in: $delegates } }, object: { label: { _ilike: $skill } } }
      limit: $limit
    ) {
      subject {
        data
      }
      positions(where: { shares: { _gt: "0" } }, limit: $positions) {
        account_id
      }
      counter_positions(where: { shares: { _gt: "0" } }, limit: $positions) {
        account_id
      }
    }
  }
`

const holders = z.array(z.object({ account_id: z.string() }))
const schema = z.object({
  trust: z.array(
    z.object({
      subject: z.object({ type: z.string().nullable(), data: z.string().nullable() }).nullable(),
      object: z.object({ data: z.string().nullable() }).nullable(),
      positions: holders,
    }),
  ),
  skill: z.array(
    z.object({
      subject: z.object({ data: z.string().nullable() }).nullable(),
      positions: holders,
      counter_positions: holders,
    }),
  ),
})
export type AtlasRows = z.infer<typeof schema>

/** A count from members (one per person, admin-backed) and from every account. */
export type Count = { members: number; all: number }

export type AtlasSignals = {
  /** Accounts that trust the delegate. */
  trust: Count
  /** Accounts that endorse, and that oppose, its Governance skill. */
  governance: { for: Count; against: Count }
}

const address = (value: string | null | undefined): Address | null => (value && isAddress(value, { strict: false }) ? getAddress(value) : null)

/**
 * The signals per delegate (checksummed address), from the indexer's rows.
 *
 * Trust: a triple `(attester, trusts, delegate)` counts for its attester only
 * when the attester itself holds a position on it: a stranger staking on
 * `(Max, trusts, Saulo)` does not make Max trust Saulo. On a triple whose
 * subject is no account (the shared `(I, trusts, delegate)`), every holder is
 * an attester. Self-trust is left out.
 *
 * Governance: the holders of `(delegate, is skilled in, Governance)` endorse,
 * the holders of its counter-triple oppose; the delegate's own position is
 * left out.
 */
export function countAtlasSignals(rows: AtlasRows, delegates: readonly Address[], isMember: (address: string) => boolean): Record<string, AtlasSignals> {
  const sets = new Map(
    delegates.map((d) => [getAddress(d), { trust: new Set<string>(), for: new Set<string>(), against: new Set<string>() }]),
  )
  const others = (list: z.infer<typeof holders>, delegate: Address) =>
    list.flatMap((p) => {
      const a = address(p.account_id)
      return a && a !== delegate ? [a] : []
    })
  for (const t of rows.trust) {
    const delegate = address(t.object?.data)
    const set = delegate && sets.get(delegate)
    if (!delegate || !set) continue
    const attester = t.subject?.type === 'Account' ? address(t.subject.data) : null
    for (const holder of others(t.positions, delegate)) {
      if (t.subject?.type === 'Account' && holder !== attester) continue
      set.trust.add(holder)
    }
  }
  for (const t of rows.skill) {
    const delegate = address(t.subject?.data)
    const set = delegate && sets.get(delegate)
    if (!delegate || !set) continue
    others(t.positions, delegate).forEach((a) => set.for.add(a))
    others(t.counter_positions, delegate).forEach((a) => set.against.add(a))
  }
  const count = (set: Set<string>): Count => ({ all: set.size, members: [...set].filter((a) => isMember(a)).length })
  return Object.fromEntries(
    [...sets].map(([delegate, s]) => [delegate, { trust: count(s.trust), governance: { for: count(s.for), against: count(s.against) } }]),
  )
}

/** One indexer request for every delegate shown. Account atoms hold the checksummed address; the lowercase form is asked for too. */
export async function readAtlasRows(gql: GraphqlRequest, delegates: readonly Address[]): Promise<AtlasRows> {
  const asked = [...new Set(delegates.flatMap((d) => [getAddress(d), d.toLowerCase()]))]
  return schema.parse(
    await gql(ATLAS_SIGNALS, {
      delegates: asked,
      trusts: ATLAS.trusts,
      skilledIn: ATLAS.skilledIn,
      skill: ATLAS.governance,
      limit: TRIPLE_LIMIT,
      positions: POSITION_LIMIT,
    }),
  )
}
