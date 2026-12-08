import { useMemo } from 'react'

import { countAtlasSignals, readAtlasRows, type AtlasSignals } from '@lib/delegation/atlas-signals'
import { delegationLinksThroughManager } from '@lib/delegation/published-delegations'
import { liveVoices, voicesCarried, type LiveVoice, type VoicesCarried } from '@lib/delegation/voices-carried'
import { useQuery } from '@tanstack/react-query'
import { getAddress, type Address } from 'viem'

import { DELEGATION_KEY, DELEGATION_QUERY, indexerRequest, useDelegationEnv } from './useDelegationEnv'

/**
 * What the delegate picker shows beside a delegate
 * (spec/brainstorm/delegate-picker-signals.md): the voices it already
 * carries, from Quest's own publications, and what other accounts say about
 * it on the Intuition graph (trust, Governance skill).
 *
 * Two reads, neither polled: every live link published through the
 * delegation managers once (what the Delegations page draws), and one indexer request for the delegates
 * shown. Each fails on its own: a missing signal never hides the other.
 */

export type DelegateReputation = {
  /** Undefined while reading or when the read failed; a delegate carrying nothing reads as zero. */
  carried: VoicesCarried | undefined
  atlas: AtlasSignals | undefined
}

const NONE: VoicesCarried = { voices: 0, members: 0 }
/** The indexer's attestations move slowly: kept a few minutes. */
const ATLAS_QUERY = { staleTime: 5 * 60_000, retry: 1, refetchOnWindowFocus: false } as const

export function useDelegateReputation({ delegates, isMember }: { delegates: readonly Address[]; isMember: (address: string) => boolean }) {
  const { client, deployment, published } = useDelegationEnv()
  const shown = useMemo(() => [...new Set(delegates.map((d) => getAddress(d)))].sort(), [delegates])

  const voices = useQuery({
    queryKey: [...DELEGATION_KEY, 'voices-carried'],
    queryFn: async (): Promise<LiveVoice[]> => {
      if (!client) throw new Error('No chain client')
      const reads = await published()
      // no `delegates to` predicate: nothing is published, nobody carries a voice
      if (reads.kind !== 'found') return []
      const [links, block] = await Promise.all([delegationLinksThroughManager(reads.ctx), client.getBlock()])
      return liveVoices(links, block.timestamp)
    },
    enabled: !!client && deployment.kind === 'deployed',
    ...DELEGATION_QUERY,
  })
  const atlas = useQuery({
    queryKey: ['atlas-signals', shown],
    queryFn: () => readAtlasRows(indexerRequest, shown),
    enabled: shown.length > 0,
    ...ATLAS_QUERY,
  })

  const carriedBy = useMemo(() => (voices.data ? voicesCarried(voices.data, isMember) : null), [voices.data, isMember])
  const atlasBy = useMemo(() => (atlas.data ? countAtlasSignals(atlas.data, shown, isMember) : null), [atlas.data, shown, isMember])

  const of = (address: string): DelegateReputation => {
    const key = getAddress(address)
    return { carried: carriedBy ? (carriedBy[key] ?? NONE) : undefined, atlas: atlasBy?.[key] }
  }
  return { of, isLoading: voices.isLoading || atlas.isLoading }
}
