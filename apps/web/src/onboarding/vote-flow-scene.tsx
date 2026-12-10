import { useEffect, useMemo, useRef, useState } from "react";

import { useMediaQuery } from "@/lib/use-media-query";

import {
  MEMBER_COUNT,
  NOW,
  STEPS,
  type Step,
  type Target,
} from "./vote-flow-steps";

/*
 * The animated vote-flow scene of the governance explainer
 * (explainer.dao.intuition.box, `FlowScene.tsx` and `Liquid.tsx`), adapted to
 * Quest: twelve members on the left, delegates in the middle, the quest on the
 * right. Each step says where every voice goes; the drawing tweens between
 * steps. What Quest changes: a member splits its voice between two delegates,
 * a member who votes keeps its delegates beside its own vote, and the quest
 * is numbered and changes: a delegation covers every quest, or one only.
 */

const W = 1000;
const H = 560;
const QUEST = { x: 900, y: 280 };
const TWEEN_MS = 900;

// Members on a loose arc on the left. Fixed jitter so the layout never moves.
const MEMBERS = Array.from({ length: MEMBER_COUNT }, (_, i) => {
  const t = i / 11;
  const jitter = [0, 18, -12, 22, -6, 14, -20, 8, -14, 20, -8, 12][i];
  return { x: 110 + Math.sin(t * Math.PI) * 80 + jitter, y: 50 + t * 460 };
});

// Above and below the fan of direct votes, so a direct vote never crosses a delegate.
const DELEGATES: Array<{ id: "A" | "B" | "C"; x: number; y: number }> = [
  { id: "A", x: 450, y: 95 },
  { id: "B", x: 450, y: 470 },
  { id: "C", x: 690, y: 150 },
];

const COLUMNS = [
  { label: "members", x: 150 },
  { label: "delegates", x: 450 },
  { label: "their delegate", x: 690 },
  { label: "the quest", x: 900 },
];

const routeOf = (s: Step, d: "A" | "B" | "C"): Target =>
  s.route?.[d] ?? "quest";

/** Voices each delegate carries: its own, the halves members lent, and what other delegates passed on. */
function weights(s: Step) {
  const voted = new Set(s.voted ?? []);
  const held = (d: string): number =>
    1 +
    s.members.reduce(
      (sum, halves, i) =>
        sum + (voted.has(i) ? 0 : halves.filter((t) => t === d).length / 2),
      0,
    ) +
    DELEGATES.filter((x) => routeOf(s, x.id) === d).reduce(
      (sum, x) => sum + held(x.id),
      0,
    );
  return Object.fromEntries(DELEGATES.map((d) => [d.id, held(d.id)])) as Record<
    "A" | "B" | "C",
    number
  >;
}

const radius = (w: number) => 10 + Math.sqrt(w) * 5;
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const voices = (n: number) =>
  `${Number.isInteger(n) ? n : n.toFixed(1)} ${n === 1 ? "voice" : "voices"}`;

function useTween(target: number[], instant: boolean) {
  const [value, setValue] = useState(target);
  const cur = useRef(target);
  useEffect(() => {
    if (instant) {
      cur.current = target;
      return;
    }
    const from = cur.current;
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const k = ease(Math.min(1, (now - start) / TWEEN_MS));
      const next = target.map((v, i) => from[i] + (v - from[i]) * k);
      cur.current = next;
      setValue(next);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, instant]);
  // with no motion the drawing jumps to the step
  return instant ? target : value;
}

/** Cubic from (x1,y1) to (x2,y2): bend 0 is a straight line, bend 1 an S-curve. */
function curve(x1: number, y1: number, x2: number, y2: number, bend = 1) {
  const mx = (x1 + x2) / 2;
  const mix = (a: number, b: number) => a + (b - a) * bend;
  return `M${x1},${y1} C${mix(x1 + (x2 - x1) / 3, mx)},${mix(y1 + (y2 - y1) / 3, y1)} ${mix(x1 + ((x2 - x1) * 2) / 3, mx)},${mix(y1 + ((y2 - y1) * 2) / 3, y2)} ${x2},${y2}`;
}

const point = (t: Target) =>
  t === "quest" ? QUEST : DELEGATES.find((d) => d.id === t)!;
const flowing =
  "fill-none [stroke-dasharray:2_7] [stroke-linecap:round] motion-safe:animate-[quest-flow_1.2s_linear_infinite]";

/** The scene at one step; the onboarding's timeline moves it. */
export function VoteFlowScene({ step }: { step: number }) {
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");

  const s = STEPS[Math.min(Math.max(step, 0), STEPS.length - 1)];
  const w = useMemo(() => weights(s), [s]);
  const voted = useMemo(() => new Set(s.voted ?? []), [s]);
  const scoped = useMemo(() => new Set(s.scoped ?? []), [s]);

  // Flat list the drawing tweens: per edge [end x, end y, bend], then the delegates' radii.
  const target = useMemo(() => {
    const edge = (t: Target) => [point(t).x, point(t).y, t === "quest" ? 0 : 1];
    return [
      ...s.members.flatMap(([a, b]) => [...edge(a), ...edge(b)]),
      ...DELEGATES.flatMap((d) => edge(routeOf(s, d.id))),
      ...DELEGATES.map((d) => radius(w[d.id])),
    ];
  }, [s, w]);
  const v = useTween(target, reduced);
  const END = MEMBERS.length * 6;
  const RAD = END + DELEGATES.length * 3;

  return (
    <div>
      <style>
        {
          "@keyframes quest-flow { to { stroke-dashoffset: -18; } } @keyframes quest-tag { from { opacity: 0; transform: translateY(8px); } }"
        }
      </style>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`${s.caption} ${s.sub}`}
        className="block h-auto max-h-[52vh] w-full text-contrast"
      >
        <g
          aria-hidden
          fontSize={13}
          letterSpacing="0.1em"
          textAnchor="middle"
          className="fill-subtle font-mono uppercase"
        >
          {COLUMNS.map((c) => (
            <text key={c.label} x={c.x} y={H - 4}>
              {c.label}
            </text>
          ))}
        </g>

        {MEMBERS.flatMap((m, i) =>
          [0, 1].map((half) => {
            const to = s.members[i][half];
            const o = (i * 2 + half) * 3;
            // a member who voted keeps its delegates, as thin backing lines
            const cls =
              to === "quest"
                ? "stroke-subtle"
                : voted.has(i)
                  ? "stroke-primary/35"
                  : scoped.has(i) && half === 1
                    ? "stroke-(--wave-indigo-400)"
                    : "stroke-primary";
            return (
              <path
                key={`m${i}-${half}`}
                d={curve(m.x, m.y, v[o], v[o + 1], v[o + 2])}
                strokeWidth={to === "quest" ? 1.6 : voted.has(i) ? 1.4 : 2.2}
                className={`${flowing} ${cls}`}
              />
            );
          }),
        )}
        {MEMBERS.map(
          (m, i) =>
            voted.has(i) && (
              <path
                key={`own${i}`}
                d={curve(m.x, m.y, QUEST.x, QUEST.y, 0)}
                strokeWidth={2.6}
                className="fill-none stroke-contrast"
              />
            ),
        )}
        {DELEGATES.map((d, j) => {
          const o = END + j * 3;
          return (
            <path
              key={`e${d.id}`}
              d={curve(d.x, d.y, v[o], v[o + 1], v[o + 2])}
              strokeWidth={3}
              className={`${flowing} ${routeOf(s, d.id) === "quest" ? "stroke-subtle" : "stroke-primary"}`}
            />
          );
        })}

        {MEMBERS.map((m, i) => {
          const lending =
            !voted.has(i) && s.members[i].some((t) => t !== "quest");
          return (
            <circle
              key={`c${i}`}
              cx={m.x}
              cy={m.y}
              r={9}
              className={`transition-[fill] duration-(--duration-lg) ${!lending ? "fill-contrast" : scoped.has(i) ? "fill-(--wave-indigo-400)" : "fill-primary"}`}
            />
          );
        })}

        {DELEGATES.map((d, j) => {
          const r = v[RAD + j];
          const to = routeOf(s, d.id);
          return (
            <g key={`d${d.id}`}>
              <circle
                cx={d.x}
                cy={d.y}
                r={r}
                strokeWidth={3}
                strokeDasharray={to === "quest" ? undefined : "5 4"}
                className="fill-surface stroke-primary"
              />
              <text
                x={d.x}
                y={d.y + 7}
                textAnchor="middle"
                fontSize={20}
                fontWeight={700}
                className="fill-contrast"
              >
                {d.id}
              </text>
              <text
                x={d.x}
                y={d.y - r - 12}
                textAnchor="middle"
                fontSize={17}
                strokeWidth={8}
                strokeLinejoin="round"
                className="fill-primary stroke-surface font-mono [paint-order:stroke]"
              >
                {to === "quest"
                  ? voices(w[d.id])
                  : `${voices(w[d.id])} → ${to}`}
              </text>
            </g>
          );
        })}

        {/* the quests to come, behind this one: a delegation for every quest reaches them too */}
        {[2, 1].map((k) => (
          <rect
            key={k}
            x={QUEST.x - 34 + k * 9}
            y={QUEST.y - 34 - k * 9}
            width={68}
            height={68}
            rx={8}
            strokeWidth={1.5}
            className="fill-surface stroke-subtle"
          />
        ))}
        <rect
          x={QUEST.x - 34}
          y={QUEST.y - 34}
          width={68}
          height={68}
          rx={8}
          className="fill-contrast"
        />
        <text
          x={QUEST.x}
          y={QUEST.y + 9}
          textAnchor="middle"
          fontSize={28}
          fontWeight={800}
          className="fill-surface"
        >
          {MEMBERS.length + DELEGATES.length}
        </text>
        <text
          x={QUEST.x}
          y={QUEST.y + 62}
          textAnchor="middle"
          fontSize={13}
          letterSpacing="0.08em"
          className="fill-subtle font-mono uppercase"
        >
          voices counted
        </text>
        <g
          key={`${s.quest.n}-${s.quest.note}`}
          className="motion-safe:animate-[quest-tag_0.5s_ease-out_both]"
        >
          <rect
            x={QUEST.x - 92}
            y={QUEST.y - 122}
            width={184}
            height={54}
            rx={12}
            className={s.quest.n === NOW.n ? "fill-primary" : "fill-contrast"}
          />
          <text
            x={QUEST.x}
            y={QUEST.y - 99}
            textAnchor="middle"
            fontSize={19}
            fontWeight={700}
            className="fill-white"
          >
            Quest {s.quest.n}
          </text>
          <text
            x={QUEST.x}
            y={QUEST.y - 79}
            textAnchor="middle"
            fontSize={13}
            className="fill-white/70 font-mono"
          >
            {s.quest.note}
          </text>
        </g>
      </svg>

      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-muted">
        {[
          ["bg-contrast", "your own vote"],
          ["bg-primary", "a delegate, for every quest"],
          ["bg-(--wave-indigo-400)", "a delegate, for this quest only"],
        ].map(([cls, label]) => (
          <li key={label} className="flex items-center gap-2">
            <span aria-hidden className={`h-0.5 w-5 rounded-full ${cls}`} />
            {label}
          </li>
        ))}
      </ul>

      <div className="mt-4 min-h-22" aria-live="polite">
        <p className="text-xl leading-snug font-semibold tracking-tight text-contrast sm:text-2xl">
          {s.caption}
        </p>
        <p className="mt-1 max-w-prose text-base leading-relaxed text-muted">
          {s.sub}
        </p>
      </div>
    </div>
  );
}
