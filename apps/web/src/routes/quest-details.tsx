import { useState } from "react";
import { Link, useParams } from "react-router";

import {
  COUNT_TRIPLES_TO_OBJECT,
  type CountTriplesToObjectData,
  type CountTriplesToObjectVars,
} from "@intuition-box/core/intuition/queries";
import { BEST_OF, META } from "@intuition-box/core/quests/constants";
import { NoValue } from "@intuition-box/ui/no-value";
import { Badge, type BadgeProps } from "@waveso/ui/badge";
import { buttonVariants } from "@waveso/ui/button";
import { Skeleton } from "@waveso/ui/skeleton";
import { ArrowRight, ArrowUpRight } from "lucide-react";

import { useIntuitionQuery } from "@/intuition/use-intuition-query";
import { BLOCK_EXPLORER_URL } from "@/lib/constants";
import { useNow } from "@/lib/use-now";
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

const PHASE_CHIP: Record<
  Phase,
  { label: string; variant: BadgeProps["variant"] }
> = {
  upcoming: { label: "Upcoming", variant: "outline" },
  live: { label: "Live", variant: "default" },
  ended: { label: "Ended", variant: "secondary" },
  unknown: { label: "Proposal", variant: "outline" },
};

const PLACES = [
  { predicate: "First Place", short: "1st", bar: "bg-primary" },
  { predicate: "Second Place", short: "2nd", bar: "bg-primary/60" },
  { predicate: "Third Place", short: "3rd", bar: "bg-primary/30" },
] as const;

const card = "rounded-lg border border-edge bg-surface p-5 md:p-6";
const eyebrow =
  "font-sans text-xs font-medium uppercase tracking-widest text-subtle";

// ------------------------------------------------------------------ page

export default function QuestDetails() {
  // `$id` = the quest atom's bytes32 term_id
  const { id } = useParams();
  return <QuestInfos questId={id ?? ""} />;
}

function DetailsSkeleton() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-56 w-full rounded-lg" />
      <Skeleton className="h-10 w-2/3" />
      <Skeleton className="h-5 w-1/2" />
      <Skeleton className="h-36 w-full rounded-lg" />
      <div className="grid gap-6 @4xl:grid-cols-3">
        <Skeleton className="h-56 w-full rounded-lg @4xl:col-span-2" />
        <Skeleton className="h-56 w-full rounded-lg" />
      </div>
    </div>
  );
}

interface QuestInfosProps {
  questId: string;
}

export const QuestInfos = ({ questId }: QuestInfosProps) => {
  const nowMs = useNow(60_000);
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
      <div className={`${card} text-muted`}>
        This quest couldn&apos;t be loaded. Check your connection and refresh
        the page.
      </div>
    );
  }
  if (isLoading) return <DetailsSkeleton />;
  if (notFound || !atom) {
    return (
      <div className={`${card} text-muted`}>
        No quest exists at this address.{" "}
        <Link to="/app" className="text-primary hover:text-primary/80">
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
  const now = new Date(nowMs);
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
    <article className="space-y-6 pb-10 text-contrast">
      {/* ------------------------------------------------ hero */}
      <header className="relative overflow-hidden rounded-lg border border-edge bg-surface">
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
                className="-mt-10 h-14 w-14 rounded-lg"
              />
            </div>
          )}
          <div className="absolute inset-0 bg-linear-to-t from-surface via-surface/60 to-transparent" />
        </div>
        <div className="relative -mt-16 px-5 pb-6 md:-mt-20 md:px-8">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={chip.variant}>
              {sched.phase === "live" && (
                <span className="size-1.5 rounded-full bg-white motion-safe:animate-pulse" />
              )}
              {chip.label}
            </Badge>
          </div>
          <div className="mt-3 flex flex-col gap-4 @2xl:flex-row @2xl:items-end @2xl:justify-between">
            <h1 className="text-3xl font-semibold tracking-tight md:text-5xl">
              {name}
            </h1>
            <div className="flex shrink-0 flex-wrap gap-2">
              {briefUrl && (
                <a
                  href={briefUrl}
                  target="_blank"
                  rel="noreferrer"
                  className={buttonVariants({ variant: "outline" })}
                >
                  Read the brief
                  <ArrowUpRight aria-hidden />
                </a>
              )}
              <Link
                to="../vote"
                relative="path"
                className={buttonVariants({ className: "shrink-0" })}
              >
                {sched.phase === "ended"
                  ? "See the entries"
                  : "Vote on entries"}
                <ArrowRight aria-hidden />
              </Link>
            </div>
          </div>
          <p className="mt-4 max-w-prose text-base leading-relaxed text-muted">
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
          <span className="text-sm font-medium text-contrast">
            {sched.caption}
          </span>
        </div>

        {start && end ? (
          <>
            <div
              className="relative mt-6 h-2 rounded-full bg-secondary"
              role="progressbar"
              aria-label="Quest progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(sched.progress * 100)}
            >
              <div
                className={`absolute inset-y-0 left-0 rounded-full ${
                  sched.phase === "ended" ? "bg-subtle" : "bg-primary"
                }`}
                style={{ width: `${sched.progress * 100}%` }}
              />
              {sched.phase === "live" && (
                <div
                  className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2"
                  style={{ left: `${sched.progress * 100}%` }}
                >
                  <div className="size-4 rounded-full border-2 border-surface bg-white ring-4 ring-accent/35" />
                  <div className="absolute top-6 left-1/2 -translate-x-1/2 text-xs font-medium whitespace-nowrap text-contrast">
                    Today
                  </div>
                </div>
              )}
            </div>
            <div className="mt-8 flex justify-between font-mono text-sm tabular-nums">
              <div>
                <div className={eyebrow}>Starts</div>
                <div className="mt-1 text-contrast">
                  {formatDate(start, timeZone)}
                </div>
              </div>
              <div className="text-center">
                <div className={eyebrow}>Duration</div>
                <div className="mt-1 text-contrast">
                  {Math.round((end.getTime() - start.getTime()) / DAY)} days
                </div>
              </div>
              <div className="text-right">
                <div className={eyebrow}>Ends</div>
                <div className="mt-1 text-contrast">
                  {formatDate(end, timeZone)}
                </div>
              </div>
            </div>
          </>
        ) : (
          <p className="mt-3 text-sm text-muted">
            The organizer hasn&apos;t published start and end dates yet.
          </p>
        )}
      </section>

      <div className="grid gap-6 @4xl:grid-cols-3">
        {/* ------------------------------------------------ prize pool */}
        <section
          className={`${card} @4xl:col-span-2`}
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
                <span className="text-lg text-muted">{unit}</span>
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
            <p className="mt-3 text-sm text-muted">No reward announced yet.</p>
          )}
        </section>

        {/* ------------------------------------------------ facts */}
        <aside className={card} aria-label="Quest facts">
          <dl className="space-y-5">
            <div>
              <dt className={eyebrow}>Entries</dt>
              <dd className="mt-1 flex items-baseline justify-between">
                <span className="font-mono text-3xl font-semibold tabular-nums">
                  {submissionCount ?? <NoValue label="Unknown" />}
                </span>
                <Link
                  to="../vote"
                  relative="path"
                  className="text-sm text-primary hover:text-primary/80"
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
                  className="font-mono text-sm text-contrast hover:text-contrast"
                >
                  {atom.creator?.label && !atom.creator.label.startsWith("0x")
                    ? atom.creator.label
                    : shortHex(atom.creator?.id)}{" "}
                  <span aria-hidden className="text-subtle">
                    ↗
                  </span>
                </a>
              </dd>
            </div>
            <div>
              <dt className={eyebrow}>Listed on-chain</dt>
              <dd className="mt-1 font-mono text-sm text-contrast tabular-nums">
                {atom.created_at ? (
                  formatDate(new Date(atom.created_at))
                ) : (
                  <NoValue label="Unknown" />
                )}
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
  v ? `${v.slice(0, 6)}…${v.slice(-4)}` : <NoValue label="Unknown" />;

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
      className="group inline-flex items-center gap-2 rounded-md font-mono text-sm text-contrast hover:text-contrast focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:outline-hidden"
      aria-label="Copy quest ID"
    >
      {shortHex(value)}
      <span className="text-xs text-subtle group-hover:text-muted">
        {copied ? "Copied" : "Copy"}
      </span>
    </button>
  );
}
