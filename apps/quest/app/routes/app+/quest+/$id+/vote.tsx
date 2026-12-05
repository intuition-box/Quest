import { useMemo } from 'react'

import { sharesOf } from '@lib/intuition'
import { useAuth } from '@lib/hooks/useAuth'

import { StakeDistribution, type RowStats } from '@components/vote/StakeDistribution'
import { VotingAccountSetup } from '@components/vote/VotingAccountSetup'
import { useQuestTriples } from '@lib/hooks/useQuestTriples'
import { useVotingAccount } from '@lib/hooks/useVotingAccount'
import { useQuestStandings } from '@lib/quest/standings'
import { json, LoaderFunctionArgs } from '@remix-run/node'
import { Link, useLoaderData, useParams, useSearchParams } from '@remix-run/react'
import { getUser } from '@server/auth'

export async function loader({ request }: LoaderFunctionArgs) {
  // Anyone can browse submissions and votes; voting itself asks to connect.
  const user = await getUser(request)
  return json({ userAddress: user?.wallet?.address ?? undefined })
}

type Perspective = 'global' | 'members' | 'mine'

/** Percentages with 2 decimals, rounded toward 0 so the total never exceeds 100. */
const pct = (x: number) => Math.trunc(x * 10000) / 100

export default function VotePage() {
  const { userAddress } = useLoaderData<typeof loader>()
  // `id` is the quest atom term_id (bytes32 hex) — never Number() it
  const { id } = useParams()
  const { triplesData, loading, error } = useQuestTriples({
    questId: id,
    userAddress,
  })
  const members = useQuestStandings(id)
  const { authenticated } = useAuth()
  const votingAccount = useVotingAccount()
  const hasVoted = (triplesData?.triples ?? []).some(
    (t) => sharesOf(t.positions) > 0n || sharesOf(t.counter_positions) > 0n,
  )

  // Perspective lives in the URL (?view=members) so it can be linked to.
  const [params, setParams] = useSearchParams()
  // Default: everyone's votes; someone who already voted starts from their own.
  const view = params.get('view')
  const perspective: Perspective =
    view === 'members' || view === 'global' || (view === 'mine' && authenticated)
      ? (view as Perspective)
      : authenticated && hasVoted
        ? 'mine'
        : 'global'
  const setPerspective = (p: Perspective) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.set('view', p)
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
      const voters = members.memberVoters
      const preset =
        members.isLoading || !voters
          ? undefined
          : Object.fromEntries(
              members.standings
                .filter((s) => s.net !== 0)
                .map((s) => [s.tripleId, pct(s.net / voters)]),
            )
      return { key: 'members', order: members.standings.map((s) => s.tripleId), stats, preset }
    }
    if (perspective === 'mine') return { key: 'mine', order: [] }
    // Global: everyone's net stake, FOR minus AGAINST
    const net = (t: (typeof triples)[number]) =>
      BigInt(t.term?.vaults[0]?.total_assets ?? '0') -
      BigInt(t.counter_term?.vaults[0]?.total_assets ?? '0')
    const order = [...triples]
      .sort((a, b) => (net(b) > net(a) ? 1 : net(b) < net(a) ? -1 : 0))
      .map((t) => t.term_id)
    // everyone's stakes as a share of all the stake on this quest
    const all = triples.reduce(
      (sum, t) =>
        sum +
        BigInt(t.term?.vaults[0]?.total_assets ?? '0') +
        BigInt(t.counter_term?.vaults[0]?.total_assets ?? '0'),
      0n,
    )
    const preset =
      all > 0n
        ? Object.fromEntries(
            triples
              .filter((t) => net(t) !== 0n)
              .map((t) => [t.term_id, pct(Number((net(t) * 1_000_000n) / all) / 1_000_000)]),
          )
        : {}
    return { key: 'global', order, preset }
  }, [perspective, triplesData, members.standings, members.memberVoters, members.isLoading])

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
      {authenticated && <VotingAccountSetup hook={votingAccount} />}
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-white/55">
          {perspective === 'mine' ? (
            'Your current vote. Adjust the sliders and update it.'
          ) : perspective === 'global' ? (
            'Everyone’s votes, as a starting point: adjust the sliders to make them yours, then vote.'
          ) : (
            <>
              How {members.memberVoters} of {members.members.length} members voted, one
              vote each, as a starting point. This ranking decides the{' '}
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
            {authenticated && <option value="mine">My current vote</option>}
          </select>
        </label>
      </div>
      <StakeDistribution
        triplesData={triplesData}
        userAddress={userAddress}
        ranking={ranking}
        votingAccount={votingAccount}
      />
    </div>
  )
}
