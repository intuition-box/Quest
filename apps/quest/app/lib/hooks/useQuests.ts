import { useMemo } from 'react'

import {
  BEST_OF,
  META,
  QUEST_COLLECTION,
  QUEST_DURATION_DAYS,
} from '@consts/general'
import { adminMetaValue } from '@lib/quest/ontology'
import {
  GET_ATOM,
  GET_TRIPLES_DETAILED,
  useCurveId,
  useIntuitionQuery,
  type GetAtomData,
  type GetAtomVars,
  type GetTriplesDetailedData,
  type GetTriplesDetailedVars,
} from '@lib/intuition'
import { useQueries, useQuery } from '@tanstack/react-query'

/** `proposed`: no admin has scheduled it yet. */
export type QuestStatus = 'proposed' | 'upcoming' | 'ongoing' | 'past'

export interface Quest {
  /** quest atom bytes32 term_id (route param `$id`) */
  id: string
  title: string
  description: string
  tags: string[]
  /** e.g. "250 USDC", from the quest's "total cash prize" claim */
  reward: string
  imgSrc: string
  startDate: string
  endDate: string
  /** the brief: the quest atom's `url` */
  briefUrl?: string
  status: QuestStatus
  createdAt: string
}

/** Schema.org Thing JSON pinned to IPFS for a quest atom. */
export type QuestIpfsData = {
  name?: string
  description?: string
  image?: string
  url?: string
}

/** Shown when a quest atom has no image: the intuition.box mark. */
const DEFAULT_IMAGE = '/brand/icon-dark.svg'

const IPFS_GATEWAY =
  (import.meta.env?.VITE_IPFS_GATEWAY as string | undefined) || 'gateway.pinata.cloud'

/** ipfs://… → https gateway URL; other strings are returned unchanged. */
export const ipfsToGatewayUrl = (url?: string | null): string | undefined => {
  if (!url) return undefined
  if (!url.startsWith('ipfs://')) return url
  return `https://${IPFS_GATEWAY}/ipfs/${url.replace('ipfs://', '')}`
}

export const isTermId = (id?: string | null): id is string =>
  !!id && /^0x[0-9a-fA-F]{64}$/.test(id)

async function fetchIpfsJson(
  data: string | null | undefined,
): Promise<QuestIpfsData | null> {
  if (!data?.startsWith('ipfs://')) return null
  const res = await fetch(ipfsToGatewayUrl(data)!)
  if (!res.ok) throw new Error(`IPFS HTTP ${res.status}`)
  return (await res.json()) as QuestIpfsData
}

const ipfsQueryOptions = (data: string | null | undefined) => ({
  queryKey: ['ipfs-json', data],
  queryFn: () => fetchIpfsJson(data),
  enabled: !!data?.startsWith('ipfs://'),
  staleTime: Infinity,
  retry: 1,
})

/** "2026-11-30" → that day at local midnight (not UTC); other formats as Date parses them. */
const parseDay = (label?: string) => {
  if (!label) return null
  const m = label.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  const d = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(label)
  return Number.isNaN(d.getTime()) ? null : d
}

/**
 * Status from the admin schedule. Dates are whole days in the visitor's
 * timezone: a quest from the 30th to the 6th starts at midnight on the 30th and
 * closes at the end of the 6th (`end` is that last instant).
 */
export function questSchedule(
  meta: Parameters<typeof adminMetaValue>[0],
  now = new Date(),
) {
  const start = parseDay(adminMetaValue(meta, META.startsOn))
  if (!start) {
    return { status: 'proposed' as QuestStatus, start: undefined, end: undefined }
  }
  const lastDay =
    parseDay(adminMetaValue(meta, META.endsOn)) ??
    new Date(start.getFullYear(), start.getMonth(), start.getDate() + QUEST_DURATION_DAYS - 1)
  const end = new Date(lastDay.getFullYear(), lastDay.getMonth(), lastDay.getDate() + 1, 0, 0, 0, -1)
  const status: QuestStatus = now < start ? 'upcoming' : now <= end ? 'ongoing' : 'past'
  return { status, start, end }
}

/**
 * Every quest: triples `(quest, "best of", "Intuition.box Quest")`, from anyone.
 * Schedule and reward come from admin-created triples only (see ontology.ts).
 */
export function useQuests(options: { enabled?: boolean } = {}) {
  const curveId = useCurveId()
  const enabled = options.enabled ?? true

  const {
    data: triplesData,
    isLoading,
    error,
  } = useIntuitionQuery<GetTriplesDetailedData, GetTriplesDetailedVars>(
    ['quests'],
    GET_TRIPLES_DETAILED,
    {
      where: {
        predicate: { label: { _eq: BEST_OF } },
        object: { label: { _eq: QUEST_COLLECTION } },
      },
      limit: 200,
      orderBy: [{ created_at: 'desc' }],
      curveId,
    },
    { enabled, live: true },
  )

  // Several "best of" atoms could exist: one quest per subject.
  const triples = useMemo(() => {
    const seen = new Set<string>()
    return (triplesData?.triples ?? []).filter((t) => {
      if (!t.subject || seen.has(t.subject.term_id)) return false
      seen.add(t.subject.term_id)
      return true
    })
  }, [triplesData])

  // Description and brief URL are not indexed: fetch each quest's IPFS JSON.
  const ipfsResults = useQueries({
    queries: triples.map((t) => ipfsQueryOptions(t.subject?.data)),
  })

  const quests: Quest[] = triples.map((triple, i) => {
    const subject = triple.subject!
    const ipfs = ipfsResults[i]?.data ?? null
    const meta = subject.as_subject_triples
    const schedule = questSchedule(meta)

    return {
      id: subject.term_id,
      title: subject.label || ipfs?.name || 'Unnamed quest',
      description: ipfs?.description || '',
      tags: [],
      // object label is already "<amount> <ticker>"
      reward: adminMetaValue(meta, META.reward) || '',
      imgSrc:
        ipfsToGatewayUrl(subject.image) ||
        ipfsToGatewayUrl(ipfs?.image) ||
        DEFAULT_IMAGE,
      startDate: schedule.start?.toISOString() ?? '',
      endDate: schedule.end?.toISOString() ?? '',
      briefUrl: ipfs?.url || undefined,
      status: schedule.status,
      createdAt: triple.created_at,
    }
  })

  return { quests, isLoading, error }
}

/** One quest atom (by bytes32 term_id) + its IPFS JSON (description). */
export function useQuestAtom(termId: string | undefined) {
  const curveId = useCurveId()
  const valid = isTermId(termId)

  const atomQuery = useIntuitionQuery<GetAtomData, GetAtomVars>(
    ['quest-atom'],
    GET_ATOM,
    { termId: termId ?? '', curveId },
    { enabled: valid },
  )
  const atom = atomQuery.data?.atom ?? null
  const ipfsQuery = useQuery(ipfsQueryOptions(atom?.data))

  return {
    atom,
    ipfs: ipfsQuery.data ?? null,
    isLoading: valid && atomQuery.isLoading,
    isLoadingIpfs: ipfsQuery.isLoading && ipfsQuery.fetchStatus !== 'idle',
    error: !valid
      ? new Error(`Invalid quest id: ${termId ?? '(none)'}`)
      : atomQuery.error,
    notFound: valid && atomQuery.isSuccess && !atom,
  }
}
