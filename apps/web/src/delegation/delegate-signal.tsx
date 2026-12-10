import type { DelegateSignal as Signal } from "@intuition-box/core/delegation/delegate-signal";

/** What the signal line shows for one delegate: still reading, unreadable, or its votes. */
export type SignalView =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; signal: Signal | undefined };

/**
 * The signal on a delegate (ADR 0021, spec/plan/profile.md "Decided" 2): one
 * line, "Voted on 3 of the last 5 quests", that opens to its whole split on
 * each quest as it stood when the quest ended: every entry it held, FOR and
 * AGAINST with the same weight, each with its share of its stake, and a mark
 * on the entries that finished in the top 3. It reads the delegate's personal
 * positions, not the voices it carries.
 */
export function DelegateSignal({ view }: { view: SignalView }) {
  if (view.kind === "loading")
    return (
      <p className="text-xs text-white/45">
        Reading its positions on the last quests…
      </p>
    );
  if (view.kind === "error") {
    return (
      <p role="alert" className="text-xs text-ib-red">
        Its past votes couldn’t be read: {view.message}
      </p>
    );
  }
  const signal = view.signal;
  if (!signal || signal.votes.length === 0) {
    return (
      <p className="text-xs text-white/45">
        No quest has ended yet, so there are no past votes to show.
      </p>
    );
  }
  return (
    <details className="group text-xs text-white/60">
      <summary className="inline-flex cursor-pointer list-none items-center gap-2 rounded-full focus-visible:ring-2 focus-visible:ring-white/40 focus-visible:outline-hidden [&::-webkit-details-marker]:hidden">
        <span
          aria-hidden
          className="text-white/40 transition-transform group-open:rotate-90"
        >
          ›
        </span>
        <span>
          Voted on{" "}
          <span className="font-mono text-white/80 tabular-nums">
            {signal.voted}
          </span>{" "}
          of the last {signal.votes.length}{" "}
          {signal.votes.length === 1 ? "quest" : "quests"}
        </span>
      </summary>
      <p className="mt-2 pl-5 text-white/45">
        Its positions when each quest ended, as a share of its stake on that
        quest.
      </p>
      <ul className="mt-2 space-y-2 pl-5">
        {signal.votes.map((v) => (
          <li key={v.questId}>
            <span className="text-white/70">{v.title}</span>
            {v.positions.length === 0 ? (
              <span className="ml-2 text-white/45">Did not vote</span>
            ) : (
              <ul className="mt-1 space-y-1">
                {v.positions.map((p) => (
                  <li
                    key={`${p.entryId}:${p.side}`}
                    className="flex flex-wrap items-baseline gap-x-2"
                  >
                    <span
                      className={`w-[4.5rem] rounded-full border px-2 py-0.5 text-center text-[11px] font-medium ${
                        p.side === "for"
                          ? "border-ib-brand/30 bg-ib-brand/10 text-ib-brand"
                          : "border-ib-orange/30 bg-ib-orange/10 text-ib-orange"
                      }`}
                    >
                      {p.side === "for" ? "FOR" : "AGAINST"}
                    </span>
                    <span className="text-white/80">{p.label}</span>
                    <span className="font-mono text-white/80 tabular-nums">
                      {p.percent} %
                    </span>
                    {p.top3 && (
                      <span className="rounded-full border border-white/20 px-2 py-0.5 text-white/70">
                        Top 3
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}
