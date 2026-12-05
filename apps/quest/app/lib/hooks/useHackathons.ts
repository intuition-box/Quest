import { useMemo } from 'react'

import { BUILDPROOF_HACKATHON_TAG, TAG_PREDICATE_LABEL } from '@consts/general'
import {
  GET_ATOM,
  GET_TRIPLES_DETAILED,
  useCurveId,
  useIntuitionQuery,
  type GetAtomData,
  type GetAtomVars,
  type GetTriplesDetailedData,
  type GetTriplesDetailedVars,
  type SubjectTriple,
} from '@lib/intuition'
import { useQueries, useQuery } from '@tanstack/react-query'
import { getAddress, isAddress } from 'viem'

type HackathonStatus = 'past' | 'upcoming' | 'ongoing'

export interface Hackathon {
  /** hackathon atom bytes32 term_id (route param `$id`) */
  id: string
  title: string
  description: string
  tags: string[]
  cashPrize: string
  imgSrc: string
  startDate: string
  endDate: string
  winners?: string[]
  isLiked: boolean
  status: HackathonStatus
}

/** Schema.org Thing JSON pinned to IPFS for a hackathon atom. */
export type HackathonIpfsData = {
  name?: string
  description?: string
  image?: string
}

const DEFAULT_IMAGE =
  'https://avatars.githubusercontent.com/u/186075312?s=200&v=4'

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

/** Object label of the hackathon's outgoing triple with the given predicate label. */
export const metaValue = (
  triples: SubjectTriple[] | null | undefined,
  predicateLabel: string,
): string | undefined =>
  triples?.find((t) => t.predicate?.label === predicateLabel)?.object?.label ??
  undefined

async function fetchIpfsJson(
  data: string | null | undefined,
): Promise<HackathonIpfsData | null> {
  if (!data?.startsWith('ipfs://')) return null
  const res = await fetch(ipfsToGatewayUrl(data)!)
  if (!res.ok) throw new Error(`IPFS HTTP ${res.status}`)
  return (await res.json()) as HackathonIpfsData
}

const ipfsQueryOptions = (data: string | null | undefined) => ({
  queryKey: ['ipfs-json', data],
  queryFn: () => fetchIpfsJson(data),
  enabled: !!data?.startsWith('ipfs://'),
  staleTime: Infinity,
  retry: 1,
})

/**
 * Hackathons listed on BuildProof: triples `(hackathon, "has tag", BUILDPROOF_HACKATHON_TAG)`.
 *
 * `adminAddresses`: when non-empty, only tag triples created by these accounts are
 * listed (checksummed for V2 `creator_id`). When empty (admin API down / no admins),
 * NO creator filter is applied — see the fallback below.
 */
export function useHackathons(
  adminAddresses: string[] = [],
  options: { enabled?: boolean } = {},
) {
  const curveId = useCurveId()
  const enabled = options.enabled ?? true

  const creators = useMemo(
    () =>
      adminAddresses
        .filter((a) => isAddress(a, { strict: false }))
        .map((a) => getAddress(a)),
    [adminAddresses],
  )

  const where = useMemo(() => {
    const and: Array<Record<string, unknown>> = [
      { predicate: { label: { _eq: TAG_PREDICATE_LABEL } } },
      { object: { label: { _eq: BUILDPROOF_HACKATHON_TAG } } },
    ]
    if (creators.length > 0) {
      and.push({ creator_id: { _in: creators } })
    } else if (enabled) {
      // FALLBACK: the admin list is unavailable (API down) or empty. Rather than
      // filtering on `creator_id _in []` (which matches nothing), show every
      // hackathon carrying the BuildProof tag, whoever tagged it.
      console.warn(
        '[useHackathons] no admin addresses — listing all hackathons tagged',
        `"${BUILDPROOF_HACKATHON_TAG}" without a creator filter`,
      )
    }
    return { _and: and }
  }, [creators, enabled])

  const {
    data: triplesData,
    isLoading,
    error,
  } = useIntuitionQuery<GetTriplesDetailedData, GetTriplesDetailedVars>(
    ['hackathons'],
    GET_TRIPLES_DETAILED,
    {
      where,
      limit: 100,
      orderBy: [{ created_at: 'desc' }],
      curveId,
    },
    { enabled },
  )

  // One hackathon atom can be tagged several times (by different admins): dedupe.
  const triples = useMemo(() => {
    const seen = new Set<string>()
    return (triplesData?.triples ?? []).filter((t) => {
      if (!t.subject || seen.has(t.subject.term_id)) return false
      seen.add(t.subject.term_id)
      return true
    })
  }, [triplesData])

  // Description is not indexed: fetch each hackathon's IPFS JSON (non-blocking).
  const ipfsResults = useQueries({
    queries: triples.map((t) => ipfsQueryOptions(t.subject?.data)),
  })

  const now = new Date()
  const hackathons: Hackathon[] = triples.map((triple, i) => {
    const subject = triple.subject!
    const ipfs = ipfsResults[i]?.data ?? null
    const meta = subject.as_subject_triples
    const start = metaValue(meta, 'starts_on')
    const end = metaValue(meta, 'ends_on')
    const startDate = start ? new Date(start) : now
    const endDate = end ? new Date(end) : now

    let status: HackathonStatus = 'upcoming'
    if (now > endDate) status = 'past'
    else if (now >= startDate && now <= endDate) status = 'ongoing'

    return {
      id: subject.term_id,
      title: subject.label || ipfs?.name || 'Unnamed Hackathon',
      description: ipfs?.description || 'No description available',
      tags: [triple.object?.label || ''].filter(Boolean),
      // object label is already "<amount> <ticker>"
      cashPrize: metaValue(meta, 'total cash prize') || 'TBA',
      imgSrc:
        ipfsToGatewayUrl(subject.image) ||
        ipfsToGatewayUrl(ipfs?.image) ||
        DEFAULT_IMAGE,
      startDate: start || 'TBA',
      endDate: end || 'TBA',
      status,
      isLiked: false,
    }
  })

  return { hackathons, isLoading, error }
}

/** One hackathon atom (by bytes32 term_id) + its IPFS JSON (description). */
export function useHackathonAtom(termId: string | undefined) {
  const curveId = useCurveId()
  const valid = isTermId(termId)

  const atomQuery = useIntuitionQuery<GetAtomData, GetAtomVars>(
    ['hackathon-atom'],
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
      ? new Error(`Invalid hackathon id: ${termId ?? '(none)'}`)
      : atomQuery.error,
    notFound: valid && atomQuery.isSuccess && !atom,
  }
}
