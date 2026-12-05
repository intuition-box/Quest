import { useMemo } from 'react'

import { StakeDistribution, type RowStats } from '@components/vote/StakeDistribution'
import { useQuestTriples } from '@lib/hooks/useQuestTriples'
import { useQuestStandings } from '@lib/quest/standings'
import { json, LoaderFunctionArgs } from '@remix-run/node'
import { Link, useLoaderData, useParams, useSearchParams } from '@remix-run/react'
import { getUser } from '@server/auth'

export async function loader({ request }: LoaderFunctionArgs) {
  // Anyone can browse submissions and votes; voting itself asks to connect.
  const user = await getUser(request)
  return json({ userAddress: user?.wallet?.address ?? undefined })
}

type Perspective = 'global' | 'members'

export default function VotePage() {
  const { userAddress } = useLoaderData<typeof loader>()
  // `id` is the quest atom term_id (bytes32 hex) — never Number() it
  const { id } = useParams()
  const { triplesData, loading, error } = useQuestTriples({
    questId: id,
    userAddress,
  })
  const members = useQuestStandings(id)

  // Perspective lives in the URL (?view=members) so it can be linked to.
  const [params, setParams] = useSearchParams()
  const perspective: Perspective = params.get('view') === 'members' ? 'members' : 'global'
  const setPerspective = (p: Perspective) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (p === 'members') next.set('view', 'members')
        else next.delete('view')
        return next
      },
      { replace: true, preventScrollReset: true },
    )

  const ranking = useMemo(() => {
    const triples = triplesData?.triples ?? []
    if (perspective === 'members') {
      const stats = new Map<string, RowStats>(
        members.standings.map((s) => [
          s.tripleId,
          {
            tvlFor: s.memberFor,
            tvlAgainst: s.memberAgainst,
            numFor: s.membersFor,
            numAgainst: s.membersAgainst,
          },
        ]),
      )
      return { order: members.standings.map((s) => s.tripleId), stats }
    }
    // Global: everyone's net stake, FOR minus AGAINST
    const net = (t: (typeof triples)[number]) =>
      BigInt(t.term?.vaults[0]?.total_assets ?? '0') -
      BigInt(t.counter_term?.vaults[0]?.total_assets ?? '0')
    const order = [...triples]
      .sort((a, b) => (net(b) > net(a) ? 1 : net(b) < net(a) ? -1 : 0))
      .map((t) => t.term_id)
    return { order }
  }, [perspective, triplesData, members.standings])

  if (loading) {
    return <div className="p-4">Loading entries…</div>
  }

  if (error) {
    return (
      <div className="p-4 text-ib-red">
        Entries couldn’t be loaded: {String(error)}
      </div>
    )
  }

  if (!triplesData?.triples.length) {
    return (
      <div className="p-4 text-white/50">
        No entries to vote on for this quest yet.
      </div>
    )
  }

  return (
    <div className="mt-2 flex flex-col gap-4">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-white/55">
          {perspective === 'global' ? (
            'Ranked by everyone’s stakes: FOR minus AGAINST.'
          ) : (
            <>
              Ranked by {members.memberVoters} of {members.members.length} members, one
              vote each. Decides the{' '}
              <Link to="../details" relative="path" className="text-ib-brand hover:underline">
                reward split
              </Link>
              .
            </>
          )}
        </p>
        <label className="flex shrink-0 items-center gap-2 text-sm text-white/60">
          Perspective
          <select
            value={perspective}
            onChange={(e) => setPerspective(e.target.value as Perspective)}
            className="rounded-full border border-white/10 bg-ib-card px-3 py-1.5 text-sm text-white focus:border-ib-brand/50 focus:outline-none focus:ring-2 focus:ring-ib-brand/30"
          >
            <option value="global">Global</option>
            <option value="members">Intuition.box members</option>
          </select>
        </label>
      </div>
      <StakeDistribution
        triplesData={triplesData}
        userAddress={userAddress}
        ranking={ranking}
      />
    </div>
  )
}
