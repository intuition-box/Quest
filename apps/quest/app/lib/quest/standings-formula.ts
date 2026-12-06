import { getAddress, isAddress } from 'viem'

/**
 * The winner split of a quest, as pure functions of its members' positions
 * (spec/plan/resolution.md): shared by the app's live standings
 * (`standings.ts`) and the resolution script, so both compute one formula.
 *
 * - Members: accounts with an (account, "is member of", "intuition.box") claim
 *   that a quest admin backs with a FOR stake.
 * - One member, 100% of the vote: each member's stakes on the quest's entries
 *   (FOR and AGAINST) are normalised to sum to 1, whatever the amounts. 1 TRUST
 *   over ten entries weighs the same as 1000 TRUST on one.
 * - Entry score = Σ over members of (FOR share − AGAINST share), floored at 0.
 * - The top 3 entries share the reward in proportion to their scores.
 */

export const WINNERS = 3

export type Price = { vaults: Array<{ current_share_price: string }> } | null
export type Pos = Array<{ account_id: string; shares: string }>

/** One entry's "best of" triple, with the members' positions on each side and each side's share price. */
export type StandingsTriple = {
  term_id: string
  subject: { term_id: string; label: string | null } | null
  term: Price
  counter_term: Price
  positions: Pos
  counter_positions: Pos
}

export type Standing = {
  /** the entry's "best of" triple */
  tripleId: string
  entryId: string
  label: string
  /** sum of member vote shares (one member = 1) */
  score: number
  /** same, before flooring at 0 (AGAINST can outweigh FOR) */
  net: number
  /** members who staked on this entry, either side */
  voters: number
  /** share of the reward, 0–1 (top 3 only) */
  split: number
  rank: number
  /** members' stakes on this entry, in wei, and how many members per side */
  memberFor: bigint
  memberAgainst: bigint
  membersFor: number
  membersAgainst: number
}

/** Value of a position (shares × share price), in wei. */
export const wei = (shares: string, price: Price) => {
  const p = price?.vaults[0]?.current_share_price
  return p ? (BigInt(shares) * BigInt(p)) / 10n ** 18n : 0n
}
/** Same, in TRUST as a float. */
const value = (shares: string, price: Price) => Number(wei(shares, price)) / 1e18

/** A membership claim as the indexer returns it: its subject account and the admins' positions on it. */
export type MembershipClaim = {
  subject: { data: string | null } | null
  positions: Array<{ account_id: string }>
}

/** Members: the subjects of claims an admin backs, once each, checksummed. */
export function membersOfClaims(claims: readonly MembershipClaim[]): string[] {
  return [
    ...new Set(
      claims
        .filter((t) => t.positions.length > 0 && t.subject?.data && isAddress(t.subject.data))
        // the filter above keeps only claims whose subject data is an address
        .map((t) => getAddress(t.subject!.data!)),
    ),
  ]
}

/** The split of a quest from its entries' member positions; `memberVoters` counts members with a stake. */
export function computeStandings(triples: readonly StandingsTriple[]): {
  standings: Standing[]
  memberVoters: number
} {
  // each member's total stake on this quest (FOR + AGAINST): their 100%
  const totals = new Map<string, number>()
  const add = (a: string, v: number) => totals.set(a, (totals.get(a) ?? 0) + v)
  for (const t of triples) {
    t.positions.forEach((p) => add(p.account_id, value(p.shares, t.term)))
    t.counter_positions.forEach((p) => add(p.account_id, value(p.shares, t.counter_term)))
  }
  const share = (a: string, v: number) => (totals.get(a) ? v / totals.get(a)! : 0)

  const scored = triples
    .map((t) => {
      const pro = t.positions.reduce((s, p) => s + share(p.account_id, value(p.shares, t.term)), 0)
      const con = t.counter_positions.reduce(
        (s, p) => s + share(p.account_id, value(p.shares, t.counter_term)),
        0,
      )
      return {
        tripleId: t.term_id,
        entryId: t.subject?.term_id ?? '',
        label: t.subject?.label ?? 'Untitled entry',
        score: Math.max(0, pro - con),
        net: pro - con,
        voters: new Set([...t.positions, ...t.counter_positions].map((p) => p.account_id)).size,
        memberFor: t.positions.reduce((s, p) => s + wei(p.shares, t.term), 0n),
        memberAgainst: t.counter_positions.reduce((s, p) => s + wei(p.shares, t.counter_term), 0n),
        membersFor: t.positions.length,
        membersAgainst: t.counter_positions.length,
      }
    })
    .sort((a, b) => b.score - a.score)

  const winners = scored.filter((s) => s.score > 0).slice(0, WINNERS)
  const winnersScore = winners.reduce((s, w) => s + w.score, 0)
  const standings: Standing[] = scored.map((s, i) => ({
    ...s,
    rank: i + 1,
    split: i < winners.length && winnersScore > 0 ? s.score / winnersScore : 0,
  }))

  return {
    standings,
    memberVoters: [...totals.entries()].filter(([, v]) => v > 0).length,
  }
}
