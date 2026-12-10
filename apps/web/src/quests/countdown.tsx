import { useEffect, useState } from "react";

const UNITS = [
  { label: "days", ms: 86_400_000 },
  { label: "hours", ms: 3_600_000 },
  { label: "minutes", ms: 60_000 },
  { label: "seconds", ms: 1_000 },
] as const;

/**
 * Live countdown to `target`. Rendered on the client only (the server's clock
 * and time zone differ from the visitor's). Calls `onDone` once it reaches 0.
 */
export function Countdown({
  target,
  onDone,
}: {
  target: Date;
  onDone?: () => void;
}) {
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const left = now === null ? null : Math.max(0, target.getTime() - now);
  useEffect(() => {
    if (left === 0) onDone?.();
  }, [left === 0]); // eslint-disable-line react-hooks/exhaustive-deps

  let rest = left ?? 0;
  const parts = UNITS.map((u) => {
    const v = Math.floor(rest / u.ms);
    rest -= v * u.ms;
    return { label: u.label, value: v };
  });

  return (
    <div
      className="grid grid-cols-4 gap-2 sm:gap-3"
      role="timer"
      aria-live="off"
    >
      {parts.map((p) => (
        <div
          key={p.label}
          className="rounded-xl border border-white/10 bg-black/30 px-2 py-3 text-center sm:px-4 sm:py-4"
        >
          <div className="font-mono text-3xl font-semibold text-white tabular-nums sm:text-5xl">
            {left === null ? "--" : String(p.value).padStart(2, "0")}
          </div>
          <div className="mt-1 text-[11px] tracking-wider text-white/45 uppercase sm:text-xs">
            {p.label}
          </div>
        </div>
      ))}
    </div>
  );
}
