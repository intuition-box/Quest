import { useEffect, useMemo, useState, type FormEvent } from 'react'

import { AdminRoute } from '@components/auth/admin-route'
import {
  Field,
  inputCls,
  SubmitButton,
  TxError,
  useTxAction,
} from '@components/quest/forms'
import {
  DEFAULT_REWARD,
  PRIZE_PLACES,
  QUEST_DURATION_DAYS,
} from '@consts/general'
import { useQuests } from '@lib/hooks/useQuests'
import { useQuestWrites } from '@lib/quest/ontology'
import { Link, useNavigate, useSearchParams } from '@remix-run/react'
import type { Hex } from 'viem'

const DAY = 86_400_000
const iso = (d: Date) => d.toISOString().slice(0, 10)
const addDays = (date: string, n: number) => iso(new Date(new Date(date).getTime() + n * DAY))

/**
 * Admins: schedule a proposed quest for its week and set its reward.
 * Publishes (quest, starts_on, date), (quest, ends_on, date),
 * (quest, total cash prize, "250 USDC") and one claim per winning place.
 */
export default function ScheduleQuest() {
  return (
    <AdminRoute>
      <ScheduleForm />
    </AdminRoute>
  )
}

function ScheduleForm() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const { quests, isLoading } = useQuests()
  const { scheduleQuest } = useQuestWrites()
  const { state, run, authenticated } = useTxAction()

  const proposals = quests.filter((q) => q.status === 'proposed')
  // next free week: the day after the last scheduled quest ends
  const nextStart = useMemo(() => {
    const ends = quests.filter((q) => q.endDate).map((q) => new Date(q.endDate).getTime())
    const today = iso(new Date())
    if (!ends.length) return today
    const after = iso(new Date(Math.max(...ends) + DAY))
    return after > today ? after : today
  }, [quests])

  const [questId, setQuestId] = useState(params.get('quest') ?? '')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [total, setTotal] = useState(DEFAULT_REWARD.amount)
  const [ticker, setTicker] = useState(DEFAULT_REWARD.ticker)
  const [amounts, setAmounts] = useState(
    PRIZE_PLACES.map((p) => Math.round(DEFAULT_REWARD.amount * p.share)),
  )

  useEffect(() => {
    if (!isLoading && !start) {
      setStart(nextStart)
      setEnd(addDays(nextStart, QUEST_DURATION_DAYS - 1))
    }
  }, [isLoading, nextStart, start])

  const split = amounts.reduce((a, b) => a + b, 0)
  const errors = [
    !questId && 'Pick a quest.',
    (!start || !end || end < start) && 'The end date must be on or after the start date.',
    split !== total && `The places add up to ${split} ${ticker}, not ${total} ${ticker}.`,
  ].filter(Boolean) as string[]

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (errors.length) return
    run(async () => {
      await scheduleQuest(questId as Hex, { start, end, total, amounts, ticker })
      navigate(`/app/quest/${questId}/details`)
    })
  }

  return (
    <div className="mx-auto w-full max-w-2xl py-6">
      <h1 className="text-3xl font-semibold tracking-tight text-white">Schedule a quest</h1>
      <p className="mt-2 max-w-[60ch] text-[15px] leading-relaxed text-ib-text">
        Pick a proposal, give it its week and set the reward. Only claims made by
        a quest admin count for the schedule and the reward.
      </p>

      <form
        onSubmit={onSubmit}
        className="mt-8 space-y-5 rounded-2xl border border-white/10 bg-ib-card p-5 md:p-6"
      >
        <Field
          id="s-quest"
          label="Quest"
          hint={
            <>
              Only proposals are listed.{' '}
              <Link to="/app/propose" className="text-ib-brand hover:underline">
                Propose a new quest
              </Link>{' '}
              first if it isn’t there yet.
            </>
          }
        >
          <select
            id="s-quest"
            className={inputCls}
            value={questId}
            onChange={(e) => setQuestId(e.target.value)}
            required
          >
            <option value="">{isLoading ? 'Loading…' : 'Choose a proposal'}</option>
            {proposals.map((q) => (
              <option key={q.id} value={q.id}>
                {q.title}
              </option>
            ))}
          </select>
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="s-start" label="Starts on">
            <input
              id="s-start"
              type="date"
              className={inputCls}
              value={start}
              onChange={(e) => {
                setStart(e.target.value)
                if (e.target.value) setEnd(addDays(e.target.value, QUEST_DURATION_DAYS - 1))
              }}
              required
            />
          </Field>
          <Field id="s-end" label="Ends on" hint="Entries close at the end of this day.">
            <input
              id="s-end"
              type="date"
              className={inputCls}
              value={end}
              min={start}
              onChange={(e) => setEnd(e.target.value)}
              required
            />
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
          <Field id="s-total" label="Total reward">
            <input
              id="s-total"
              type="number"
              min={0}
              className={inputCls}
              value={total}
              onChange={(e) => setTotal(Number(e.target.value))}
            />
          </Field>
          <Field id="s-ticker" label="Currency">
            <input
              id="s-ticker"
              className={inputCls}
              value={ticker}
              onChange={(e) => setTicker(e.target.value.toUpperCase())}
              maxLength={10}
            />
          </Field>
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-white">Winners</legend>
          {PRIZE_PLACES.map((p, i) => (
            <label key={p.predicate} className="flex items-center gap-3">
              <span className="w-28 text-sm text-white/70">{p.predicate}</span>
              <input
                type="number"
                min={0}
                className={`${inputCls} max-w-40`}
                value={amounts[i]}
                onChange={(e) =>
                  setAmounts(amounts.map((a, j) => (j === i ? Number(e.target.value) : a)))
                }
              />
              <span className="text-sm text-white/50">{ticker}</span>
            </label>
          ))}
        </fieldset>

        {errors.length > 0 && questId && (
          <ul className="space-y-1 text-sm text-ib-orange">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        )}
        {state.kind === 'error' && <TxError message={state.message} />}

        <SubmitButton
          busy={state.kind === 'busy'}
          authenticated={authenticated}
          disabled={authenticated && errors.length > 0}
        >
          Schedule the quest
        </SubmitButton>
      </form>
    </div>
  )
}
