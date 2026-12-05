import { ChangeEvent, useState } from 'react'

import { Input } from '@0xintuition/buildproof_ui'

import { Logomark } from '@components/brand'
import { QuestCard } from '@components/quest/QuestCard'
import { useAdminAddresses } from '@lib/hooks/useAdminAddresses'
import { useQuests, type Quest } from '@lib/hooks/useQuests'
import { Link } from '@remix-run/react'

type Filter = 'all' | Quest['status']

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'ongoing', label: 'Live' },
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'past', label: 'Ended' },
]

const HOW = [
  {
    title: 'One quest a week',
    body: 'A new quest goes live every week, open to the whole Intuition.box community.',
  },
  {
    title: 'Take it on',
    body: 'Submit your entry before the quest ends. Every entry becomes a claim on the Intuition graph.',
  },
  {
    title: 'The community decides',
    body: 'Members vote on the entries. The community vote decides the three winners.',
  },
]

export function Home() {
  const [filter, setFilter] = useState<Filter>('all')
  const [search, setSearch] = useState('')

  const { adminAddresses, isLoading: isLoadingAdmins } = useAdminAddresses()
  const {
    quests,
    isLoading: isLoadingQuests,
    error,
  } = useQuests(adminAddresses, { enabled: !isLoadingAdmins })

  const q = search.toLowerCase()
  const visible = quests.filter(
    (quest) =>
      (filter === 'all' || quest.status === filter) &&
      (quest.title.toLowerCase().includes(q) ||
        quest.description.toLowerCase().includes(q)),
  )
  const loading = isLoadingAdmins || isLoadingQuests

  return (
    <div className="w-full pb-16">
      <Hero />

      <section className="mt-12" aria-labelledby="quests-title">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <h2
            id="quests-title"
            className="text-2xl font-semibold tracking-tight text-white"
          >
            Quests
          </h2>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div
              className="flex rounded-full border border-white/10 bg-ib-card p-1"
              role="radiogroup"
              aria-label="Filter quests by status"
            >
              {FILTERS.map((f) => (
                <button
                  key={f.value}
                  type="button"
                  role="radio"
                  aria-checked={filter === f.value}
                  onClick={() => setFilter(f.value)}
                  className={`rounded-full px-3.5 py-1.5 text-sm transition-colors ${
                    filter === f.value
                      ? 'bg-white/10 text-white'
                      : 'text-white/55 hover:text-white'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <div className="sm:w-64">
              <Input
                type="search"
                placeholder="Search quests…"
                value={search}
                onChange={(e: ChangeEvent<HTMLInputElement>) =>
                  setSearch(e.target.value)
                }
                aria-label="Search quests"
              />
            </div>
          </div>
        </div>

        <div className="mt-6">
          {loading ? (
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  className="h-80 animate-pulse rounded-2xl border border-white/10 bg-ib-card"
                />
              ))}
            </div>
          ) : error ? (
            <Empty
              title="Quests couldn’t be loaded"
              body="Check your connection and refresh the page."
            />
          ) : quests.length === 0 ? (
            <Empty
              title="The first quest is coming"
              body="Quests start in December. The first one will appear here as soon as it goes live."
            />
          ) : visible.length === 0 ? (
            <Empty
              title="No quest matches"
              body="Try another filter or search term."
            />
          ) : (
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {visible.map((quest) => (
                <Link
                  key={quest.id}
                  to={`/app/quest/${quest.id}/overview`}
                  className="block rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ib-brand/60"
                >
                  <QuestCard quest={quest} />
                </Link>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  )
}

function Hero() {
  return (
    <header className="relative isolate">
      <div
        aria-hidden
        className="bg-hero-glow-mint pointer-events-none absolute inset-x-0 -top-24 -z-10 h-[900px] [mask-image:linear-gradient(to_bottom,black_55%,transparent)]"
      />
      <div className="mx-auto max-w-3xl pt-10 text-center md:pt-16">
        <Logomark size={44} className="mx-auto text-white" />
        <h1 className="ib-title mt-6 pb-2 text-5xl font-bold leading-tight tracking-tight md:text-6xl">
          Intuition.box Quest
        </h1>
        <p className="mx-auto mt-3 max-w-xl text-lg leading-relaxed text-ib-text">
          One quest every week, $250 for three winners. Take it on, and let the
          community decide who wins.
        </p>
      </div>

      <ol className="mx-auto mt-10 grid max-w-4xl gap-4 md:grid-cols-3">
        {HOW.map((step, i) => (
          <li
            key={step.title}
            className="rounded-2xl border border-white/10 bg-ib-card/80 p-5 backdrop-blur"
          >
            <span className="grid h-7 w-7 place-items-center rounded-full bg-ib-brand/10 text-sm font-semibold text-ib-brand">
              {i + 1}
            </span>
            <h3 className="mt-3 font-semibold text-white">{step.title}</h3>
            <p className="mt-1 text-sm leading-relaxed text-ib-text">
              {step.body}
            </p>
          </li>
        ))}
      </ol>
    </header>
  )
}

function Empty({ title, body }: { title: string; body: string }) {
  return (
    <div className="rounded-2xl border border-dashed border-white/10 px-6 py-14 text-center">
      <p className="text-lg font-semibold text-white">{title}</p>
      <p className="mt-1 text-sm text-ib-text">{body}</p>
    </div>
  )
}
