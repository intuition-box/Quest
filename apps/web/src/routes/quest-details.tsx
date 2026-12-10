import { useState } from "react";
import { Link, useParams } from "react-router";

import { Skeleton } from "@0xintuition/buildproof_ui";
import {
  COUNT_TRIPLES_TO_OBJECT,
  type CountTriplesToObjectData,
  type CountTriplesToObjectVars,
} from "@intuition-box/core/intuition/queries";
import { BEST_OF, META } from "@intuition-box/core/quests/constants";

import { useIntuitionQuery } from "@/intuition/use-intuition-query";
import { BLOCK_EXPLORER_URL } from "@/lib/constants";
import { LiveSplit } from "@/quests/live-split";
import { adminMetaValue } from "@/quests/ontology";
import { parseAmount } from "@/quests/reward";
import {
  ipfsToGatewayUrl,
  questSchedule,
  useQuestAtom,
} from "@/quests/use-quests";

// ------------------------------------------------------------------ helpers

const DAY = 24 * 60 * 60 * 1000;

const formatDate = (d: Date, timeZone?: string) =>
  d.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone,
  });

/** "in 12 days", "3 weeks ago"… */
const relative = (from: Date, to: Date) => {
  const days = Math.round((to.getTime() - from.getTime()) / DAY);
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  const abs = Math.abs(days);
  if (abs >= 60) return rtf.format(Math.round(days / 30), "month");
  if (abs >= 14) return rtf.format(Math.round(days / 7), "week");
  return rtf.format(days, "day");
};

const formatAmount = (n: number) =>
  n.toLocaleString(undefined, { maximumFractionDigits: 2 });

type Phase = "upcoming" | "live" | "ended" | "unknown";

function schedule(start: Date | null, end: Date | null, now: Date) {
  if (!start || !end || end <= start) {
    return {
      phase: "unknown" as Phase,
      progress: 0,
      caption: "Not scheduled yet",
    };
  }
  if (now < start) {
    return {
      phase: "upcoming" as Phase,
      progress: 0,
      caption: `Opens ${relative(now, start)}`,
    };
  }
  if (now > end) {
    return {
      phase: "ended" as Phase,
      progress: 1,
      caption: `Ended ${relative(now, end)}`,
    };
  }
  const progress =
    (now.getTime() - start.getTime()) / (end.getTime() - start.getTime());
  const left = Math.max(1, Math.ceil((end.getTime() - now.getTime()) / DAY));
  return {
    phase: "live" as Phase,
    progress,
    caption: `${left} day${left > 1 ? "s" : ""} left`,
  };
}

const PHASE_CHIP: Record<Phase, { label: string; cls: string }> = {
  upcoming: {
    label: "Upcoming",
    cls: "border-ib-teal/40 bg-ib-teal/10 text-ib-teal",
  },
  live: {
    label: "Live",
    cls: "border-ib-brand/40 bg-ib-brand/10 text-ib-brand",
  },
  ended: { label: "Ended", cls: "border-white/15 bg-white/5 text-white/60" },
  unknown: {
    label: "Proposal",
    cls: "border-ib-lilac/40 bg-ib-lilac/10 text-ib-lilac",
  },
};

const PLACES = [
  { predicate: "First Place", short: "1st", bar: "bg-ib-brand" },
  { predicate: "Second Place", short: "2nd", bar: "bg-ib-brand/60" },
  { predicate: "Third Place", short: "3rd", bar: "bg-ib-brand/30" },
] as const;

const card = "rounded-2xl border border-white/10 bg-ib-card p-5 md:p-6";
const eyebrow =
  "font-sans text-[11px] font-medium uppercase tracking-[0.14em] text-white/45";

// ------------------------------------------------------------------ page

export default function QuestDetails() {
  // `$id` = the quest atom's bytes32 term_id
  const { id } = useParams();
  return <QuestInfos questId={id ?? ""} />;
}

function DetailsSkeleton() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-56 w-full rounded-2xl" />
      <Skeleton className="h-10 w-2/3" />
      <Skeleton className="h-5 w-1/2" />
      <Skeleton className="h-36 w-full rounded-2xl" />
      <div className="grid gap-6 lg:grid-cols-3">
        <Skeleton className="h-56 w-full rounded-2xl lg:col-span-2" />
        <Skeleton className="h-56 w-full rounded-2xl" />
      </div>
    </div>
  );
}

interface QuestInfosProps {
  questId: string;
}

export const QuestInfos = ({ questId }: QuestInfosProps) => {
  const { atom, ipfs, isLoading, isLoadingIpfs, error, notFound } =
    useQuestAtom(questId);

  const submissions = useIntuitionQuery<
    CountTriplesToObjectData,
    CountTriplesToObjectVars
  >(
    ["submission-count"],
    COUNT_TRIPLES_TO_OBJECT,
    { objectId: questId, predicateLabel: BEST_OF },
    { enabled: !!questId, live: true },
  );

  if (error) {
    console.error("Error loading quest:", error);
    return (
      <div className={`${card} text-white/70`}>
        This quest couldn&apos;t be loaded. Check your connection and refresh
        the page.
      </div>
    );
  }
  if (isLoading) return <DetailsSkeleton />;
  if (notFound || !atom) {
    return (
      <div className={`${card} text-white/70`}>
        No quest exists at this address.{" "}
        <Link to="/app" className="text-ib-brand hover:text-ib-brand/80">
          Browse quests
        </Link>
      </div>
    );
  }

  const meta = atom.as_subject_triples;
  const name = atom.label || ipfs?.name || "Untitled quest";
  const description = ipfs?.description;
  const image = ipfsToGatewayUrl(atom.image) || ipfsToGatewayUrl(ipfs?.image);
  const briefUrl = ipfs?.url;
  const {
    start = null,
    end = null,
    status: schedStatus,
    timeZone,
  } = questSchedule(meta);
  const now = new Date();
  const sched = schedule(start, end, now);

  const total = parseAmount(adminMetaValue(meta, META.reward));
  const places = PLACES.map((p) => ({
    ...p,
    value: parseAmount(adminMetaValue(meta, p.predicate)),
  })).filter((p) => p.value);
  const unit = total?.unit || places[0]?.value?.unit || "";
  const splitBase =
    total?.amount || places.reduce((sum, p) => sum + (p.value?.amount ?? 0), 0);

  const submissionCount = submissions.data?.triples_aggregate.aggregate?.count;
  const chip = PHASE_CHIP[sched.phase];

  return (
    <article className="space-y-6 pb-10 text-white">
      {/* ------------------------------------------------ hero */}
      <header className="relative overflow-hidden rounded-2xl border border-white/10 bg-ib-card">
        <div className="relative h-48 md:h-64">
          {image && !image.startsWith("/") ? (
            <img
              src={image}
              alt=""
              className="absolute inset-0 h-full w-full object-cover opacity-80"
            />
          ) : (
            <div className="absolute inset-0 grid place-items-center bg-hero-glow-mint [background-position:50%_-600px,50%_-160px]">
              <img
                src="/brand/icon-dark.svg"
                alt=""
                className="-mt-10 h-14 w-14 rounded-xl"
              />
            </div>
          )}
          <div className="absolute inset-0 bg-linear-to-t from-ib-card via-ib-card/60 to-transparent" />
        </div>
        <div className="relative -mt-16 px-5 pb-6 md:-mt-20 md:px-8">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${chip.cls}`}
            >
              {sched.phase === "live" && (
                <span className="h-1.5 w-1.5 rounded-full bg-ib-brand motion-safe:animate-pulse" />
              )}
              {chip.label}
            </span>
          </div>
          <div className="mt-3 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <h1 className="text-3xl font-semibold tracking-tight md:text-5xl">
              {name}
            </h1>
            <div className="flex shrink-0 flex-wrap gap-2">
              {briefUrl && (
                <a
                  href={briefUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center justify-center gap-2 rounded-full border border-white/15 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-white/5 focus-visible:ring-2 focus-visible:ring-ib-brand/60 focus-visible:outline-hidden"
                >
                  Read the brief
                  <span aria-hidden>↗</span>
                </a>
              )}
              <Link
                to="../vote"
                relative="path"
                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-full bg-ib-brand px-5 py-2.5 text-sm font-medium text-ib-brand-dark transition-colors hover:bg-ib-brand/85 focus-visible:ring-2 focus-visible:ring-ib-brand/60 focus-visible:outline-hidden"
              >
                {sched.phase === "ended"
                  ? "See the entries"
                  : "Vote on entries"}
                <span aria-hidden>→</span>
              </Link>
            </div>
          </div>
          <p className="mt-4 max-w-[65ch] text-[15px] leading-relaxed text-white/70">
            {description ||
              (isLoadingIpfs ? "Loading description…" : "No description yet.")}
          </p>
        </div>
      </header>

      {/* ------------------------------------------------ schedule (signature) */}
      <section className={card} aria-labelledby="schedule-title">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="schedule-title" className={eyebrow}>
            Schedule
          </h2>
          <span className="text-sm font-medium text-white/85">
            {sched.caption}
          </span>
        </div>

        {start && end ? (
          <>
            <div
              className="relative mt-6 h-2 rounded-full bg-white/10"
              role="progressbar"
              aria-label="Quest progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(sched.progress * 100)}
            >
              <div
                className={`absolute inset-y-0 left-0 rounded-full ${
                  sched.phase === "ended" ? "bg-white/30" : "bg-ib-brand"
                }`}
                style={{ width: `${sched.progress * 100}%` }}
              />
              {sched.phase === "live" && (
                <div
                  className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2"
                  style={{ left: `${sched.progress * 100}%` }}
                >
                  <div className="h-4 w-4 rounded-full border-2 border-ib-card bg-white shadow-[0_0_0_4px_rgba(141,241,201,0.35)]" />
                  <div className="absolute top-6 left-1/2 -translate-x-1/2 text-[11px] font-medium whitespace-nowrap text-white/80">
                    Today
                  </div>
                </div>
              )}
            </div>
            <div className="mt-8 flex justify-between font-mono text-sm tabular-nums">
              <div>
                <div className={eyebrow}>Starts</div>
                <div className="mt-1 text-white/90">
                  {formatDate(start, timeZone)}
                </div>
              </div>
              <div className="text-center">
                <div className={eyebrow}>Duration</div>
                <div className="mt-1 text-white/90">
                  {Math.round((end.getTime() - start.getTime()) / DAY)} days
                </div>
              </div>
              <div className="text-right">
                <div className={eyebrow}>Ends</div>
                <div className="mt-1 text-white/90">
                  {formatDate(end, timeZone)}
                </div>
              </div>
            </div>
          </>
        ) : (
          <p className="mt-3 text-sm text-white/60">
            The organizer hasn&apos;t published start and end dates yet.
          </p>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* ------------------------------------------------ prize pool */}
        <section
          className={`${card} lg:col-span-2`}
          aria-labelledby="reward-title"
        >
          <h2 id="reward-title" className={eyebrow}>
            Reward
          </h2>
          {total || places.length ? (
            <>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="font-mono text-4xl font-semibold tabular-nums">
                  {formatAmount(splitBase)}
                </span>
                <span className="text-lg text-white/60">{unit}</span>
              </div>

              <LiveSplit
                questId={questId}
                total={splitBase}
                unit={unit}
                status={schedStatus}
                end={end}
              />
            </>
          ) : (
            <p className="mt-3 text-sm text-white/60">
              No reward announced yet.
            </p>
          )}
        </section>

        {/* ------------------------------------------------ facts */}
        <aside className={card} aria-label="Quest facts">
          <dl className="space-y-5">
            <div>
              <dt className={eyebrow}>Entries</dt>
              <dd className="mt-1 flex items-baseline justify-between">
                <span className="font-mono text-3xl font-semibold tabular-nums">
                  {submissionCount ?? "—"}
                </span>
                <Link
                  to="../vote"
                  relative="path"
                  className="text-sm text-ib-brand hover:text-ib-brand/80"
                >
                  See all →
                </Link>
              </dd>
            </div>
            <div>
              <dt className={eyebrow}>Organizer</dt>
              <dd className="mt-1">
                <a
                  href={`${BLOCK_EXPLORER_URL}/address/${atom.creator?.id ?? ""}`}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono text-sm text-white/85 hover:text-white"
                >
                  {atom.creator?.label && !atom.creator.label.startsWith("0x")
                    ? atom.creator.label
                    : shortHex(atom.creator?.id)}{" "}
                  <span aria-hidden className="text-white/40">
                    ↗
                  </span>
                </a>
              </dd>
            </div>
            <div>
              <dt className={eyebrow}>Listed on-chain</dt>
              <dd className="mt-1 font-mono text-sm text-white/85 tabular-nums">
                {atom.created_at ? formatDate(new Date(atom.created_at)) : "—"}
              </dd>
            </div>
            <div>
              <dt className={eyebrow}>Quest ID</dt>
              <dd className="mt-1">
                <CopyId value={atom.term_id} />
              </dd>
            </div>
          </dl>
        </aside>
      </div>
    </article>
  );
};

const shortHex = (v?: string | null) =>
  v ? `${v.slice(0, 6)}…${v.slice(-4)}` : "—";

function CopyId({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard?.writeText(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className="group inline-flex items-center gap-2 rounded-md font-mono text-sm text-white/85 hover:text-white focus-visible:ring-2 focus-visible:ring-white/40 focus-visible:outline-hidden"
      aria-label="Copy quest ID"
    >
      {shortHex(value)}
      <span className="text-xs text-white/45 group-hover:text-white/70">
        {copied ? "Copied" : "Copy"}
      </span>
    </button>
  );
}
