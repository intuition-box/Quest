import { useState, type ReactNode } from 'react'

import { DELEGATE_CLOSES, DELEGATE_OPENS } from '@lib/delegation/quest-vote-enforcer'

const DAY = 86_400n
/** A quest runs a week (home page: "One quest a week"); the two offsets come from the enforcer. */
const QUEST_DAYS = 7
const OPENS_DAY = Number(DELEGATE_OPENS / DAY)
const CLOSES_DAYS = Number(DELEGATE_CLOSES / DAY)

const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`

/** You, your voice split between three delegates, one of whom passes it on. */
function SplitDiagram() {
  const delegates = [
    { y: 34, share: '50 %', width: 5 },
    { y: 100, share: '30 %', width: 3.2 },
    { y: 166, share: '20 %', width: 2.2 },
  ]
  return (
    <svg viewBox="0 0 520 200" role="img" aria-label="Your voice goes to three delegates in shares of 50, 30 and 20 percent. One of them passes its share on to someone else." className="block h-auto w-full max-w-[520px] text-white">
      <g fontSize="13" fill="currentColor" style={{ fontFamily: 'inherit' }}>
        {delegates.map((d) => (
          <g key={d.y}>
            <path d={`M70 100 C 150 100, 150 ${d.y}, 236 ${d.y}`} fill="none" className="stroke-ib-brand" strokeOpacity={0.75} strokeWidth={d.width} strokeLinecap="round" />
            <circle cx={256} cy={d.y} r={17} fill="none" stroke="currentColor" strokeOpacity={0.5} strokeWidth={1.5} />
            <text x={286} y={d.y + 5} className="font-mono" fillOpacity={0.9}>
              {d.share}
            </text>
          </g>
        ))}
        <path d="M340 166 L 424 166" fill="none" className="stroke-ib-brand" strokeOpacity={0.75} strokeWidth={2.2} strokeDasharray="5 5" strokeLinecap="round" />
        <circle cx={444} cy={166} r={17} fill="none" stroke="currentColor" strokeOpacity={0.5} strokeWidth={1.5} strokeDasharray="4 4" />
        <text x={444} y={137} textAnchor="middle" fontSize={12} fillOpacity={0.55}>
          passed on
        </text>
        <circle cx={48} cy={100} r={24} className="fill-ib-brand" />
        <text x={48} y={105} textAnchor="middle" fontWeight={600} className="fill-ib-brand-dark">
          You
        </text>
      </g>
    </svg>
  )
}

/** A quest's week, cut where the enforcer opens and closes the delegates' window. */
function WeekTimeline() {
  const phases = [
    { span: OPENS_DAY, title: 'You vote', sub: `Days 1 to ${OPENS_DAY}`, cls: 'bg-white/10 text-white' },
    {
      span: QUEST_DAYS - OPENS_DAY - CLOSES_DAYS,
      title: 'Your delegates vote for you',
      sub: `Days ${OPENS_DAY + 1} to ${QUEST_DAYS - CLOSES_DAYS}`,
      cls: 'bg-ib-brand/20 text-ib-brand',
    },
    { span: CLOSES_DAYS, title: 'You only', sub: CLOSES_DAYS === 1 ? 'Last day' : `Last ${days(CLOSES_DAYS)}`, cls: 'bg-white/10 text-white' },
  ]
  return (
    <div>
      <ol className="flex w-full gap-1.5" aria-label="The phases of a quest">
        {phases.map((p) => (
          <li key={p.title} style={{ flexGrow: p.span, flexBasis: 0 }} className={`min-w-0 rounded-lg px-3 py-3 ${p.cls}`}>
            <span className="block text-sm font-medium leading-snug">{p.title}</span>
            <span className="mt-0.5 block font-mono text-[11px] opacity-70">{p.sub}</span>
          </li>
        ))}
      </ol>
      <div aria-hidden className="mt-1.5 flex gap-1.5">
        {Array.from({ length: QUEST_DAYS }, (_, i) => (
          <span key={i} className="h-1 flex-1 rounded-full bg-white/10" />
        ))}
      </div>
    </div>
  )
}

function Limits() {
  const list = (title: string, items: string[], mark: string, cls: string) => (
    <div>
      <h4 className="text-xs font-medium uppercase tracking-[0.14em] text-white/45">{title}</h4>
      <ul className="mt-2 space-y-2">
        {items.map((item) => (
          <li key={item} className="flex gap-2.5 text-sm leading-snug text-white/85">
            <span aria-hidden className={`mt-px font-mono ${cls}`}>
              {mark}
            </span>
            {item}
          </li>
        ))}
      </ul>
    </div>
  )
  return (
    <div className="grid gap-6 sm:grid-cols-2">
      {list('A delegate can', ['Stake for you once per quest, with their own split', 'Spend up to their share of your budget per quest', 'Pass your voice on to their own delegates'], '+', 'text-ib-brand')}
      {list('A delegate cannot', ['Withdraw anything: your account only deposits, in your name', 'Go past the cap you set', 'Vote on the last day, or stop you from changing their vote'], '−', 'text-ib-orange')}
    </div>
  )
}

/** What a quest is, as a ledger: the few numbers that define it. */
function QuestFacts() {
  const rows = [
    ['Every week', 'one quest'],
    ['Open to', 'anyone in the community'],
    ['Reward', '$250'],
    ['Shared between', 'the top three entries'],
  ]
  return (
    <dl className="divide-y divide-white/[0.07]">
      {rows.map(([k, v]) => (
        <div key={k} className="flex items-baseline justify-between gap-4 py-2.5">
          <dt className="text-sm text-white/50">{k}</dt>
          <dd className="text-right font-medium text-white">{v}</dd>
        </div>
      ))}
    </dl>
  )
}

/** An example of the split members vote: three winners, the $250 in proportion to their scores. */
function RewardSplit() {
  const entries = [
    { name: 'Entry A', share: 52 },
    { name: 'Entry B', share: 31 },
    { name: 'Entry C', share: 17 },
  ]
  return (
    <div>
      <p className="text-xs text-white/45">Example: how members’ votes split the reward</p>
      <ul className="mt-3 space-y-3">
        {entries.map((e) => (
          <li key={e.name}>
            <div className="flex items-baseline justify-between text-sm">
              <span className="text-white/85">{e.name}</span>
              <span className="font-mono tabular-nums text-white">
                {e.share} % <span className="text-white/45">· ${((250 * e.share) / 100).toFixed(2)}</span>
              </span>
            </div>
            <div aria-hidden className="mt-1.5 h-2 rounded-full bg-white/10">
              <div className="h-2 rounded-full bg-ib-brand" style={{ width: `${e.share}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** The two cases: delegates beside your own vote, and delegates as your whole vote. */
function WithOrWithoutYou() {
  const bar = (title: string, note: string, parts: Array<{ label: string; grow: number; cls: string }>) => (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <h4 className="text-sm font-medium text-white">{title}</h4>
        <span className="text-xs text-white/45">{note}</span>
      </div>
      <div className="mt-2 flex h-9 gap-1" role="img" aria-label={`${title}: ${parts.map((p) => p.label).join(', ')}`}>
        {parts.map((p) => (
          <span key={p.label} style={{ flexGrow: p.grow, flexBasis: 0 }} className={`flex min-w-0 items-center justify-center rounded-md px-2 text-xs ${p.cls}`}>
            <span className="truncate">{p.label}</span>
          </span>
        ))}
      </div>
    </div>
  )
  return (
    <div className="space-y-6">
      {bar('You voted', 'they add a little, never against you', [
        { label: 'Your own stakes', grow: 82, cls: 'bg-white/15 text-white' },
        { label: 'Delegates', grow: 18, cls: 'bg-ib-brand/25 text-ib-brand' },
      ])}
      {bar('You didn’t vote', 'together they are 100 % of your vote', [{ label: 'Your delegates, small amounts', grow: 100, cls: 'bg-ib-brand/25 text-ib-brand' }])}
    </div>
  )
}

type Chapter = 'Quest' | 'Delegation'

const SCREENS: ReadonlyArray<{ chapter: Chapter; title: string; body: ReactNode; visual: ReactNode }> = [
  {
    chapter: 'Quest',
    title: 'One week, one quest, $250',
    body: (
      <>
        Every week a new quest goes live. Anyone in the Intuition.box community can take it on and link their work
        before the week ends. At the end, $250 goes to the three best entries.
      </>
    ),
    visual: <QuestFacts />,
  },
  {
    chapter: 'Quest',
    title: 'Intuition.box members decide the split',
    body: (
      <>
        Every entry is a claim on Intuition. Members vote by staking TRUST for or against it. Each member counts for
        one vote, whatever the amount: only how they spread their stakes between the entries matters. The top three
        share the reward in proportion to their scores.
      </>
    ),
    visual: <RewardSplit />,
  },
  {
    chapter: 'Delegation',
    title: 'Everyone chooses delegates',
    body: (
      <>
        Voting every week is a lot to ask, so in Quest everyone names delegates: people who stake small amounts of
        TRUST for you on each quest. You split your voice between several of them, and each can pass their share on to
        their own delegates.
      </>
    ),
    visual: <SplitDiagram />,
  },
  {
    chapter: 'Delegation',
    title: 'They back your vote, or stand in for it',
    body: (
      <>
        When you vote yourself, your delegates only add small stakes beside yours, and never on the side opposite to
        what you voted. When you don’t vote, their stakes together are 100 % of your vote, split as they see fit.
      </>
    ),
    visual: <WithOrWithoutYou />,
  },
  {
    chapter: 'Delegation',
    title: 'A quest has three phases',
    body: (
      <>
        You can vote from the first day to the last. Delegates join {days(OPENS_DAY)} in and stop{' '}
        {days(CLOSES_DAYS)} before the end. The end is yours alone: you can change or withdraw anything a delegate cast
        for you, so your own vote always has the last word.
      </>
    ),
    visual: <WeekTimeline />,
  },
  {
    chapter: 'Delegation',
    title: 'You set the limits',
    body: (
      <>
        Delegates stake from a voting account you fund with a small budget. You decide how much they may spend per
        quest, and you can revoke a delegate at any time.
      </>
    ),
    visual: <Limits />,
  },
]

/** The explanation before the first choice: what a quest is, then how delegation works in it. One idea per screen. */
export function HowItWorks({ onDone }: { onDone: () => void }) {
  const [at, setAt] = useState(0)
  const screen = SCREENS[at]
  const last = at === SCREENS.length - 1
  return (
    <section aria-labelledby="how-title" className="rounded-2xl border border-white/10 bg-ib-card p-5 sm:p-8">
      <div className="grid items-center gap-8 lg:min-h-[17rem] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div>
          <p className="text-xs text-white/45" aria-live="polite">
            <span className="font-medium uppercase tracking-[0.14em] text-ib-brand">{screen.chapter}</span>
            <span className="ml-3 font-mono">
              {at + 1} / {SCREENS.length}
            </span>
          </p>
          <h2 id="how-title" className="mt-2 text-2xl font-semibold leading-tight tracking-tight text-white sm:text-3xl">
            {screen.title}
          </h2>
          <p className="mt-3 max-w-[58ch] text-[15px] leading-relaxed text-ib-text">{screen.body}</p>
        </div>
        <div className="rounded-xl border border-white/[0.07] bg-black/20 p-5">{screen.visual}</div>
      </div>

      <div className="mt-8 flex flex-wrap items-center gap-3">
        {at > 0 && (
          <button
            type="button"
            onClick={() => setAt(at - 1)}
            className="rounded-full border border-white/15 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
          >
            Back
          </button>
        )}
        <button
          type="button"
          onClick={() => (last ? onDone() : setAt(at + 1))}
          className="rounded-full bg-ib-brand px-5 py-2.5 text-sm font-medium text-ib-brand-dark transition-colors hover:bg-ib-brand/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ib-brand/50"
        >
          {last ? 'Choose your delegates' : 'Next'}
        </button>
        {!last && (
          <button type="button" onClick={onDone} className="ml-auto text-sm text-white/50 underline-offset-4 hover:text-white hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40">
            Skip to choosing delegates
          </button>
        )}
      </div>
    </section>
  )
}
