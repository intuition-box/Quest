import { useEffect, useEffectEvent } from "react";

import { useNow } from "@/lib/use-now";

const UNITS = [
  { label: "days", ms: 86_400_000 },
  { label: "hours", ms: 3_600_000 },
  { label: "minutes", ms: 60_000 },
  { label: "seconds", ms: 1_000 },
] as const;

/**
 * Live countdown to `target`, on the shared clock: the server renders it at
 * the time it rendered the page. Calls `onDone` once it reaches 0.
 */
export function Countdown({
  target,
  onDone,
}: {
  target: Date;
  onDone?: () => void;
}) {
  const left = Math.max(0, target.getTime() - useNow());
  const done = useEffectEvent(() => onDone?.());
  const over = left === 0;
  useEffect(() => {
    if (over) done();
  }, [over]);

  // each unit counts what the larger one above it leaves
  const parts = UNITS.map((u, i) => ({
    label: u.label,
    value: Math.floor((i === 0 ? left : left % UNITS[i - 1].ms) / u.ms),
  }));

  return (
    <div
      className="grid grid-cols-4 gap-2 sm:gap-3"
      role="timer"
      aria-live="off"
    >
      {parts.map((p) => (
        <div
          key={p.label}
          className="rounded-lg border border-edge bg-foundation px-2 py-3 text-center sm:px-4 sm:py-4"
        >
          <div className="font-mono text-3xl font-semibold text-contrast tabular-nums sm:text-5xl">
            {String(p.value).padStart(2, "0")}
          </div>
          <div className="mt-1 text-xs tracking-wider text-subtle uppercase sm:text-xs">
            {p.label}
          </div>
        </div>
      ))}
    </div>
  );
}
