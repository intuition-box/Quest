import { useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";

import {
  DEFAULT_REWARD,
  QUEST_DURATION_DAYS,
} from "@intuition-box/core/quests/constants";
import type { ScheduleBlocker } from "@intuition-box/core/quests/schedule";
import { useQueryClient } from "@tanstack/react-query";
import { Input } from "@waveso/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@waveso/ui/select";
import type { Hex } from "viem";

import { Field, SubmitButton, TxError } from "@/components/forms";
import { useTxAction } from "@/components/use-tx-action";
import { refreshAfterTx } from "@/intuition/indexer";
import { useNow } from "@/lib/use-now";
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
  const now = useNow(60_000);
  const nextStart = useMemo(() => {
    const ends = quests
      .filter((q) => q.endDate)
      .map((q) => new Date(q.endDate).getTime());
    const today = iso(new Date(now));
    if (!ends.length) return today;
    const after = iso(new Date(Math.max(...ends) + DAY));
    return after > today ? after : today;
  }, [quests, now]);

  const [questId, setQuestId] = useState(params.get("quest") ?? "");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [total, setTotal] = useState(DEFAULT_REWARD.amount);
  const [ticker, setTicker] = useState(DEFAULT_REWARD.ticker);
  // the quest's schedule claims, with the admins' positions: another admin's later schedule still counts (ADR 0075)
  const { atom } = useQuestAtom(questId || undefined);
  const [blockers, setBlockers] = useState<ScheduleBlocker[]>([]);

  // once the quests are read, the form starts on the next free week
  if (!isLoading && !start) {
    setStart(nextStart);
    setEnd(addDays(nextStart, QUEST_DURATION_DAYS - 1));
  }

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
      <h1 className="text-3xl font-semibold tracking-tight text-contrast">
        Schedule a quest
      </h1>
      <p className="mt-2 max-w-prose text-base leading-relaxed text-muted">
        Pick a proposal, give it its week and set the reward. Only claims made
        by a quest admin count for the schedule and the reward.
      </p>

      <form
        onSubmit={onSubmit}
        className="mt-8 space-y-5 rounded-lg border border-edge bg-surface p-5 md:p-6"
      >
        <Field
          id="s-quest"
          label="Quest"
          hint={
            <>
              Only proposals are listed.{" "}
              <Link to="/app/propose" className="text-primary hover:underline">
                Propose a new quest
              </Link>{" "}
              first if it isn’t there yet.
            </>
          }
        >
          <Select
            id="s-quest"
            required
            items={proposals.map((q) => ({ value: q.id, label: q.title }))}
            value={questId || null}
            onValueChange={(value) => setQuestId(value ?? "")}
          >
            <SelectTrigger className="w-full">
              <SelectValue
                placeholder={isLoading ? "Loading…" : "Choose a proposal"}
              />
            </SelectTrigger>
            <SelectContent>
              {proposals.map((q) => (
                <SelectItem key={q.id} value={q.id}>
                  {q.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        <div className="grid gap-4 @xl:grid-cols-2">
          <Field id="s-start" label="Starts on">
            <Input
              id="s-start"
              type="date"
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
            <Input
              id="s-end"
              type="date"
              value={end}
              min={start}
              onChange={(e) => setEnd(e.target.value)}
              required
            />
          </Field>
        </div>

        <div className="grid gap-4 @xl:grid-cols-[1fr_8rem]">
          <Field id="s-total" label="Total reward">
            <Input
              id="s-total"
              type="number"
              min={0}
              value={total}
              onChange={(e) => setTotal(Number(e.target.value))}
            />
          </Field>
          <Field id="s-ticker" label="Currency">
            <Input
              id="s-ticker"
              value={ticker}
              onChange={(e) => setTicker(e.target.value.toUpperCase())}
              maxLength={10}
            />
          </Field>
        </div>

        <p className="text-sm text-muted">
          The top 3 entries share the reward in proportion to their member
          votes. Each member counts once, however much they stake.
        </p>

        {errors.length > 0 && questId && (
          <ul className="space-y-1 text-sm text-warning">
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
            className="inline-block text-sm text-primary hover:underline"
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
