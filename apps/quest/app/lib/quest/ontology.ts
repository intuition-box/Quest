import { useCallback, useRef } from 'react'

import {
  BEST_OF,
  META,
  QUEST_ADMINS,
  QUEST_COLLECTION,
} from '@consts/general'
import { findCanonicalAtomByLabel } from '@lib/intuition/atoms'
import { useMultivault } from '@lib/intuition/multivault'
import type { SubjectTriple } from '@lib/intuition/queries'
import { hashDataToIPFS, type PinnableThing } from '@lib/utils/ipfs-utils'
import { useQuery } from '@tanstack/react-query'
import type { Hex } from 'viem'

/**
 * Intuition.box Quest ontology (see spec/plan/quest-ontology.md):
 *
 *   (entry, "best of", quest)                   anyone, while the quest is live
 *   (quest, "best of", "Intuition.box Quest")   anyone: a quest proposal
 *   (quest, starts_on | ends_on, <YYYY-MM-DD>)  admins: the schedule
 *   (quest, total cash prize, <amount ticker>)  admins: the reward
 *
 * The winner split is not stored: it comes from member votes (standings.ts).
 *
 * Quests and entries are schema.org Things with a `url` (brief / deliverable).
 */

// ------------------------------------------------------------------ reads

const isAdmin = (address: string) => QUEST_ADMINS.includes(address.toLowerCase())

if (QUEST_ADMINS.length === 0 && typeof window !== 'undefined') {
  console.warn(
    '[quest] VITE_QUEST_ADMINS is empty: no quest can be scheduled, every quest shows as a proposal',
  )
}

/** The quest's schedule / reward triples created by an admin. */
export const adminMeta = (triples: SubjectTriple[] | null | undefined) =>
  (triples ?? []).filter((t) => isAdmin(t.creator_id))

/** Object label of the first admin triple with this predicate label. */
export const adminMetaValue = (
  triples: SubjectTriple[] | null | undefined,
  predicateLabel: string,
): string | undefined =>
  adminMeta(triples).find((t) => t.predicate?.label === predicateLabel)?.object
    ?.label ?? undefined

/** Term id of an atom by label (null until someone creates it). */
export function useAtomIdByLabel(label: string) {
  return useQuery({
    queryKey: ['atom-by-label', label],
    queryFn: async () => (await findCanonicalAtomByLabel(label))?.term_id ?? null,
    staleTime: 5 * 60_000,
  })
}

// ------------------------------------------------------------------ writes

export type ThingInput = Required<Pick<PinnableThing, 'name' | 'url'>> &
  Pick<PinnableThing, 'description' | 'image'>

const pin = async (thing: PinnableThing) => (await hashDataToIPFS(thing)).ipfsHash

/** URI of the canonical atom for a label: the existing one, or a newly pinned Thing. */
async function labelUri(label: string): Promise<{ id?: Hex; uri?: string }> {
  const atom = await findCanonicalAtomByLabel(label)
  if (atom) return { id: atom.term_id as Hex }
  return { uri: await pin({ name: label }) }
}

export function useQuestWrites() {
  const mv = useMultivault()
  // last transaction sent, so callers can wait for the indexer to have it
  const lastHash = useRef<Hex | undefined>(undefined)
  const ensureAtoms = useCallback(
    async (uris: string[]) => {
      const r = await mv.ensureAtoms(uris)
      if (r.hash) lastHash.current = r.hash
      return r
    },
    [mv.ensureAtoms],
  )
  const ensureTriples = useCallback(
    async (...args: Parameters<typeof mv.ensureTriples>) => {
      const r = await mv.ensureTriples(...args)
      if (r.hash) lastHash.current = r.hash
      return r
    },
    [mv.ensureTriples],
  )

  /**
   * Resolves labels and pinned things to atom ids, creating every missing atom
   * in one transaction. Returns the ids in input order.
   */
  const atomIds = useCallback(
    async (items: Array<{ label: string } | { thing: PinnableThing }>) => {
      const resolved: Array<{ id?: Hex; uri?: string }> = await Promise.all(
        items.map(async (item) =>
          'label' in item ? labelUri(item.label) : { uri: await pin(item.thing) },
        ),
      )
      const uris = resolved.filter((r) => r.uri).map((r) => r.uri!)
      const { ids } = uris.length ? await ensureAtoms(uris) : { ids: [] as Hex[] }
      let next = 0
      return resolved.map((r) => r.id ?? ids[next++])
    },
    [ensureAtoms],
  )

  /** Anyone: pins the quest and claims (quest, best of, Intuition.box Quest). */
  const proposeQuest = useCallback(
    async (quest: ThingInput) => {
      const [questId, bestOf, collection] = await atomIds([
        { thing: quest },
        { label: BEST_OF },
        { label: QUEST_COLLECTION },
      ])
      await ensureTriples([
        { subjectId: questId, predicateId: bestOf, objectId: collection },
      ])
      return questId
    },
    [atomIds, ensureTriples],
  )

  /** Anyone: pins the entry and claims (entry, best of, quest). */
  const submitEntry = useCallback(
    async (questId: Hex, entry: ThingInput) => {
      const [entryId, bestOf] = await atomIds([
        { thing: entry },
        { label: BEST_OF },
      ])
      const { ids } = await ensureTriples([
        { subjectId: entryId, predicateId: bestOf, objectId: questId },
      ])
      return ids[0]
    },
    [atomIds, ensureTriples],
  )

  /**
   * Admins: schedule + reward claims on a quest.
   * Two transactions at most: the missing atoms, then the missing triples.
   */
  const scheduleQuest = useCallback(
    async (
      questId: Hex,
      s: { start: string; end: string; total: number; ticker: string },
    ) => {
      const money = (n: number) => `${n} ${s.ticker}`
      const pairs: Array<[string, string]> = [
        [META.startsOn, s.start],
        [META.endsOn, s.end],
        [META.reward, money(s.total)],
      ]
      const ids = await atomIds(pairs.flatMap(([p, o]) => [{ label: p }, { label: o }]))
      await ensureTriples(
        pairs.map((_, i) => ({
          subjectId: questId,
          predicateId: ids[2 * i],
          objectId: ids[2 * i + 1],
        })),
      )
    },
    [atomIds, ensureTriples],
  )

  return { proposeQuest, submitEntry, scheduleQuest, lastHash: () => lastHash.current }
}
