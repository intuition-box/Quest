import { useEffect, useState, type ReactNode } from "react";

/**
 * The documentation's own visuals: small animated pictures a page uses in
 * place of a paragraph (user, 2026-12-08: more visual, animation where it
 * helps, little text). Each one plays by itself, pauses under the pointer,
 * can be stepped by hand, and stands still when motion is not wanted.
 */

/** A step that advances by itself; hovering or picking a step holds it. */
function useAutoStep(count: number, ms: number) {
  const [at, setAt] = useState(0);
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (held || window.matchMedia("(prefers-reduced-motion: reduce)").matches)
      return;
    const t = window.setInterval(() => setAt((a) => (a + 1) % count), ms);
    return () => window.clearInterval(t);
  }, [count, ms, held]);
  return {
    at,
    pick: (i: number) => (setAt(i), setHeld(true)),
    hold: {
      onMouseEnter: () => setHeld(true),
      onMouseLeave: () => setHeld(false),
    },
  };
}

const frame = "not-prose my-6 rounded-lg border border-edge bg-surface p-5";
const caption = "mt-4 min-h-11 text-sm leading-relaxed text-muted";

/** Big figures side by side: "1 week", "$250", "3 winners". */
export function Facts({ children }: { children: ReactNode }) {
  return (
    <div className="not-prose my-6 grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-3">
      {children}
    </div>
  );
}
export function Fact({ value, label }: { value: string; label: string }) {
  return (
    <div className="rounded-lg border border-edge bg-surface px-4 py-4">
      <div className="font-mono text-2xl text-primary tabular-nums">
        {value}
      </div>
      <div className="mt-1 text-xs leading-snug text-muted">{label}</div>
    </div>
  );
}

const WEEK: ReadonlyArray<{
  title: string;
  text: string;
  who: "owners" | "both";
}> = [
  {
    title: "Day 1: the quest starts",
    text: "Entries can be submitted. Everyone votes from their own wallet.",
    who: "owners",
  },
  {
    title: "Day 2",
    text: "Entries keep coming in. Delegates wait.",
    who: "owners",
  },
  {
    title: "Day 3",
    text: "Last day before delegates may vote.",
    who: "owners",
  },
  {
    title: "Day 4: the delegation window opens",
    text: "Delegates may now vote for the people who named them. You can still vote yourself.",
    who: "both",
  },
  { title: "Day 5", text: "Delegates and owners vote.", who: "both" },
  {
    title: "Day 6: the delegation window closes",
    text: "Last day a delegate can cast for you.",
    who: "both",
  },
  {
    title: "Day 7: the last day is yours",
    text: "Owners only: change or withdraw anything, including what a delegate cast for you. The votes are read at the end of the day.",
    who: "owners",
  },
];

/** The seven days of a quest, with the days delegates may vote; it plays through the week. All times UTC. */
export function WeekTimeline() {
  const { at, pick, hold } = useAutoStep(WEEK.length, 2200);
  return (
    <div className={frame} {...hold}>
      <div className="flex gap-1.5">
        {WEEK.map((d, i) => (
          <button
            key={i}
            type="button"
            onClick={() => pick(i)}
            aria-label={d.title}
            aria-current={i === at ? "step" : undefined}
            className={`group relative h-14 flex-1 rounded-lg border text-left transition-all duration-(--duration-lg) focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:outline-none ${
              i === at
                ? "border-primary bg-primary/15"
                : i < at
                  ? "border-edge bg-neutral"
                  : "border-edge bg-transparent"
            }`}
          >
            <span className="absolute top-1.5 left-2 font-mono text-xs text-muted">
              {i + 1}
            </span>
            {/* a mark on the days delegates may vote */}
            {d.who === "both" && (
              <span className="absolute inset-x-2 bottom-2 h-1 rounded-full bg-(--wave-indigo-400)/80" />
            )}
            <span
              className="absolute inset-x-2 bottom-4 h-1 rounded-full bg-contrast/70"
              style={{ bottom: d.who === "both" ? 16 : 8 }}
            />
          </button>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1 w-4 rounded-full bg-contrast/70" /> owners may
          vote
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1 w-4 rounded-full bg-(--wave-indigo-400)/80" />{" "}
          delegates may vote
        </span>
        <span className="ml-auto">days in UTC</span>
      </div>
      <p className={caption} aria-live="polite">
        <span className="font-medium text-contrast">{WEEK[at].title}.</span>{" "}
        {WEEK[at].text}
      </p>
    </div>
  );
}

type FlowMode = { label: string; text: string };
const FLOW: readonly FlowMode[] = [
  {
    label: "You don't vote",
    text: "Your delegates stand in for you: together they cast your whole voice, each with the share you gave it.",
  },
  {
    label: "You vote yourself",
    text: "Your own vote leads. A delegate can only add beside it, never on the side opposite to yours.",
  },
  {
    label: "A delegate has delegates",
    text: "A delegate who does not vote passes your voice on to its own delegates, at its own shares.",
  },
];
const DELEGATES = [
  { y: 40, share: "50 %" },
  { y: 110, share: "30 %" },
  { y: 180, share: "20 %" },
];

/** Where one voice goes: to the quest directly, through delegates, or one step further. Three cases, played in turn. */
export function VoiceFlow() {
  const { at, pick, hold } = useAutoStep(FLOW.length, 5200);
  const own = at === 1;
  const chain = at === 2;
  const flowing = "docs-flow";
  return (
    <div className={frame} {...hold}>
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Cases">
        {FLOW.map((m, i) => (
          <button
            key={m.label}
            type="button"
            role="tab"
            aria-selected={i === at}
            onClick={() => pick(i)}
            className={`rounded-full border px-3 py-1.5 text-xs font-medium motion-color focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:outline-none ${
              i === at
                ? "border-primary bg-primary text-white"
                : "border-line text-muted hover:text-contrast"
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>
      <svg
        viewBox="0 0 640 220"
        className="mt-4 w-full"
        role="img"
        aria-label={FLOW[at].text}
      >
        {/* you -> the quest, directly */}
        <line
          x1="70"
          y1="110"
          x2="560"
          y2="110"
          stroke="var(--contrast)"
          strokeWidth={own ? 3 : 0}
          className="transition-all duration-(--duration-lg)"
          opacity={own ? 1 : 0}
        />
        {DELEGATES.map((d, i) => {
          const passes = chain && i === 0;
          return (
            <g
              key={d.y}
              className="transition-opacity duration-(--duration-lg)"
              opacity={own ? 0.45 : 1}
            >
              <line
                x1="70"
                y1="110"
                x2="300"
                y2={d.y}
                stroke="var(--primary)"
                strokeWidth={own ? 1.5 : 2.5}
                strokeDasharray="6 6"
                className={flowing}
              />
              {!passes && (
                <line
                  x1="300"
                  y1={d.y}
                  x2="560"
                  y2="110"
                  stroke="var(--primary)"
                  strokeWidth={own ? 1.5 : 2.5}
                  strokeDasharray="6 6"
                  className={flowing}
                />
              )}
              {passes && (
                <>
                  <line
                    x1="300"
                    y1={d.y}
                    x2="440"
                    y2="20"
                    stroke="var(--wave-indigo-400)"
                    strokeWidth="2.5"
                    strokeDasharray="6 6"
                    className={flowing}
                  />
                  <line
                    x1="440"
                    y1="20"
                    x2="560"
                    y2="110"
                    stroke="var(--wave-indigo-400)"
                    strokeWidth="2.5"
                    strokeDasharray="6 6"
                    className={flowing}
                  />
                  <circle
                    cx="440"
                    cy="20"
                    r="11"
                    fill="var(--surface)"
                    stroke="var(--wave-indigo-400)"
                    strokeWidth="2"
                  />
                </>
              )}
              <circle
                cx="300"
                cy={d.y}
                r="13"
                fill="var(--surface)"
                stroke="var(--primary)"
                strokeWidth="2"
              />
              <text
                x="300"
                y={d.y - 20}
                textAnchor="middle"
                className="fill-muted font-mono text-xs"
              >
                {d.share}
              </text>
            </g>
          );
        })}
        <circle cx="70" cy="110" r="16" fill="var(--contrast)" />
        <text
          x="70"
          y="150"
          textAnchor="middle"
          className="fill-contrast text-xs font-medium"
        >
          You
        </text>
        <text
          x="300"
          y="214"
          textAnchor="middle"
          className="fill-muted text-xs"
        >
          your delegates
        </text>
        <rect
          x="560"
          y="82"
          width="64"
          height="56"
          rx="10"
          fill="var(--primary)"
        />
        <text
          x="592"
          y="115"
          textAnchor="middle"
          className="fill-white text-xs font-semibold"
        >
          Quest
        </text>
      </svg>
      <p className={caption} aria-live="polite">
        {FLOW[at].text}
      </p>
    </div>
  );
}

// A fresh wallet's steps, in the order of `planSetup` with its default options (lib/delegation/account-setup.ts)
const SETUP: ReadonlyArray<{ label: string; signer: "wallet" | "key" }> = [
  { label: "A key is created and kept in this browser", signer: "key" },
  {
    label: "You send one transfer: the budget, and gas for the key",
    signer: "wallet",
  },
  { label: "The key deploys your voting account", signer: "key" },
  { label: "The key forwards the budget to it", signer: "key" },
  { label: "You approve deposits on the MultiVault", signer: "wallet" },
  {
    label: "You sign adding the key to your delegation account",
    signer: "wallet",
  },
  {
    label: "The key submits it, which also deploys the delegation account",
    signer: "key",
  },
  { label: "You sign the manager link", signer: "wallet" },
];

/** The one-time setup, step by step: which steps ask for a wallet popup, which the browser key does alone. */
export function SetupSteps() {
  const { at, pick, hold } = useAutoStep(SETUP.length, 1800);
  const popups = SETUP.filter((s) => s.signer === "wallet").length;
  return (
    <div className={frame} {...hold}>
      <div className="mb-4 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-muted">
        <span>
          <span className="font-mono text-base text-contrast">{popups}</span>{" "}
          wallet popups, once
        </span>
        <span>
          then <span className="font-mono text-base text-primary">0</span> for
          delegating, revoking and voting
        </span>
      </div>
      <ol className="space-y-1.5">
        {SETUP.map((s, i) => (
          <li key={s.label}>
            <button
              type="button"
              onClick={() => pick(i)}
              aria-current={i === at ? "step" : undefined}
              className={`flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-left text-sm transition-all duration-(--duration-lg) focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:outline-none ${
                i === at
                  ? "border-primary/70 bg-primary/10 text-contrast"
                  : i < at
                    ? "border-edge text-muted"
                    : "border-edge text-subtle"
              }`}
            >
              <span
                className={`grid h-6 w-6 shrink-0 place-items-center rounded-full font-mono text-xs ${i <= at ? "bg-primary text-white" : "bg-neutral text-muted"}`}
              >
                {i < at ? "✓" : i + 1}
              </span>
              <span className="min-w-0 flex-1">{s.label}</span>
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${s.signer === "wallet" ? "bg-warning/15 text-warning" : "bg-neutral text-muted"}`}
              >
                {s.signer === "wallet" ? "wallet popup" : "no popup"}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

const PATH: ReadonlyArray<{ name: string; text: string }> = [
  {
    name: "Browser key",
    text: "The delegate clicks once. Its browser key signs the vote: no wallet popup.",
  },
  {
    name: "Delegation account",
    text: "The delegate's delegation account redeems the chain of delegations that leads back to the owner.",
  },
  {
    name: "DelegationManager",
    text: "The contract checks every signature of the chain and that none was revoked.",
  },
  {
    name: "QuestVoteEnforcer",
    text: "Each link is checked: the quest is in its domain, inside the delegation window, under the cap, once per quest, a deposit only, never against the owner.",
  },
  {
    name: "Owner's voting account",
    text: "The owner's voting account pays the deposit from the budget the owner set aside.",
  },
  { name: "MultiVault", text: "The stake lands on the entry, FOR or AGAINST." },
  {
    name: "Owner's wallet",
    text: "The shares are credited to the owner's wallet: the vote is the owner's, cast by the delegate.",
  },
];

/** One delegated vote, hop by hop, from the delegate's click to the owner's position. */
export function VotePath() {
  const { at, pick, hold } = useAutoStep(PATH.length, 2600);
  return (
    <div className={frame} {...hold}>
      <ol className="flex flex-wrap items-center gap-y-2">
        {PATH.map((p, i) => (
          <li key={p.name} className="flex items-center">
            <button
              type="button"
              onClick={() => pick(i)}
              aria-current={i === at ? "step" : undefined}
              className={`rounded-lg border px-2.5 py-1.5 font-mono text-xs transition-all duration-(--duration-lg) focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:outline-none ${
                i === at
                  ? "scale-105 border-primary bg-primary text-white"
                  : i < at
                    ? "border-primary/40 text-primary"
                    : "border-edge text-subtle"
              }`}
            >
              {p.name}
            </button>
            {i < PATH.length - 1 && (
              <span
                aria-hidden
                className={`mx-1.5 h-px w-4 duration-(--duration-lg) motion-color ${i < at ? "bg-primary" : "bg-line"}`}
              />
            )}
          </li>
        ))}
      </ol>
      <p className={caption} aria-live="polite">
        <span className="font-mono text-xs text-subtle">
          {at + 1}/{PATH.length}
        </span>{" "}
        {PATH[at].text}
      </p>
    </div>
  );
}

/** Two short columns set against each other: what is guaranteed and what is not, before and after. */
export function Compare({ children }: { children: ReactNode }) {
  return (
    <div className="not-prose my-6 grid gap-3 md:grid-cols-2">{children}</div>
  );
}
export function Side({
  title,
  tone = "plain",
  children,
}: {
  title: string;
  tone?: "good" | "warn" | "plain";
  children: ReactNode;
}) {
  const color =
    tone === "good"
      ? "border-primary/40"
      : tone === "warn"
        ? "border-warning/40"
        : "border-edge";
  const dot =
    tone === "good"
      ? "bg-primary"
      : tone === "warn"
        ? "bg-warning"
        : "bg-subtle";
  return (
    <div className={`rounded-lg border bg-surface p-4 ${color}`}>
      <p className="flex items-center gap-2 text-sm font-medium text-contrast">
        <span className={`h-2 w-2 rounded-full ${dot}`} />
        {title}
      </p>
      <div className="mt-2 space-y-1.5 text-sm leading-relaxed text-muted [&_li]:ml-4 [&_li]:list-disc [&_ul]:space-y-1">
        {children}
      </div>
    </div>
  );
}

const SPLIT: readonly string[] = [
  "Two members stake. Ben stakes a hundred times more than Ada.",
  "Each member counts for one voice, whatever the amount. The voice is spread the way the stakes are.",
  "An entry's score is the sum of the shares of voices it received: 1.6 for X, 0.4 for Y.",
  "The reward follows the scores: 80% and 20% of $250.",
];
const VOICES = [
  { who: "Ada", stakes: "1 TRUST on X", x: 1, y: 0 },
  { who: "Ben", stakes: "60 TRUST on X, 40 on Y", x: 0.6, y: 0.4 },
];

/** The guide's worked example, played in four beats: stakes, one voice each, scores, the reward. */
export function ScoreSplit() {
  const { at, pick, hold } = useAutoStep(SPLIT.length, 3200);
  const bar = "h-full transition-all duration-(--duration-lg) ease-(--ease)";
  return (
    <div className={frame} {...hold}>
      <div className="grid gap-5 md:grid-cols-2">
        <div className="space-y-3">
          {VOICES.map((v) => (
            <div key={v.who}>
              <div className="mb-1 flex items-baseline justify-between text-xs">
                <span className="font-medium text-contrast">{v.who}</span>
                <span className="font-mono text-muted">
                  {at === 0 ? v.stakes : "1 voice"}
                </span>
              </div>
              <div className="flex h-5 overflow-hidden rounded-md bg-neutral">
                <div
                  className={`${bar} bg-primary`}
                  style={{ width: at === 0 ? "0%" : `${v.x * 100}%` }}
                />
                <div
                  className={`${bar} bg-(--wave-indigo-400)`}
                  style={{ width: at === 0 ? "0%" : `${v.y * 100}%` }}
                />
              </div>
            </div>
          ))}
        </div>
        <div
          className={`space-y-3 transition-opacity duration-(--duration-lg) ${at >= 2 ? "opacity-100" : "opacity-25"}`}
        >
          {[
            {
              name: "Entry X",
              score: 1.6,
              pct: 80,
              amount: "$200",
              color: "bg-primary",
            },
            {
              name: "Entry Y",
              score: 0.4,
              pct: 20,
              amount: "$50",
              color: "bg-(--wave-indigo-400)",
            },
          ].map((e) => (
            <div key={e.name}>
              <div className="mb-1 flex items-baseline justify-between text-xs">
                <span className="font-medium text-contrast">{e.name}</span>
                <span className="font-mono text-muted">
                  {at >= 3
                    ? `${e.pct}% · ${e.amount}`
                    : at >= 2
                      ? `score ${e.score}`
                      : ""}
                </span>
              </div>
              <div className="h-5 overflow-hidden rounded-md bg-neutral">
                <div
                  className={`${bar} ${e.color}`}
                  style={{ width: at >= 2 ? `${e.pct}%` : "0%" }}
                />
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className="mt-4 flex items-start gap-3">
        <div className="flex shrink-0 gap-1.5 pt-1.5">
          {SPLIT.map((_, i) => (
            <button
              key={i}
              type="button"
              onClick={() => pick(i)}
              aria-label={`Step ${i + 1}`}
              aria-current={i === at ? "step" : undefined}
              className={`h-2 w-2 rounded-full motion-color focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:outline-none ${i === at ? "bg-primary" : "bg-contour"}`}
            />
          ))}
        </div>
        <p
          className="min-h-11 text-sm leading-relaxed text-muted"
          aria-live="polite"
        >
          {SPLIT[at]}
        </p>
      </div>
    </div>
  );
}

const STATES: ReadonlyArray<{ name: string; text: string }> = [
  {
    name: "Proposal",
    text: "No admin has scheduled it yet. Stakes show the admins what people want.",
  },
  { name: "Upcoming", text: "Scheduled, with its start still ahead." },
  { name: "Live", text: "The session is running: entries are open." },
  { name: "Ended", text: "The end has passed: entries and voting are closed." },
];

/** The four states a quest goes through, in order. */
export function StatusTrack() {
  const { at, pick, hold } = useAutoStep(STATES.length, 2400);
  return (
    <div className={frame} {...hold}>
      <ol className="flex items-center">
        {STATES.map((s, i) => (
          <li key={s.name} className="flex flex-1 items-center last:flex-none">
            <button
              type="button"
              onClick={() => pick(i)}
              aria-current={i === at ? "step" : undefined}
              className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-all duration-(--duration-lg) focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:outline-none ${
                i === at
                  ? "border-primary bg-primary text-white"
                  : i < at
                    ? "border-primary/40 text-primary"
                    : "border-edge text-subtle"
              }`}
            >
              {s.name}
            </button>
            {i < STATES.length - 1 && (
              <span
                aria-hidden
                className={`mx-2 h-px flex-1 duration-(--duration-lg) motion-color ${i < at ? "bg-primary" : "bg-line"}`}
              />
            )}
          </li>
        ))}
      </ol>
      <p className={caption} aria-live="polite">
        {STATES[at].text}
      </p>
    </div>
  );
}

const SHARES: readonly string[] = [
  "You set a total per quest: here 10 TRUST. No delegate can stake more than that for you on one quest.",
  "Your shares split it into caps: 60% gives Saulo 6 TRUST, 40% gives the other delegate 4 TRUST.",
  "If Saulo passes your voice on, its own shares split its cap again: 70% gives Zet 4.2 TRUST, 30% gives Ana 1.8 TRUST. A cap only shrinks along a chain.",
];

/** How a total per quest becomes caps: your shares first, then a delegate's own shares one step further. */
export function ShareSplit() {
  const { at, pick, hold } = useAutoStep(SHARES.length, 3800);
  const cell =
    "flex h-9 items-center justify-center overflow-hidden whitespace-nowrap font-mono text-xs transition-all duration-(--duration-lg) ease-(--ease)";
  return (
    <div className={frame} {...hold}>
      <div className="space-y-2">
        <div className="flex gap-1 overflow-hidden rounded-lg">
          <div
            className={`${cell} bg-primary text-white`}
            style={{ width: at === 0 ? "100%" : "60%" }}
          >
            {at === 0 ? "Total per quest · 10 TRUST" : "Saulo · 6"}
          </div>
          <div
            className={`${cell} bg-(--wave-indigo-400) text-(--wave-indigo-950)`}
            style={{ width: at === 0 ? "0%" : "40%" }}
          >
            Other delegate · 4
          </div>
        </div>
        <div
          className={`flex gap-1 overflow-hidden rounded-lg transition-opacity duration-(--duration-lg) ${at === 2 ? "opacity-100" : "opacity-0"}`}
          style={{ width: "60%" }}
        >
          <div
            className={`${cell} border border-primary/60 text-primary`}
            style={{ width: at === 2 ? "70%" : "100%" }}
          >
            Zet · 4.2
          </div>
          <div
            className={`${cell} border border-primary/60 text-primary`}
            style={{ width: at === 2 ? "30%" : "0%" }}
          >
            Ana · 1.8
          </div>
        </div>
      </div>
      <div className="mt-4 flex items-start gap-3">
        <div className="flex shrink-0 gap-1.5 pt-1.5">
          {SHARES.map((_, i) => (
            <button
              key={i}
              type="button"
              onClick={() => pick(i)}
              aria-label={`Step ${i + 1}`}
              aria-current={i === at ? "step" : undefined}
              className={`h-2 w-2 rounded-full motion-color focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:outline-none ${i === at ? "bg-primary" : "bg-contour"}`}
            />
          ))}
        </div>
        <p
          className="min-h-16 text-sm leading-relaxed text-muted"
          aria-live="polite"
        >
          {SHARES[at]}
        </p>
      </div>
    </div>
  );
}

type Way = {
  label: string;
  text: string;
  lines: ReadonlyArray<readonly [number, number, number, number, boolean?]>;
  delegates: ReadonlyArray<readonly [number, number, string]>;
  idle: readonly number[];
};
const VOTERS = [30, 70, 110, 150, 190];
const WAYS: readonly Way[] = [
  {
    label: "Direct",
    text: "Everyone votes on everything. Nobody has the time to read every proposal, so turnout collapses.",
    lines: [
      [60, 30, 540, 110],
      [60, 110, 540, 110],
    ],
    delegates: [],
    idle: [1, 3, 4],
  },
  {
    label: "One delegate",
    text: "What most DAOs do today: you hand all of your weight to one person, on every subject, whether they know it or not. They cannot pass it on.",
    lines: [
      [60, 30, 300, 110],
      [60, 70, 300, 110],
      [60, 110, 300, 110],
      [60, 150, 300, 110],
      [60, 190, 300, 110],
      [300, 110, 540, 110],
    ],
    delegates: [[300, 110, "A"]],
    idle: [],
  },
  {
    label: "Liquid",
    text: "Vote yourself when you care, lend your voice when you do not: to several people, each for what they know, and take it back at any time. A delegate can pass it on to someone closer to the subject.",
    lines: [
      [60, 30, 540, 110, true],
      [60, 70, 260, 50],
      [60, 110, 260, 50],
      [60, 110, 260, 170],
      [60, 150, 260, 170],
      [60, 190, 260, 170],
      [260, 50, 540, 110],
      [260, 170, 400, 190],
      [400, 190, 540, 110],
    ],
    delegates: [
      [260, 50, "A"],
      [260, 170, "B"],
      [400, 190, "C"],
    ],
    idle: [],
  },
];

/** Three ways to decide together, played in turn: direct, one delegate for everything, liquid. */
export function ThreeWays() {
  const { at, pick, hold } = useAutoStep(WAYS.length, 5200);
  const way = WAYS[at];
  return (
    <div className={frame} {...hold}>
      <div
        className="flex flex-wrap gap-2"
        role="tablist"
        aria-label="Ways to decide"
      >
        {WAYS.map((w, i) => (
          <button
            key={w.label}
            type="button"
            role="tab"
            aria-selected={i === at}
            onClick={() => pick(i)}
            className={`rounded-full border px-3 py-1.5 text-xs font-medium motion-color focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:outline-none ${
              i === at
                ? "border-primary bg-primary text-white"
                : "border-line text-muted hover:text-contrast"
            }`}
          >
            {w.label}
          </button>
        ))}
      </div>
      <svg
        viewBox="0 0 640 220"
        className="mt-4 w-full"
        role="img"
        aria-label={way.text}
      >
        {way.lines.map(([x1, y1, x2, y2, own], i) => (
          <line
            key={`${at}-${i}`}
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke={own ? "var(--contrast)" : "var(--primary)"}
            strokeWidth="2"
            strokeDasharray={own ? undefined : "6 6"}
            className={own ? undefined : "docs-flow"}
          />
        ))}
        {VOTERS.map((y, i) => (
          <circle
            key={y}
            cx="60"
            cy={y}
            r="9"
            className="transition-all duration-(--duration-lg)"
            fill={way.idle.includes(i) ? "var(--surface)" : "var(--contrast)"}
            stroke="var(--contrast)"
            strokeOpacity={way.idle.includes(i) ? 0.3 : 1}
            strokeWidth="1.5"
          />
        ))}
        {way.delegates.map(([x, y, name]) => (
          <g key={`${at}-${name}`}>
            <circle
              cx={x}
              cy={y}
              r="14"
              fill="var(--surface)"
              stroke="var(--primary)"
              strokeWidth="2"
            />
            <text
              x={x}
              y={y + 4}
              textAnchor="middle"
              className="fill-primary font-mono text-xs"
            >
              {name}
            </text>
          </g>
        ))}
        <text x="60" y="216" textAnchor="middle" className="fill-muted text-xs">
          members
        </text>
        <rect
          x="540"
          y="82"
          width="72"
          height="56"
          rx="10"
          fill="var(--primary)"
        />
        <text
          x="576"
          y="115"
          textAnchor="middle"
          className="fill-white text-xs font-semibold"
        >
          Decision
        </text>
      </svg>
      <p
        className="mt-2 min-h-16 text-sm leading-relaxed text-muted"
        aria-live="polite"
      >
        {way.text}
      </p>
    </div>
  );
}

const CYCLE: ReadonlyArray<{ name: string; text: string }> = [
  {
    name: "You vote, or lend your voice",
    text: "Every week, on a real quest with a real reward.",
  },
  {
    name: "The community values the outcome",
    text: "The result of each quest is written as claims on Intuition: who took part, and how much their work was valued.",
  },
  {
    name: "Reputation in the domain updates",
    text: "Together with other claims, such as skills and trust on Atlas, those results become what you have shown in a domain.",
  },
  {
    name: "Your next vote weighs more, or less",
    text: "Good voters gain weight where they have shown judgment; bad actors fade. Then the loop starts again.",
  },
];

/** The end goal as a loop: votes become reputation, reputation weights the next vote. Not built yet. */
export function ReputationCycle() {
  const { at, pick, hold } = useAutoStep(CYCLE.length, 3000);
  const spot = [
    [160, 30],
    [290, 110],
    [160, 190],
    [30, 110],
  ];
  return (
    <div
      className={`${frame} grid items-center gap-5 md:grid-cols-[20rem_1fr]`}
      {...hold}
    >
      <svg viewBox="0 0 320 220" className="w-full" aria-hidden>
        <circle
          cx="160"
          cy="110"
          r="80"
          fill="none"
          stroke="var(--primary)"
          strokeOpacity="0.35"
          strokeWidth="2"
          strokeDasharray="6 6"
          className="docs-flow"
        />
        {spot.map(([x, y], i) => (
          <g key={i}>
            <circle
              cx={x}
              cy={y}
              r={i === at ? 20 : 15}
              className="transition-all duration-(--duration-lg)"
              fill={i === at ? "var(--primary)" : "var(--surface)"}
              stroke="var(--primary)"
              strokeWidth="2"
            />
            <text
              x={x}
              y={y + 4}
              textAnchor="middle"
              className={`font-mono text-xs ${i === at ? "fill-white" : "fill-primary"}`}
            >
              {i + 1}
            </text>
          </g>
        ))}
      </svg>
      <div>
        <span className="rounded-full bg-warning/15 px-2 py-0.5 text-xs font-medium text-warning">
          step 2 · not built yet
        </span>
        <ol className="mt-3 space-y-1.5">
          {CYCLE.map((c, i) => (
            <li key={c.name}>
              <button
                type="button"
                onClick={() => pick(i)}
                aria-current={i === at ? "step" : undefined}
                className={`w-full rounded-lg px-2 py-1 text-left text-sm duration-(--duration-lg) motion-color focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:outline-none ${i === at ? "text-contrast" : "text-subtle"}`}
              >
                <span className="mr-2 font-mono text-xs text-primary">
                  {i + 1}
                </span>
                {c.name}
              </button>
            </li>
          ))}
        </ol>
        <p
          className="mt-2 min-h-14 px-2 text-sm leading-relaxed text-muted"
          aria-live="polite"
        >
          {CYCLE[at].text}
        </p>
      </div>
    </div>
  );
}

const GROWTH: ReadonlyArray<{
  lit: number;
  orgs: boolean;
  title: string;
  text: string;
  planned: boolean;
}> = [
  {
    lit: 1,
    orgs: false,
    planned: false,
    title: "Today: the weekly quest",
    text: "About $1,000 of the $10,000 Intuition.box spends each month is decided this way.",
  },
  {
    lit: 4,
    orgs: false,
    planned: true,
    title: "Next: missions",
    text: "Intuition.box missions could be proposed, voted and reviewed the same way.",
  },
  {
    lit: 10,
    orgs: false,
    planned: true,
    title: "Then: anything else",
    text: "Any other decision of Intuition.box could follow.",
  },
  {
    lit: 10,
    orgs: true,
    planned: true,
    title: "Beyond: other organisations",
    text: "If it works well for Intuition.box, it might expand to other organisations too.",
  },
];

/** From one tenth of the monthly budget to the whole of it, then to other organisations. Only the first stage exists. */
export function Expansion() {
  const { at, pick, hold } = useAutoStep(GROWTH.length, 3400);
  const stage = GROWTH[at];
  return (
    <div className={frame} {...hold}>
      <div className="flex items-end gap-4">
        <div className="min-w-0 flex-1">
          <div className="mb-1.5 flex justify-between font-mono text-xs text-muted">
            <span>Intuition.box monthly budget</span>
            <span>$10,000</span>
          </div>
          <div className="flex gap-1">
            {Array.from({ length: 10 }, (_, i) => (
              <span
                key={i}
                style={{ transitionDelay: `${i * 40}ms` }}
                className={`h-9 flex-1 rounded-md border duration-(--duration-lg) motion-color ${
                  i === 0
                    ? "border-primary bg-primary"
                    : i < stage.lit
                      ? "border-primary/70 bg-primary/25"
                      : "border-edge bg-transparent"
                }`}
              />
            ))}
          </div>
        </div>
        <div
          className={`flex shrink-0 gap-1 transition-opacity duration-(--duration-lg) ${stage.orgs ? "opacity-100" : "opacity-0"}`}
          aria-hidden
        >
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className="h-9 w-9 rounded-md border border-dashed border-(--wave-indigo-400)/80 bg-(--wave-indigo-400)/15"
            />
          ))}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {GROWTH.map((g, i) => (
          <button
            key={g.title}
            type="button"
            onClick={() => pick(i)}
            aria-current={i === at ? "step" : undefined}
            className={`rounded-full border px-3 py-1 text-xs font-medium motion-color focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:outline-none ${
              i === at
                ? "border-primary bg-primary text-white"
                : "border-line text-muted hover:text-contrast"
            }`}
          >
            {g.title.split(":")[0]}
          </button>
        ))}
      </div>
      <p className={caption} aria-live="polite">
        <span className="font-medium text-contrast">{stage.title}.</span>{" "}
        {stage.text}{" "}
        {stage.planned && (
          <span className="rounded-full bg-warning/15 px-2 py-0.5 text-xs font-medium text-warning">
            possible, not decided
          </span>
        )}
      </p>
    </div>
  );
}

interface ChainAccount {
  name: string;
  contract: string;
  holds: string;
}
interface ChainLink {
  name: string;
  signer: string;
  /** Signed by the wallet itself: shown as the step that asks the person. */
  popup: boolean;
}
interface ChainStep {
  text: string;
  accounts: readonly number[];
  link: number | null;
}

/** The columns of a chain on a wide screen: an account, then a link, and so on. */
const CHAIN_COLUMNS: Record<number, string> = {
  3: "lg:grid-cols-[1fr_auto_1fr_auto_1fr]",
  4: "lg:grid-cols-[1fr_auto_1fr_auto_1fr_auto_1fr]",
};

/** Accounts in a row with the link between each pair, lit step by step. */
function ChainDiagram({
  accounts,
  links,
  steps,
}: {
  accounts: readonly ChainAccount[];
  links: readonly ChainLink[];
  steps: readonly ChainStep[];
}) {
  const { at, pick, hold } = useAutoStep(steps.length, 4200);
  const step = steps[at];
  return (
    <div className={frame} {...hold}>
      <ol
        className={`grid gap-2 lg:items-stretch ${CHAIN_COLUMNS[accounts.length]}`}
      >
        {accounts.map((a, i) => (
          <li key={a.name} className="contents">
            <div
              className={`rounded-lg border p-3 transition-all duration-(--duration-lg) ${
                step.accounts.includes(i)
                  ? "border-primary bg-primary/10"
                  : "border-edge opacity-50"
              }`}
            >
              <p className="text-sm leading-snug font-medium text-contrast">
                {a.name}
              </p>
              <p className="mt-1 font-mono text-xs text-primary">
                {a.contract}
              </p>
              <p className="mt-1 text-xs leading-snug text-muted">
                holds {a.holds}
              </p>
            </div>
            {i < links.length && (
              <div
                className={`flex items-center gap-2 px-1 transition-opacity duration-(--duration-lg) lg:w-24 lg:flex-col lg:justify-center ${step.link === i ? "opacity-100" : "opacity-40"}`}
              >
                <span
                  aria-hidden
                  className={`font-mono text-lg ${step.link === i ? "text-primary" : "text-subtle"}`}
                >
                  <span className="lg:hidden">↓</span>
                  <span className="hidden lg:inline">→</span>
                </span>
                <span className="text-center text-xs leading-tight text-muted">
                  {links[i].name}
                  <br />
                  <span
                    className={links[i].popup ? "text-warning" : "text-subtle"}
                  >
                    signed by {links[i].signer}
                  </span>
                </span>
              </div>
            )}
          </li>
        ))}
      </ol>
      <div className="mt-4 flex items-start gap-3">
        <div className="flex shrink-0 gap-1.5 pt-1.5">
          {steps.map((_, i) => (
            <button
              key={i}
              type="button"
              onClick={() => pick(i)}
              aria-label={`Step ${i + 1}`}
              aria-current={i === at ? "step" : undefined}
              className={`h-2 w-2 rounded-full motion-color focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:outline-none ${i === at ? "bg-primary" : "bg-contour"}`}
            />
          ))}
        </div>
        <p
          className="min-h-16 text-sm leading-relaxed text-muted"
          aria-live="polite"
        >
          {step.text}
        </p>
      </div>
    </div>
  );
}

const ACCOUNTS: readonly ChainAccount[] = [
  {
    name: "Your voting account",
    contract: "HybridDeleGator",
    holds: "your voting budget",
  },
  {
    name: "Your delegation account",
    contract: "MultiSigDeleGator",
    holds: "nothing",
  },
  {
    name: "Your delegate's delegation account",
    contract: "MultiSigDeleGator",
    holds: "nothing",
  },
  {
    name: "The next delegation account",
    contract: "MultiSigDeleGator",
    holds: "nothing",
  },
];
const LINKS: readonly ChainLink[] = [
  { name: "manager link", signer: "your wallet, once", popup: true },
  { name: "delegation", signer: "your browser key", popup: false },
  { name: "relay", signer: "the delegate's browser key", popup: false },
];
const CHAIN: readonly ChainStep[] = [
  {
    accounts: [0, 1],
    link: 0,
    text: "Your voting account delegates to your own delegation account. Your wallet signs this once, at setup. It only allows deposits on quest entries, credited to your wallet.",
  },
  {
    accounts: [1, 2],
    link: 1,
    text: "Your delegation account delegates to your delegate's delegation account. Your browser key signs: no wallet popup.",
  },
  {
    accounts: [2, 3],
    link: 2,
    text: "A delegate can pass your voice on, from its delegation account to another one. Its own browser key signs.",
  },
  {
    accounts: [0, 3],
    link: null,
    text: "The vote: the last delegation account presents the whole chain. Every link is checked, then your voting account makes the deposit, credited to your wallet.",
  },
];

/** How a voice travels between accounts: voting account, then delegation account to delegation account, with each account's contract. */
export function AccountChain() {
  return <ChainDiagram accounts={ACCOUNTS} links={LINKS} steps={CHAIN} />;
}

const AGENT_ACCOUNTS: readonly ChainAccount[] = [
  {
    name: "Your wallet",
    contract: "EIP-7702 smart account",
    holds: "your TRUST and your positions",
  },
  {
    name: "Your agent delegation account",
    contract: "HybridDeleGator",
    holds: "nothing",
  },
  {
    name: "Your agent's key",
    contract: "plain key, on your computer",
    holds: "a little TRUST for network fees",
  },
];
const AGENT_LINKS: readonly ChainLink[] = [
  { name: "ceiling", signer: "your wallet, in your terminal", popup: true },
  { name: "agent link", signer: "your wallet, in your profile", popup: true },
];
const AGENT_CHAIN: readonly ChainStep[] = [
  {
    accounts: [0, 1],
    link: 0,
    text: "The ceiling: your wallet lets your agent delegation account act on the MultiVault, up to the most you would ever accept. You sign it once, in your terminal. Only your agent's key can use it.",
  },
  {
    accounts: [1, 2],
    link: 1,
    text: "The agent link: your agent delegation account gives your agent's key its limits for now. Your wallet signs it in your profile. It can only be tighter than the ceiling.",
  },
  {
    accounts: [0, 2],
    link: null,
    text: "An action: your agent presents the agent link and the ceiling. Every rule of both is checked, then the call runs as your wallet: deposits and creations are yours.",
  },
];

/** How a member's agent gets its limits: wallet, agent delegation account, agent key, with who signs each link (ADR 0102). */
export function AgentChain() {
  return (
    <ChainDiagram
      accounts={AGENT_ACCOUNTS}
      links={AGENT_LINKS}
      steps={AGENT_CHAIN}
    />
  );
}
