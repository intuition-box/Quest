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
      <p className="text-xs text-subtle">
        Reading its positions on the last quests…
      </p>
    );
  if (view.kind === "error") {
    return (
      <p role="alert" className="text-xs text-danger">
        Its past votes couldn’t be read: {view.message}
      </p>
    );
  }
  const signal = view.signal;
  if (!signal || signal.votes.length === 0) {
    return (
      <p className="text-xs text-subtle">
        No quest has ended yet, so there are no past votes to show.
      </p>
    );
  }
  return (
    <details className="group text-xs text-muted">
      <summary className="inline-flex cursor-pointer list-none items-center gap-2 rounded-full focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:outline-hidden [&::-webkit-details-marker]:hidden">
        <span
          aria-hidden
          className="text-subtle transition-transform group-open:rotate-90"
        >
          ›
        </span>
        <span>
          Voted on{" "}
          <span className="font-mono text-contrast tabular-nums">
            {signal.voted}
          </span>{" "}
          of the last {signal.votes.length}{" "}
          {signal.votes.length === 1 ? "quest" : "quests"}
        </span>
      </summary>
      <p className="mt-2 pl-5 text-subtle">
        Its positions when each quest ended, as a share of its stake on that
        quest.
      </p>
      <ul className="mt-2 space-y-2 pl-5">
        {signal.votes.map((v) => (
          <li key={v.questId}>
            <span className="text-muted">{v.title}</span>
            {v.positions.length === 0 ? (
              <span className="ml-2 text-subtle">Did not vote</span>
            ) : (
              <ul className="mt-1 space-y-1">
                {v.positions.map((p) => (
                  <li
                    key={`${p.entryId}:${p.side}`}
                    className="flex flex-wrap items-baseline gap-x-2"
                  >
                    <span
                      className={`w-18 rounded-full border px-2 py-0.5 text-center text-xs font-medium ${
                        p.side === "for"
                          ? "border-primary/30 bg-primary/10 text-primary"
                          : "border-warning/30 bg-warning/10 text-warning"
                      }`}
                    >
                      {p.side === "for" ? "FOR" : "AGAINST"}
                    </span>
                    <span className="text-contrast">{p.label}</span>
                    <span className="font-mono text-contrast tabular-nums">
                      {p.percent} %
                    </span>
                    {p.top3 && (
                      <span className="rounded-full border border-line px-2 py-0.5 text-muted">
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
