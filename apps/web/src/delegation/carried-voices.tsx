import { percentOf, stakeOf } from "@intuition-box/core/delegation/vote";
import type { TripleWithPositions } from "@intuition-box/core/intuition/queries";
import { formatEther, type Hex } from "viem";

import { shortAddress } from "@/components/account";
import { SubmitButton, TxError } from "@/components/forms";
import { useTxAction } from "@/components/use-tx-action";
import { BLOCK_EXPLORER_URL, CURRENCY_SYMBOL } from "@/lib/constants";
import { useQuestAtom } from "@/quests/use-quests";

import {
  useDelegateVote,
  type ShownReason,
  type VoiceOutcome,
} from "./use-delegate-vote";

const fmt = (wei: bigint) =>
  `${Number(formatEther(wei))
    .toFixed(4)
    .replace(/\.?0+$/, "")} ${CURRENCY_SYMBOL}`;

const utc = (seconds: bigint) =>
  new Date(Number(seconds) * 1000).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short",
  });

/** Why a voice is left out of the cast, as the delegate reads it (ADR 0013). */
const REASON: Record<Exclude<ShownReason, "below-minimum">, string> = {
  "empty-balance":
    "Budget empty: their voting account has nothing left for this vote.",
  "holds-other-side":
    "They already hold the other side of every entry you back.",
  used: "Already cast on this quest, by you or someone it was relayed to.",
  "shares-a-delegation":
    "Shares a delegation with another voice cast here: only one of them can be used.",
  "no-split": "Nothing to repeat yet: vote for yourself above first.",
  "not-approved":
    "Owner withdrew approval: the vault refuses deposits from their voting account.",
};

/** The reason of a skipped voice; the minimum deposit is the vault's, read live (ADR 0026). */
const reasonOf = (outcome: Extract<VoiceOutcome, { kind: "skipped" }>) =>
  outcome.reason === "below-minimum" ? (
    <>
      Line under the{" "}
      <span className="font-mono tabular-nums">
        {formatEther(outcome.minDeposit)} {CURRENCY_SYMBOL}
      </span>{" "}
      minimum deposit: raise the cap or change the split.
    </>
  ) : (
    REASON[outcome.reason]
  );

/**
 * The delegate's carried voices on a quest (spec/plan/delegate-phase.md,
 * ADR 0015), below the personal vote, which it leaves as it is: the quest's
 * schedule and entries feed the plan; the delegate's own positions key it, so
 * it follows the delegate's vote once that lands.
 */
export function CarriedVoices({
  questId,
  triples,
}: {
  questId: string;
  triples: TripleWithPositions[];
}) {
  const { atom } = useQuestAtom(questId);
  // the route's quest id and the indexer's term ids are 32-byte hex
  const terms = triples.flatMap((t) => [t.term_id, t.counter_term_id] as Hex[]);
  const positionsKey = triples
    .map(
      (t) =>
        `${t.positions.map((p) => p.shares).join("+")}/${t.counter_positions.map((p) => p.shares).join("+")}`,
    )
    .join(",");
  const hook = useDelegateVote({
    questId: questId as Hex,
    meta: atom?.as_subject_triples,
    terms,
    positionsKey,
  });
  const labels = new Map<string, string>();
  for (const t of triples) {
    const name = t.subject?.label || shortAddress(t.term_id);
    labels.set(t.term_id.toLowerCase(), name);
    labels.set(t.counter_term_id.toLowerCase(), `${name} (AGAINST)`);
  }
  return (
    <CarriedVoicesView
      hook={hook}
      entryLabel={(id) => labels.get(id.toLowerCase()) ?? shortAddress(id)}
    />
  );
}

/**
 * In the delegation window, "You carry N voices" with each owner, cap and
 * budget, what the delegate's own split gives each, the voices left out with
 * their reason, and one button that casts them all.
 */
function CarriedVoicesView({
  hook,
  entryLabel,
}: {
  hook: ReturnType<typeof useDelegateVote>;
  entryLabel: (termId: Hex) => string;
}) {
  const { data, error, cast, lastCast } = hook;
  const { state, run, authenticated } = useTxAction();

  if (error) {
    return (
      <p role="alert" className="mx-auto w-full max-w-4xl text-sm text-danger">
        The voices you carry couldn’t be read:{" "}
        {
          (error instanceof Error ? error.message : String(error)).split(
            "\n",
          )[0]
        }
      </p>
    );
  }
  if (!data || data.kind === "none" || data.kind === "predicate-missing")
    return null;
  if (data.kind === "closed") {
    if (data.status !== "not-open" || data.opensAt === null) return null;
    return (
      <p className="mx-auto w-full max-w-4xl text-sm text-muted">
        You carry voices others gave you. Delegates vote on this quest from{" "}
        <span className="font-mono">{utc(data.opensAt)}</span>.
      </p>
    );
  }

  const casting = data.voices.filter((v) => v.outcome.kind === "cast");
  const total = casting.reduce(
    (sum, v) =>
      sum + (v.outcome.kind === "cast" ? stakeOf(v.outcome.deposits) : 0n),
    0n,
  );

  return (
    <section
      aria-labelledby="carried-voices-title"
      className="mx-auto w-full max-w-4xl rounded-lg border border-primary/25 bg-surface p-4 text-contrast sm:p-6"
    >
      <h2
        id="carried-voices-title"
        className="text-xl font-semibold text-contrast"
      >
        You carry {data.voices.length}{" "}
        {data.voices.length === 1 ? "voice" : "voices"}
      </h2>
      {casting.length > 0 && (
        <p className="mt-1 text-sm text-muted">
          Total to cast{" "}
          <span className="font-mono text-primary tabular-nums">
            {fmt(total)}
          </span>
        </p>
      )}
      <p className="mt-1 max-w-prose text-base leading-relaxed text-muted">
        Delegates vote until{" "}
        <span className="font-mono">{utc(data.closesAt)}</span>. Your split
        above is repeated for each owner, scaled down to their cap and budget,
        and lands on their wallet. Your browser’s key sends the cast and pays
        its gas from its float: no wallet popup.
      </p>

      <ul className="mt-4 divide-y divide-line">
        {data.voices.map((v) => (
          <li key={v.hash} className="py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <a
                href={`${BLOCK_EXPLORER_URL}/address/${v.owner}`}
                target="_blank"
                rel="noreferrer"
                className="font-mono text-sm text-contrast hover:underline focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:outline-hidden"
                title={v.owner}
              >
                {shortAddress(v.owner)}
              </a>
              <span className="font-mono text-xs text-muted tabular-nums">
                cap {fmt(v.cap)} · budget {fmt(v.budget)}
              </span>
            </div>
            {v.outcome.kind === "cast" ? (
              <div className="mt-1 text-sm text-muted">
                <span className="font-mono text-primary tabular-nums">
                  {fmt(stakeOf(v.outcome.deposits))}
                </span>
                {v.outcome.scaled && (
                  <span className="text-muted">
                    {" "}
                    (scaled to the cap or budget)
                  </span>
                )}
                <ul className="mt-1 space-y-0.5 text-xs text-muted">
                  {v.outcome.deposits.map((d) => (
                    <li key={d.termId}>
                      <span className="font-mono tabular-nums">
                        {fmt(d.assets)}
                      </span>{" "}
                      <span className="font-mono text-subtle tabular-nums">
                        (
                        {percentOf(
                          d.assets,
                          v.outcome.kind === "cast"
                            ? stakeOf(v.outcome.deposits)
                            : 0n,
                        )}
                        )
                      </span>{" "}
                      on {entryLabel(d.termId)}
                    </li>
                  ))}
                  {v.outcome.dropped.map((d) => (
                    <li key={`dropped:${d.termId}`} className="text-warning">
                      Left out: they already hold{" "}
                      {d.holds === "for" ? "FOR" : "AGAINST"} on{" "}
                      {entryLabel(d.termId)}.
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="mt-1 text-sm text-warning">
                Not cast: {reasonOf(v.outcome)}
              </p>
            )}
          </li>
        ))}
      </ul>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(cast);
        }}
        className="mt-4 space-y-2 border-t border-edge pt-4"
      >
        {!data.hasSplit && (
          <p className="text-sm text-muted">
            You haven’t voted on this quest yet. Vote for yourself above; your
            split is then repeated for the voices you carry.
          </p>
        )}
        <SubmitButton
          busy={state.kind === "busy"}
          authenticated={authenticated}
          disabled={!data.plan.call}
          busyLabel="Casting…"
        >
          Cast for my delegators{casting.length > 0 ? ` (${fmt(total)})` : ""}
        </SubmitButton>
        {state.kind === "error" && <TxError message={state.message} />}
        {state.kind === "done" && lastCast && (
          <div role="status" className="text-sm text-primary">
            Cast for{" "}
            {lastCast.casts.map((c, i) => (
              <span key={c.owner}>
                {i > 0 && ", "}
                <span className="font-mono">{shortAddress(c.owner)}</span> (
                {fmt(c.amount)})
              </span>
            ))}
            .{" "}
            <a
              href={`${BLOCK_EXPLORER_URL}/tx/${lastCast.hash}`}
              target="_blank"
              rel="noreferrer"
              className="underline hover:text-primary/80"
            >
              View transaction ↗
            </a>
          </div>
        )}
      </form>
    </section>
  );
}
