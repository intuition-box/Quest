import { useEffect, useMemo, useRef, useState } from "react";

/*
 * The animated vote-flow scene of the governance explainer
 * (explainer.dao.intuition.box, `FlowScene.tsx` and `Liquid.tsx`), adapted to
 * Quest: twelve members on the left, delegates in the middle, the quest on the
 * right. Each step says where every voice goes; the drawing tweens between
 * steps. What Quest changes: a member splits its voice between two delegates,
 * a member who votes keeps its delegates beside its own vote, and the quest
 * is numbered and changes: a delegation covers every quest, or one only.
 */

type Target = "quest" | "A" | "B" | "C";

type Step = {
  caption: string;
  sub: string;
  /** Where each member's voice goes: two halves. The same target twice is a whole voice. */
  members: Array<[Target, Target]>;
  /** Members who voted themselves: their own vote goes straight to the quest, their delegates only back it. */
  voted?: number[];
  /** Where each delegate sends what it carries. Missing means it stakes on the quest. */
  route?: Partial<Record<"A" | "B" | "C", Target>>;
  /** Members whose second half goes to a delegate named for this quest only: drawn in another colour. */
  scoped?: number[];
  /** The quest the voices go to: its number, and what to say of it. */
  quest: { n: number; note: string };
};

const W = 1000;
const H = 560;
const QUEST = { x: 900, y: 280 };
const TWEEN_MS = 900;

// Members on a loose arc on the left. Fixed jitter so the layout never moves.
const MEMBERS = Array.from({ length: 12 }, (_, i) => {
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

const DIRECT: [Target, Target] = ["quest", "quest"];
/** Every member votes itself, except those listed: `[member indexes, first half, second half]`. */
const lend = (
  ...groups: Array<[number[], Target, Target]>
): Array<[Target, Target]> =>
  MEMBERS.map((_, i) => {
    const hit = groups.find(([idx]) => idx.includes(i));
    return hit ? [hit[1], hit[2]] : DIRECT;
  });

const SPLIT = lend(
  [[0, 1, 2, 3], "A", "A"],
  [[4, 5], "A", "B"],
  [[7, 8, 9], "B", "B"],
);

const NOW = { n: 7, note: "this week" };
const NEXT = { n: 8, note: "next week" };
const AFTER = { n: 9, note: "the week after" };
/** The five members who, for quest 8 only, add B. */
const ONE_QUEST = [0, 1, 3, 4, 5];

const STEPS: Step[] = [
  {
    caption: "Every member has one voice on each quest.",
    sub: "Whatever the amount staked, a member weighs the same. Everyone can vote directly.",
    members: lend(),
    quest: NOW,
  },
  {
    caption: "Everyone names delegates.",
    sub: "Seven members give their whole voice to A or to B. Two split theirs between both. The others voted themselves this week.",
    members: SPLIT,
    quest: NOW,
  },
  {
    caption: "Vote yourself, and your vote leads.",
    sub: "One member votes on this quest. Their delegates still add a little beside it, never against it.",
    members: SPLIT,
    voted: [2],
    quest: NOW,
  },
  {
    caption: "A delegate has delegates too.",
    sub: "A trusts C and passes on everything A carries. The voices lent to A follow.",
    members: SPLIT,
    voted: [2],
    route: { A: "C" },
    quest: NOW,
  },
  {
    caption: "Trust forms chains.",
    sub: "B passes on to C as well. C now carries most of the room: a reason to spread your voice between several delegates.",
    members: SPLIT,
    voted: [2],
    route: { A: "C", B: "C" },
    quest: NOW,
  },
  {
    caption: "A new week, a new quest: your delegates are still there.",
    sub: "By default a delegation covers every quest. Nothing to sign again: the same people stake for you on quest 8.",
    members: SPLIT,
    quest: NEXT,
  },
  {
    caption: "Or name someone for one quest only.",
    sub: "Quest 8 is about a subject B knows well. Five members add B for this quest alone, beside the delegates they keep for every quest.",
    members: lend(
      [ONE_QUEST, "A", "B"],
      [[2], "A", "A"],
      [[7, 8, 9], "B", "B"],
    ),
    scoped: ONE_QUEST,
    quest: NEXT,
  },
  {
    caption: "The quest ends, and so does that delegation.",
    sub: "On quest 9 those five voices are back with their usual delegates. The one for every quest never stopped.",
    members: SPLIT,
    quest: AFTER,
  },
  {
    caption: "On every quest, the last day is yours alone.",
    sub: "Delegates stop one day before the end. Any member can still change or withdraw what was staked for them.",
    members: SPLIT,
    voted: [2, 4, 8],
    quest: { ...AFTER, note: "last day" },
  },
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
      setValue(target);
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
  return value;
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

/** The scene's steps, as the onboarding's timeline lists them. */
export const VOTE_FLOW_STEPS: readonly string[] = STEPS.map((x) => x.caption);

/** The scene at one step; the onboarding's timeline moves it. */
export function VoteFlowScene({ step }: { step: number }) {
  const [reduced, setReduced] = useState(false);
  // read after mount: the server knows no motion preference
  useEffect(
    () =>
      setReduced(window.matchMedia("(prefers-reduced-motion: reduce)").matches),
    [],
  );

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
        className="block h-auto max-h-[52vh] w-full text-white"
      >
        <g
          aria-hidden
          fontSize={13}
          letterSpacing="0.1em"
          textAnchor="middle"
          className="fill-white/30 font-mono uppercase"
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
                ? "stroke-white/30"
                : voted.has(i)
                  ? "stroke-ib-brand/35"
                  : scoped.has(i) && half === 1
                    ? "stroke-ib-purple"
                    : "stroke-ib-brand";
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
                className="fill-none stroke-white"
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
              className={`${flowing} ${routeOf(s, d.id) === "quest" ? "stroke-white/40" : "stroke-ib-brand"}`}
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
              className={`transition-[fill] duration-500 ${!lending ? "fill-white" : scoped.has(i) ? "fill-ib-purple" : "fill-ib-brand"}`}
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
                className="fill-ib-card stroke-ib-brand"
              />
              <text
                x={d.x}
                y={d.y + 7}
                textAnchor="middle"
                fontSize={20}
                fontWeight={700}
                className="fill-white"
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
                className="fill-ib-brand stroke-ib-card font-mono [paint-order:stroke]"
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
            className="fill-ib-card stroke-white/25"
          />
        ))}
        <rect
          x={QUEST.x - 34}
          y={QUEST.y - 34}
          width={68}
          height={68}
          rx={8}
          className="fill-white"
        />
        <text
          x={QUEST.x}
          y={QUEST.y + 9}
          textAnchor="middle"
          fontSize={28}
          fontWeight={800}
          className="fill-ib-card"
        >
          {MEMBERS.length + DELEGATES.length}
        </text>
        <text
          x={QUEST.x}
          y={QUEST.y + 62}
          textAnchor="middle"
          fontSize={13}
          letterSpacing="0.08em"
          className="fill-white/30 font-mono uppercase"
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
            className={s.quest.n === NOW.n ? "fill-ib-brand" : "fill-white"}
          />
          <text
            x={QUEST.x}
            y={QUEST.y - 99}
            textAnchor="middle"
            fontSize={19}
            fontWeight={700}
            className="fill-ib-brand-dark"
          >
            Quest {s.quest.n}
          </text>
          <text
            x={QUEST.x}
            y={QUEST.y - 79}
            textAnchor="middle"
            fontSize={13}
            className="fill-ib-brand-dark/70 font-mono"
          >
            {s.quest.note}
          </text>
        </g>
      </svg>

      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-white/55">
        {[
          ["bg-white", "your own vote"],
          ["bg-ib-brand", "a delegate, for every quest"],
          ["bg-ib-purple", "a delegate, for this quest only"],
        ].map(([cls, label]) => (
          <li key={label} className="flex items-center gap-2">
            <span aria-hidden className={`h-0.5 w-5 rounded-full ${cls}`} />
            {label}
          </li>
        ))}
      </ul>

      <div className="mt-4 min-h-[5.5rem]" aria-live="polite">
        <p className="text-xl leading-snug font-semibold tracking-tight text-white sm:text-2xl">
          {s.caption}
        </p>
        <p className="mt-1 max-w-[70ch] text-[15px] leading-relaxed text-ib-text">
          {s.sub}
        </p>
      </div>
    </div>
  );
}
