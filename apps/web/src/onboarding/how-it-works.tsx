import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";

import {
  DELEGATE_CLOSES,
  DELEGATE_OPENS,
} from "@intuition-box/core/delegation/quest-vote-enforcer";

import { VOTE_FLOW_STEPS, VoteFlowScene } from "./vote-flow-scene";

const DAY = 86_400n;
/** A quest runs a week (home page: "One quest a week"); the two offsets come from the enforcer. */
const QUEST_DAYS = 7;
const OPENS_DAY = Number(DELEGATE_OPENS / DAY);
const CLOSES_DAYS = Number(DELEGATE_CLOSES / DAY);

const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

/** You, your voice split between three delegates, one of whom passes it on. */
function SplitDiagram() {
  const delegates = [
    { y: 34, share: "50 %", width: 5 },
    { y: 100, share: "30 %", width: 3.2 },
    { y: 166, share: "20 %", width: 2.2 },
  ];
  return (
    <svg
      viewBox="0 0 520 200"
      role="img"
      aria-label="Your voice goes to three delegates in shares of 50, 30 and 20 percent. One of them passes its share on to someone else."
      className="block h-auto w-full max-w-[520px] text-white"
    >
      <g fontSize="13" fill="currentColor" style={{ fontFamily: "inherit" }}>
        {delegates.map((d) => (
          <g key={d.y}>
            <path
              d={`M70 100 C 150 100, 150 ${d.y}, 236 ${d.y}`}
              fill="none"
              className="stroke-ib-brand"
              strokeOpacity={0.75}
              strokeWidth={d.width}
              strokeLinecap="round"
            />
            <circle
              cx={256}
              cy={d.y}
              r={17}
              fill="none"
              stroke="currentColor"
              strokeOpacity={0.5}
              strokeWidth={1.5}
            />
            <text x={286} y={d.y + 5} className="font-mono" fillOpacity={0.9}>
              {d.share}
            </text>
          </g>
        ))}
        <path
          d="M340 166 L 424 166"
          fill="none"
          className="stroke-ib-brand"
          strokeOpacity={0.75}
          strokeWidth={2.2}
          strokeDasharray="5 5"
          strokeLinecap="round"
        />
        <circle
          cx={444}
          cy={166}
          r={17}
          fill="none"
          stroke="currentColor"
          strokeOpacity={0.5}
          strokeWidth={1.5}
          strokeDasharray="4 4"
        />
        <text
          x={444}
          y={137}
          textAnchor="middle"
          fontSize={12}
          fillOpacity={0.55}
        >
          passed on
        </text>
        <circle cx={48} cy={100} r={24} className="fill-ib-brand" />
        <text
          x={48}
          y={105}
          textAnchor="middle"
          fontWeight={600}
          className="fill-ib-brand-dark"
        >
          You
        </text>
      </g>
    </svg>
  );
}

/** A quest's week, cut where the enforcer opens and closes the delegates' window. */
function WeekTimeline() {
  const phases = [
    {
      span: OPENS_DAY,
      title: "You vote",
      sub: `Days 1 to ${OPENS_DAY}`,
      cls: "bg-white/10 text-white",
    },
    {
      span: QUEST_DAYS - OPENS_DAY - CLOSES_DAYS,
      title: "Your delegates vote for you",
      sub: `Days ${OPENS_DAY + 1} to ${QUEST_DAYS - CLOSES_DAYS}`,
      cls: "bg-ib-brand/20 text-ib-brand",
    },
    {
      span: CLOSES_DAYS,
      title: "You only",
      sub: CLOSES_DAYS === 1 ? "Last day" : `Last ${days(CLOSES_DAYS)}`,
      cls: "bg-white/10 text-white",
    },
  ];
  return (
    <div>
      <ol className="flex w-full gap-1.5" aria-label="The phases of a quest">
        {phases.map((p) => (
          <li
            key={p.title}
            style={{ flexGrow: p.span, flexBasis: 0 }}
            className={`min-w-0 rounded-lg px-3 py-3 ${p.cls}`}
          >
            <span className="block text-sm leading-snug font-medium">
              {p.title}
            </span>
            <span className="mt-0.5 block font-mono text-[11px] opacity-70">
              {p.sub}
            </span>
          </li>
        ))}
      </ol>
      <div aria-hidden className="mt-1.5 flex gap-1.5">
        {Array.from({ length: QUEST_DAYS }, (_, i) => (
          <span key={i} className="h-1 flex-1 rounded-full bg-white/10" />
        ))}
      </div>
    </div>
  );
}

function Limits() {
  const list = (title: string, items: string[], mark: string, cls: string) => (
    <div>
      <h4 className="text-xs font-medium tracking-[0.14em] text-white/45 uppercase">
        {title}
      </h4>
      <ul className="mt-2 space-y-2">
        {items.map((item) => (
          <li
            key={item}
            className="flex gap-2.5 text-sm leading-snug text-white/85"
          >
            <span aria-hidden className={`mt-px font-mono ${cls}`}>
              {mark}
            </span>
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
  return (
    <div className="grid gap-6 sm:grid-cols-2">
      {list(
        "A delegate can",
        [
          "Stake for you once per quest, with their own split",
          "Spend up to their share of your budget per quest",
          "Pass your voice on to their own delegates",
        ],
        "+",
        "text-ib-brand",
      )}
      {list(
        "A delegate cannot",
        [
          "Withdraw anything: your account only deposits, in your name",
          "Go past the cap you set",
          "Vote on the last day, or stop you from changing their vote",
        ],
        "−",
        "text-ib-orange",
      )}
    </div>
  );
}

/** What a quest is, as a ledger: the few numbers that define it. */
function QuestFacts() {
  const rows = [
    ["Every week", "one quest"],
    ["Open to", "anyone in the community"],
    ["Reward", "$250"],
    ["Shared between", "the top three entries"],
  ];
  return (
    <dl className="divide-y divide-white/[0.07]">
      {rows.map(([k, v]) => (
        <div
          key={k}
          className="flex items-baseline justify-between gap-4 py-2.5"
        >
          <dt className="text-sm text-white/50">{k}</dt>
          <dd className="text-right font-medium text-white">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** An example of the split members vote: three winners, the $250 in proportion to their scores. */
function RewardSplit() {
  const entries = [
    { name: "Entry A", share: 52 },
    { name: "Entry B", share: 31 },
    { name: "Entry C", share: 17 },
  ];
  return (
    <div>
      <p className="text-xs text-white/45">
        Example: how members’ votes split the reward
      </p>
      <ul className="mt-3 space-y-3">
        {entries.map((e) => (
          <li key={e.name}>
            <div className="flex items-baseline justify-between text-sm">
              <span className="text-white/85">{e.name}</span>
              <span className="font-mono text-white tabular-nums">
                {e.share} %{" "}
                <span className="text-white/45">
                  · ${((250 * e.share) / 100).toFixed(2)}
                </span>
              </span>
            </div>
            <div aria-hidden className="mt-1.5 h-2 rounded-full bg-white/10">
              <div
                className="h-2 rounded-full bg-ib-brand"
                style={{ width: `${e.share}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The two classic ways, five members on the left and the decision on the right (explainer, "Two classic ways"). */
function ClassicWays() {
  const ys = [14, 32, 50, 68, 86];
  const way = (name: string, line: string, cost: string, rep: boolean) => (
    <div>
      <svg
        viewBox="0 0 160 100"
        aria-hidden
        className="block h-auto w-full max-w-[200px] text-white"
      >
        <g
          fill="none"
          stroke="currentColor"
          strokeOpacity={0.45}
          strokeWidth={1.2}
        >
          {ys.map((y) => (
            <line key={y} x1={18} y1={y} x2={rep ? 80 : 142} y2={50} />
          ))}
        </g>
        {rep && (
          <line
            x1={80}
            y1={50}
            x2={142}
            y2={50}
            className="stroke-ib-brand"
            strokeWidth={4}
          />
        )}
        {ys.map((y) => (
          <circle
            key={y}
            cx={18}
            cy={y}
            r={5}
            fill="currentColor"
            fillOpacity={0.85}
          />
        ))}
        {rep && <circle cx={80} cy={50} r={7} className="fill-ib-brand" />}
        <rect
          x={136}
          y={40}
          width={20}
          height={20}
          rx={3}
          fill="none"
          stroke="currentColor"
          strokeWidth={1.5}
        />
      </svg>
      <h4 className="mt-3 font-medium text-white">{name}</h4>
      <p className="mt-1 text-sm leading-snug text-white/75">{line}</p>
      <p className="mt-1.5 text-sm leading-snug text-ib-orange">{cost}</p>
    </div>
  );
  return (
    <div className="grid gap-6 sm:grid-cols-2">
      {way(
        "Direct",
        "Everyone votes on everything.",
        "Nobody has time to read every proposal, so turnout collapses.",
        false,
      )}
      {way(
        "Representative",
        "You pick one person to vote on everything for you.",
        "One person holds your voice on every subject, whether they know it or not.",
        true,
      )}
    </div>
  );
}

/** What most DAOs' delegation does, against what Quest does: the same four questions. */
function TodayVsQuest() {
  const rows = [
    [
      "Who can hold your vote",
      "One delegate, with all your weight",
      "Several delegates, each a share you set",
    ],
    ["Can they pass it on", "No: one hop", "Yes: trust forms chains"],
    [
      "On what",
      "Every proposal, until you switch",
      "Every quest, or one quest only",
    ],
    [
      "When you disagree",
      "Move your whole weight elsewhere",
      "Vote yourself: your vote has the last word",
    ],
    [
      "What the record shows",
      "The delegate and a total",
      "The delegate and each person behind the vote",
    ],
  ];
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[26rem] border-collapse text-left text-sm">
        <thead>
          <tr className="text-xs tracking-[0.12em] text-white/45 uppercase">
            <th className="pr-3 pb-2 font-medium" />
            <th className="pr-3 pb-2 font-medium">Most DAOs today</th>
            <th className="pb-2 font-medium text-ib-brand">Quest</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/[0.07]">
          {rows.map(([q, today, quest]) => (
            <tr key={q} className="align-top">
              <th scope="row" className="py-2.5 pr-3 font-normal text-white/50">
                {q}
              </th>
              <td className="py-2.5 pr-3 text-white/70">{today}</td>
              <td className="py-2.5 text-white">{quest}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One delegated vote as the activity feed records it: both names on it. */
function VoteRecord() {
  const rows = [
    ["Vote of", "you", "the position is yours, in your wallet"],
    ["Cast by", "your delegate", "named on the same transaction"],
    ["Paid from", "your voting account", "the budget you funded"],
    ["Visible in", "Activity and your History", "“Cast for me”"],
  ];
  return (
    <dl className="divide-y divide-white/[0.07]">
      {rows.map(([k, v, note]) => (
        <div key={k} className="grid grid-cols-[6.5rem_1fr] gap-x-4 py-2.5">
          <dt className="text-sm text-white/50">{k}</dt>
          <dd>
            <span className="font-medium text-white">{v}</span>
            <span className="block text-xs text-white/45">{note}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** The two cases: delegates beside your own vote, and delegates as your whole vote. */
function WithOrWithoutYou() {
  const bar = (
    title: string,
    note: string,
    parts: Array<{ label: string; grow: number; cls: string }>,
  ) => (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <h4 className="text-sm font-medium text-white">{title}</h4>
        <span className="text-xs text-white/45">{note}</span>
      </div>
      <div
        className="mt-2 flex h-9 gap-1"
        role="img"
        aria-label={`${title}: ${parts.map((p) => p.label).join(", ")}`}
      >
        {parts.map((p) => (
          <span
            key={p.label}
            style={{ flexGrow: p.grow, flexBasis: 0 }}
            className={`flex min-w-0 items-center justify-center rounded-md px-2 text-xs ${p.cls}`}
          >
            <span className="truncate">{p.label}</span>
          </span>
        ))}
      </div>
    </div>
  );
  return (
    <div className="space-y-6">
      {bar("You voted", "they add a little, never against you", [
        { label: "Your own stakes", grow: 82, cls: "bg-white/15 text-white" },
        { label: "Delegates", grow: 18, cls: "bg-ib-brand/25 text-ib-brand" },
      ])}
      {bar("You didn’t vote", "together they are 100 % of your vote", [
        {
          label: "Your delegates, small amounts",
          grow: 100,
          cls: "bg-ib-brand/25 text-ib-brand",
        },
      ])}
    </div>
  );
}

const CHAPTERS = ["Quest", "The problem", "Liquid voting", "In Quest"] as const;
type Chapter = (typeof CHAPTERS)[number];

type Screen = {
  chapter: Chapter;
  title: string;
  body: ReactNode;
  /** The visual, at one of its steps when it has several. */
  visual: (step: number) => ReactNode;
  /** The steps the visual plays through, named; one beat of the timeline each. */
  steps?: readonly string[];
  /** The visual takes the card's whole width, under the text. */
  wide?: boolean;
};

const SCREENS: readonly Screen[] = [
  {
    chapter: "Quest",
    title: "One week, one quest, $250",
    body: (
      <>
        Every week a new quest goes live. Anyone in the Intuition.box community
        can take it on and link their work before the week ends. At the end,
        $250 goes to the three best entries.
      </>
    ),
    visual: () => <QuestFacts />,
  },
  {
    chapter: "Quest",
    title: "Intuition.box members decide the split",
    body: (
      <>
        Every entry is a claim on Intuition. Members vote by staking TRUST for
        or against it. Each member counts for one vote, whatever the amount:
        only how they spread their stakes between the entries matters. The top
        three share the reward in proportion to their scores.
      </>
    ),
    visual: () => <RewardSplit />,
  },
  {
    chapter: "The problem",
    title: "Two classic ways to decide together, and what each costs",
    body: (
      <>
        A quest every week means a decision every week. If everyone must vote
        each time, most people stop. If everyone hands their vote to one
        representative, a few people decide everything. Both are a bad fit for a
        community that wants every member to count.
      </>
    ),
    visual: () => <ClassicWays />,
  },
  {
    chapter: "Liquid voting",
    title: "The third way: liquid voting",
    body: (
      <>
        Your voice stays yours. Cast it yourself, or lend it to people you
        trust, who can pass it on, and take it back whenever you disagree. Watch
        where twelve voices go over three weekly quests.
      </>
    ),
    visual: (step) => <VoteFlowScene step={step} />,
    steps: VOTE_FLOW_STEPS,
    wide: true,
  },
  {
    chapter: "In Quest",
    title: "Most DAOs stop halfway. Quest goes further",
    body: (
      <>
        The delegation most DAOs use gives one delegate all of your weight, on
        every subject, and that delegate cannot pass it on. Quest keeps what
        liquid voting promises: several delegates, chains of trust, a scope, and
        your own vote always above theirs.
      </>
    ),
    visual: () => <TodayVsQuest />,
  },
  {
    chapter: "In Quest",
    title: "Everyone chooses delegates",
    body: (
      <>
        In Quest, delegating is not a way to skip voting: every member names
        delegates, people who stake small amounts of TRUST for them on each
        quest. You split your voice between several of them, in shares you set,
        for every quest or for one quest only.
      </>
    ),
    visual: () => <SplitDiagram />,
  },
  {
    chapter: "In Quest",
    title: "They back your vote, or stand in for it",
    body: (
      <>
        When you vote yourself, your delegates only add small stakes beside
        yours, and never on the side opposite to what you voted. When you don’t
        vote, their stakes together are 100 % of your vote, each delegate
        splitting their share between the entries as they see fit.
      </>
    ),
    visual: () => <WithOrWithoutYou />,
  },
  {
    chapter: "In Quest",
    title: "Every delegated vote names both of you",
    body: (
      <>
        In most DAOs a proposal records the delegate and a total, and the people
        behind it disappear. Here a vote cast for you is your vote on the
        record, with the delegate who cast it beside it. A delegate answers for
        how they used your voice, and you answer for whom you lent it to.
      </>
    ),
    visual: () => <VoteRecord />,
  },
  {
    chapter: "In Quest",
    title: "A quest has three phases",
    body: (
      <>
        You can vote from the first day to the last. Delegates join{" "}
        {days(OPENS_DAY)} in, once you have had time to vote first, and stop{" "}
        {days(CLOSES_DAYS)} before the end. The end is yours alone: you can
        change or withdraw anything a delegate cast for you, so your own vote
        always has the last word.
      </>
    ),
    visual: () => <WeekTimeline />,
  },
  {
    chapter: "In Quest",
    title: "You set the limits",
    body: (
      <>
        Delegates stake from a voting account you fund with a small budget. You
        decide how much they may spend per quest, and you can revoke one
        delegate, or all of them at once, at any time. What they choose to vote
        is theirs to decide: lending a vote means trusting judgment, not
        dictating it.
      </>
    ),
    visual: () => <Limits />,
  },
];

/** One stop of the timeline: a screen, or one step of a screen's visual. */
type Beat = { screen: number; step: number; label: string };
const BEATS: readonly Beat[] = SCREENS.flatMap((x, screen) =>
  (x.steps ?? [x.title]).map((label, step) => ({ screen, step, label })),
);
/** How long a beat stays while playing: a text screen is read, a step of the scene is watched. */
const READ_MS = 11_000;
const WATCH_MS = 5_200;

const iconCls = "h-4 w-4";

/** Where the timeline stands: a beat, and how far into it (0 to 1). */
type Position = { beat: number; into: number };

/**
 * The timeline: one track per chapter, a mark per beat, the played part
 * filled. While playing, the cursor travels along the track, so that one sees
 * the explanation moves on by itself. The cursor can be dragged along the
 * tracks, forward or back; a beat can also be clicked, or reached from the
 * keyboard.
 */
function Timeline({
  at,
  from,
  seek,
  playing,
  duration,
  onToggle,
  onSeek,
  onEnd,
}: {
  at: number;
  /** Where in the beat to start from, set again at each seek. */
  from: number;
  /** Changes at each seek, even to the same place. */
  seek: number;
  playing: boolean;
  /** How long the current beat lasts, in ms. */
  duration: number;
  onToggle: () => void;
  onSeek: (to: Position) => void;
  /** The current beat was played to its end. */
  onEnd: () => void;
}) {
  const [into, setInto] = useState(from);
  const intoRef = useRef(from);
  const [dragging, setDragging] = useState(false);
  const tracks = useRef<Array<HTMLDivElement | null>>([]);
  const ended = useRef(onEnd);
  ended.current = onEnd;

  useEffect(() => {
    intoRef.current = from;
    setInto(from);
  }, [at, from, seek]);

  // the cursor advances with time, frame by frame; a drag holds it
  useEffect(() => {
    if (!playing || dragging) return;
    const started = performance.now() - intoRef.current * duration;
    let frame = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - started) / duration);
      intoRef.current = p;
      setInto(p);
      if (p >= 1) return ended.current();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, dragging, duration, at, seek]);

  const chapters = CHAPTERS.map((chapter) => {
    const beats = BEATS.map((b, i) => ({ ...b, i })).filter(
      (b) => SCREENS[b.screen].chapter === chapter,
    );
    return {
      chapter,
      beats,
      first: beats[0].i,
      end: beats[beats.length - 1].i,
    };
  });

  /** The beat under a pointer: the track it is over, or the nearest one. */
  const positionAt = (x: number): Position | null => {
    let best: { index: number; gap: number } | null = null;
    tracks.current.forEach((el, index) => {
      if (!el) return;
      const r = el.getBoundingClientRect();
      const gap = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
      if (!best || gap < best.gap) best = { index, gap };
    });
    const found = best as { index: number; gap: number } | null;
    const el = found ? tracks.current[found.index] : null;
    if (!found || !el) return null;
    const r = el.getBoundingClientRect();
    const { beats, first } = chapters[found.index];
    const along =
      Math.min(0.9999, Math.max(0, (x - r.left) / r.width)) * beats.length;
    return { beat: first + Math.floor(along), into: along - Math.floor(along) };
  };
  const scrub = (e: ReactPointerEvent) => {
    const to = positionAt(e.clientX);
    if (to) onSeek(to);
  };

  return (
    <div className="flex items-start gap-3">
      <button
        type="button"
        onClick={onToggle}
        aria-label={playing ? "Pause" : "Play"}
        className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-white/20 text-white transition-colors hover:bg-white/5 focus-visible:ring-2 focus-visible:ring-white/40 focus-visible:outline-hidden"
      >
        {playing ? (
          <svg
            aria-hidden
            viewBox="0 0 16 16"
            className={iconCls}
            fill="currentColor"
          >
            <rect x="3" y="2.5" width="3.5" height="11" rx="1" />
            <rect x="9.5" y="2.5" width="3.5" height="11" rx="1" />
          </svg>
        ) : (
          <svg
            aria-hidden
            viewBox="0 0 16 16"
            className={iconCls}
            fill="currentColor"
          >
            <path d="M4 2.6v10.8a.6.6 0 0 0 .9.5l9-5.4a.6.6 0 0 0 0-1l-9-5.4a.6.6 0 0 0-.9.5Z" />
          </svg>
        )}
      </button>
      <ol
        className="flex min-w-0 flex-1 gap-1.5 pt-[13px]"
        aria-label="Chapters"
      >
        {chapters.map(({ chapter, beats, first, end }, index) => {
          const on = at >= first && at <= end;
          const played =
            at > end ? 1 : at < first ? 0 : (at - first + into) / beats.length;
          return (
            <li
              key={chapter}
              style={{ flexGrow: beats.length + 1, flexBasis: 0 }}
              className="min-w-0"
            >
              <div
                ref={(el) => {
                  tracks.current[index] = el;
                }}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setDragging(true);
                  scrub(e);
                }}
                onPointerMove={(e) => dragging && scrub(e)}
                onPointerUp={() => setDragging(false)}
                onPointerCancel={() => setDragging(false)}
                className={`relative -my-3 touch-none py-3 select-none ${dragging ? "cursor-grabbing" : "cursor-pointer"}`}
              >
                <div className="relative h-2 rounded-full bg-white/10">
                  <div
                    className="absolute inset-y-0 left-0 rounded-full bg-ib-brand"
                    style={{ width: `${played * 100}%` }}
                  />
                  <div className="absolute inset-0 flex">
                    {beats.map((b) => (
                      <button
                        key={b.i}
                        type="button"
                        // a pointer is handled by the track; this is for the keyboard
                        onClick={(e) =>
                          e.detail === 0 && onSeek({ beat: b.i, into: 0 })
                        }
                        aria-label={`${chapter}: ${b.label}`}
                        aria-current={b.i === at ? "step" : undefined}
                        className="group relative flex-1 focus-visible:outline-hidden"
                      >
                        <span
                          className={`absolute top-1/2 left-0 h-1 w-1 translate-x-1 -translate-y-1/2 rounded-full group-focus-visible:h-2 group-focus-visible:w-2 group-focus-visible:ring-2 group-focus-visible:ring-white/60 ${
                            b.i < at || (b.i === at && into > 0.08)
                              ? "bg-ib-brand-dark/60"
                              : "bg-white/35"
                          }`}
                        />
                      </button>
                    ))}
                  </div>
                  {on && (
                    <span
                      aria-hidden
                      className={`pointer-events-none absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow transition-transform ${dragging ? "scale-125 cursor-grabbing" : ""}`}
                      style={{ left: `${played * 100}%` }}
                    />
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onSeek({ beat: first, into: 0 })}
                className={`mt-2.5 block max-w-full truncate text-left text-sm transition-colors focus-visible:ring-2 focus-visible:ring-white/40 focus-visible:outline-hidden ${on ? "font-medium text-white" : "text-white/50 hover:text-white"}`}
              >
                {chapter}
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/**
 * The explanation before the first choice, in chapters: what a quest is, the
 * two classic ways to decide, liquid voting (the governance explainer's scene,
 * explainer.dao.intuition.box, adapted) and how Quest runs it. A timeline
 * shows every beat and plays through them from the start, unless motion is
 * not wanted: Next and Back are shortcuts, not the way forward.
 */
export function HowItWorks({ onDone }: { onDone: () => void }) {
  const [{ beat: at, into, seek }, setPlace] = useState({
    beat: 0,
    into: 0,
    seek: 0,
  });
  const [playing, setPlaying] = useState(false);
  const beat = BEATS[at];
  const screen = SCREENS[beat.screen];
  const last = at === BEATS.length - 1;

  // it plays by itself from the first screen, unless motion is not wanted
  useEffect(() => {
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches)
      setPlaying(true);
  }, []);

  /** The first beat of the screen before or after this one. */
  const screenStart = (index: number) =>
    BEATS.findIndex((b) => b.screen === index);
  /** Moves the timeline; playing or paused stays as it is. */
  const go = (to: number, startInto = 0) =>
    setPlace((p) => ({ beat: to, into: startInto, seek: p.seek + 1 }));
  // a beat played to its end gives way to the next; the last one stops
  const onEnd = () => (last ? setPlaying(false) : go(at + 1));
  const onToggle = () => {
    if (!playing && last) go(0);
    setPlaying(!playing);
  };
  const next = () => go(screenStart(beat.screen + 1));
  const lastScreen = beat.screen === SCREENS.length - 1;

  return (
    <section
      aria-labelledby="how-title"
      className="rounded-2xl border border-white/10 bg-ib-card p-5 sm:p-8"
    >
      <div className="mb-7">
        <Timeline
          at={at}
          from={into}
          seek={seek}
          playing={playing}
          duration={screen.steps ? WATCH_MS : READ_MS}
          onToggle={onToggle}
          onSeek={(to) => go(to.beat, to.into)}
          onEnd={onEnd}
        />
      </div>

      <div
        className={
          screen.wide
            ? "grid gap-6"
            : "grid items-center gap-8 lg:min-h-[19rem] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]"
        }
      >
        <div>
          <h2
            id="how-title"
            className="text-2xl leading-tight font-semibold tracking-tight text-white sm:text-3xl"
          >
            {screen.title}
          </h2>
          <p
            className={`mt-3 text-[15px] leading-relaxed text-ib-text ${screen.wide ? "max-w-[80ch]" : "max-w-[58ch]"}`}
          >
            {screen.body}
          </p>
        </div>
        <div className="rounded-xl border border-white/[0.07] bg-black/20 p-5">
          {screen.visual(beat.step)}
        </div>
      </div>

      <div className="mt-8 flex flex-wrap items-center gap-3">
        {beat.screen > 0 && (
          <button
            type="button"
            onClick={() => go(screenStart(beat.screen - 1))}
            className="rounded-full border border-white/15 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-white/5 focus-visible:ring-2 focus-visible:ring-white/40 focus-visible:outline-hidden"
          >
            Back
          </button>
        )}
        <button
          type="button"
          onClick={() => (lastScreen ? onDone() : next())}
          className="rounded-full bg-ib-brand px-5 py-2.5 text-sm font-medium text-ib-brand-dark transition-colors hover:bg-ib-brand/85 focus-visible:ring-2 focus-visible:ring-ib-brand/50 focus-visible:outline-hidden"
        >
          {lastScreen ? "Choose your delegates" : "Next"}
        </button>
        {!lastScreen && (
          <button
            type="button"
            onClick={onDone}
            className="ml-auto text-sm text-white/50 underline-offset-4 hover:text-white hover:underline focus-visible:ring-2 focus-visible:ring-white/40 focus-visible:outline-hidden"
          >
            Skip to choosing delegates
          </button>
        )}
      </div>
    </section>
  );
}
