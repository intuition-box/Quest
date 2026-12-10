import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";

import {
  DEFAULT_REWARD,
  QUEST_DURATION_DAYS,
} from "@intuition-box/core/quests/constants";
import type { ScheduleBlocker } from "@intuition-box/core/quests/schedule";
import { useQueryClient } from "@tanstack/react-query";
import type { Hex } from "viem";

import {
  Field,
  inputCls,
  SubmitButton,
  TxError,
  useTxAction,
} from "@/components/forms";
import { refreshAfterTx } from "@/intuition/indexer";
import { AdminRoute } from "@/quests/admin-route";
import { useQuestWrites } from "@/quests/ontology";
import { ScheduleBlockers } from "@/quests/schedule-blockers";
import { useQuestAtom, useQuests } from "@/quests/use-quests";

const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (date: string, n: number) =>
  iso(new Date(new Date(date).getTime() + n * DAY));

/**
 * Admins: schedule a proposed quest for its week and set its reward.
 * Publishes (quest, starts_on, date), (quest, ends_on, date) and
 * (quest, total cash prize, "250 USDC"). The split between the top 3 entries
 * comes from member votes.
 */
export default function ScheduleQuest() {
  return (
    <AdminRoute>
      <ScheduleForm />
    </AdminRoute>
  );
}

function ScheduleForm() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { quests, isLoading } = useQuests();
  const { scheduleQuest, lastHash } = useQuestWrites();
  const queryClient = useQueryClient();
  const { state, run, authenticated } = useTxAction();

  const proposals = quests.filter((q) => q.status === "proposed");
  // next free week: the day after the last scheduled quest ends
  const nextStart = useMemo(() => {
    const ends = quests
      .filter((q) => q.endDate)
      .map((q) => new Date(q.endDate).getTime());
    const today = iso(new Date());
    if (!ends.length) return today;
    const after = iso(new Date(Math.max(...ends) + DAY));
    return after > today ? after : today;
  }, [quests]);

  const [questId, setQuestId] = useState(params.get("quest") ?? "");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [total, setTotal] = useState(DEFAULT_REWARD.amount);
  const [ticker, setTicker] = useState(DEFAULT_REWARD.ticker);
  // the quest's schedule claims, with the admins' positions: another admin's later schedule still counts (ADR 0075)
  const { atom } = useQuestAtom(questId || undefined);
  const [blockers, setBlockers] = useState<ScheduleBlocker[]>([]);

  useEffect(() => {
    if (!isLoading && !start) {
      setStart(nextStart);
      setEnd(addDays(nextStart, QUEST_DURATION_DAYS - 1));
    }
  }, [isLoading, nextStart, start]);

  const errors = [
    !questId && "Pick a quest.",
    (!start || !end || end < start) &&
      "The end date must be on or after the start date.",
    !(total > 0) && "Set a reward.",
  ].filter(Boolean) as string[];

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (errors.length) return;
    setBlockers([]);
    void run(async () => {
      // the picker lists the indexer's quest term ids: 32-byte hex
      const blocked = await scheduleQuest(
        questId as Hex,
        { start, end, total, ticker },
        atom?.as_subject_triples,
      );
      // open the quest once the graph has it (the button stays busy meanwhile)
      await refreshAfterTx(queryClient, [lastHash()]);
      // the page stays while another admin's later schedule still counts: it says who must redeem it
      if (blocked.length > 0) setBlockers(blocked);
      else void navigate(`/app/quest/${questId}/details`);
    });
  };

  return (
    <div className="mx-auto w-full max-w-2xl py-6">
      <h1 className="text-3xl font-semibold tracking-tight text-white">
        Schedule a quest
      </h1>
      <p className="mt-2 max-w-[60ch] text-[15px] leading-relaxed text-ib-text">
        Pick a proposal, give it its week and set the reward. Only claims made
        by a quest admin count for the schedule and the reward.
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
              Only proposals are listed.{" "}
              <Link to="/app/propose" className="text-ib-brand hover:underline">
                Propose a new quest
              </Link>{" "}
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
            <option value="">
              {isLoading ? "Loading…" : "Choose a proposal"}
            </option>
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
                setStart(e.target.value);
                if (e.target.value)
                  setEnd(addDays(e.target.value, QUEST_DURATION_DAYS - 1));
              }}
              required
            />
          </Field>
          <Field
            id="s-end"
            label="Ends on"
            hint="Entries close at the end of this day."
          >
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

        <p className="text-sm text-white/55">
          The top 3 entries share the reward in proportion to their member
          votes. Each member counts once, however much they stake.
        </p>

        {errors.length > 0 && questId && (
          <ul className="space-y-1 text-sm text-ib-orange">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        )}
        {state.kind === "error" && <TxError message={state.message} />}
        <ScheduleBlockers blockers={blockers} />
        {blockers.length > 0 && (
          <Link
            to={`/app/quest/${questId}/details`}
            className="inline-block text-sm text-ib-brand hover:underline"
          >
            Open the quest
          </Link>
        )}

        <SubmitButton
          busy={state.kind === "busy"}
          authenticated={authenticated}
          disabled={authenticated && errors.length > 0}
        >
          Schedule the quest
        </SubmitButton>
      </form>
    </div>
  );
}
