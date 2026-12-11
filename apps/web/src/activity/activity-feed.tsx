import { useEffect, useId, useMemo, useState } from "react";
import { Link } from "react-router";

import { delegatedTxHashes } from "@intuition-box/core/delegation/delegated-votes";
import {
  filterHistory,
  groupHistory,
  type HistoryCast,
  type HistoryFilter,
} from "@intuition-box/core/delegation/history-casts";
import { Button } from "@waveso/ui/button";
import { Skeleton } from "@waveso/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@waveso/ui/toggle-group";
import { ChevronDown } from "lucide-react";
import { formatUnits } from "viem";

import { BLOCK_EXPLORER_URL, CURRENCY_SYMBOL } from "@/lib/constants";

import {
  useActivityFeed,
  type ActivityEvent,
  type FeedStatus,
} from "./use-activity-feed";
import { useRedeemers } from "./use-redeemers";

const shortHex = (v: string) => `${v.slice(0, 6)}…${v.slice(-4)}`;
const accountName = (a: ActivityEvent["account"]) =>
  a.label && !a.label.startsWith("0x") ? a.label : shortHex(a.id);
const formatAmount = (wei: bigint) => {
  const n = Number(formatUnits(wei, 18));
  return `${n < 0.0001 ? n.toExponential(1) : n.toFixed(4).replace(/\.?0+$/, "")} ${CURRENCY_SYMBOL}`;
};

/** Re-renders every `ms` so relative times stay current. */
function useNow(ms = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

const rtf =
  typeof Intl !== "undefined"
    ? new Intl.RelativeTimeFormat(undefined, {
        numeric: "auto",
        style: "short",
      })
    : null;
function ago(at: Date, now: number) {
  const s = Math.round((at.getTime() - now) / 1000);
  const abs = Math.abs(s);
  if (!rtf) return at.toISOString();
  if (abs < 45) return "just now";
  if (abs < 3600) return rtf.format(Math.round(s / 60), "minute");
  if (abs < 86_400) return rtf.format(Math.round(s / 3600), "hour");
  if (abs < 30 * 86_400) return rtf.format(Math.round(s / 86_400), "day");
  return at.toLocaleDateString();
}

const KIND_STYLE: Record<string, { dot: string; icon: string }> = {
  submitted: { dot: "bg-secondary text-contrast", icon: "＋" },
  "voted-for": { dot: "bg-primary/15 text-primary", icon: "↑" },
  "voted-against": { dot: "bg-warning/15 text-warning", icon: "↓" },
  withdrew: { dot: "bg-secondary/50 text-muted", icon: "−" },
  "flipped-for": { dot: "bg-primary/15 text-primary", icon: "⇅" },
  "flipped-against": { dot: "bg-warning/15 text-warning", icon: "⇅" },
};

function StatusBadge({ status }: { status: FeedStatus }) {
  const map: Record<FeedStatus, [string, string]> = {
    connecting: ["Connecting…", "bg-subtle"],
    live: ["Live", "bg-primary motion-safe:animate-pulse"],
    polling: ["Updating every 10s", "bg-info"],
    error: ["Offline", "bg-danger"],
  };
  const [label, dot] = map[status];
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted">
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} aria-hidden />
      {label}
    </span>
  );
}

const sideLabel = (side?: "for" | "against") => (
  <span
    className={
      side === "against"
        ? "font-medium text-warning"
        : "font-medium text-primary"
    }
  >
    {side === "against" ? "AGAINST" : "FOR"}
  </span>
);

const EMPTY =
  "rounded-lg border border-dashed border-edge px-4 py-8 text-center text-sm text-muted";

const ACCOUNT_LINK = "font-mono text-contrast hover:text-contrast";

function AccountLink({ account }: { account: ActivityEvent["account"] }) {
  return (
    <a
      href={`${BLOCK_EXPLORER_URL}/address/${account.id}`}
      target="_blank"
      rel="noreferrer"
      className={ACCOUNT_LINK}
    >
      {accountName(account)}
    </a>
  );
}

/**
 * One delegated cast (ADR 0024, 0025): every vote of one transaction as one
 * block, the detail per owner and entry behind a disclosure.
 */
function CastRow({
  cast,
  now,
  showQuest,
  fresh,
}: {
  cast: HistoryCast<ActivityEvent>;
  now: number;
  /** false in a quest's feed, whose rows omit their quest */
  showQuest: boolean;
  fresh: boolean;
}) {
  const [open, setOpen] = useState(false);
  const detailId = useId();
  const voices = cast.owners.length;
  const severalQuests = cast.quests.length > 1;

  return (
    <li
      className={`flex items-start gap-3 rounded-lg px-3 py-3 duration-(--duration-lg) motion-color ${
        fresh ? "bg-primary/10" : ""
      }`}
    >
      <span
        aria-hidden
        className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/15 text-sm text-primary"
      >
        ↕
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm leading-snug text-muted">
          {cast.delegate ? (
            <a
              href={`${BLOCK_EXPLORER_URL}/address/${cast.delegate}`}
              target="_blank"
              rel="noreferrer"
              className={ACCOUNT_LINK}
            >
              {shortHex(cast.delegate)}
            </a>
          ) : (
            "A delegate"
          )}{" "}
          cast {voices} {voices === 1 ? "voice" : "voices"}
          {showQuest && (
            <>
              {" "}
              in{" "}
              {severalQuests ? (
                `${cast.quests.length} quests`
              ) : (
                <Link
                  to={`/app/quest/${cast.quests[0].id}/overview`}
                  className="text-contrast underline decoration-line underline-offset-2 hover:decoration-muted"
                >
                  {cast.quests[0].label}
                </Link>
              )}
            </>
          )}
        </p>
        <p className="mt-0.5 text-xs text-subtle">
          for{" "}
          {cast.owners.map((owner, i) => (
            <span key={owner.id}>
              {i > 0 && ", "}
              <a
                href={`${BLOCK_EXPLORER_URL}/address/${owner.id}`}
                target="_blank"
                rel="noreferrer"
                className="font-mono text-muted hover:text-contrast"
              >
                {accountName(owner)}
              </a>
            </span>
          ))}{" "}
          ·{" "}
          <span className="font-mono tabular-nums">
            {formatAmount(cast.total)}
          </span>{" "}
          ·{" "}
          <a
            href={`${BLOCK_EXPLORER_URL}/tx/${cast.txHash}`}
            target="_blank"
            rel="noreferrer"
            className="hover:text-muted"
            title={cast.at.toLocaleString()}
          >
            {ago(cast.at, now)} ↗
          </a>
        </p>
        <Button
          variant="outline"
          size="xs"
          aria-expanded={open}
          aria-controls={detailId}
          onClick={() => setOpen((o) => !o)}
          className="mt-2"
        >
          {cast.votes.length} {cast.votes.length === 1 ? "vote" : "votes"}
          <ChevronDown
            aria-hidden
            className={`motion-safe:transition-transform motion-safe:duration-(--duration-sm) motion-safe:ease-(--ease) ${open ? "rotate-180" : ""}`}
          />
        </Button>
        <ul
          id={detailId}
          hidden={!open}
          className="mt-2 space-y-1 border-l border-edge pl-3 text-xs text-muted"
        >
          {cast.votes.map((v) => (
            <li key={v.id}>
              <AccountLink account={v.account} /> {sideLabel(v.side)}{" "}
              <span className="font-medium text-contrast">
                {v.submission.label}
              </span>
              {severalQuests && <> in {v.quest.label}</>}{" "}
              <span className="font-mono text-muted tabular-nums">
                {formatAmount(v.amount)}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </li>
  );
}

/** The History's chips (ADR 0024), each with the empty state of its filter. */
const HISTORY_FILTERS: Array<{
  value: HistoryFilter;
  label: string;
  empty: string;
}> = [
  {
    value: "all",
    label: "All",
    empty:
      "No activity yet. Your votes, the votes you cast for others and the ones cast for you will appear here.",
  },
  {
    value: "mine",
    label: "My votes",
    empty:
      "No votes of your own yet. Your votes, withdrawals and submissions show here.",
  },
  {
    value: "for-others",
    label: "Cast for others",
    empty:
      "No votes cast for others yet. Votes you cast with a delegation show here.",
  },
  {
    value: "for-me",
    label: "Cast for me",
    empty:
      "No votes cast for you yet. Votes your delegates cast with your voting account show here.",
  },
];

/** The home page's quest filter, as toggle buttons: a click filters the History. */
function HistoryChips({
  value,
  onChange,
}: {
  value: HistoryFilter;
  onChange: (f: HistoryFilter) => void;
}) {
  return (
    <ToggleGroup
      aria-label="Filter the History"
      size="sm"
      // the filters wrap on a narrow screen instead of running off it
      className="mb-3 max-w-full flex-wrap"
      value={[value]}
      onValueChange={([next]) => {
        const picked = HISTORY_FILTERS.find((f) => f.value === next);
        if (picked) onChange(picked.value);
      }}
    >
      {HISTORY_FILTERS.map((f) => (
        <ToggleGroupItem key={f.value} value={f.value}>
          {f.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

function ActivityRow({
  event,
  now,
  showQuest,
  fresh,
}: {
  event: ActivityEvent;
  now: number;
  showQuest: boolean;
  fresh: boolean;
}) {
  const styleKey =
    event.kind === "voted" || event.kind === "flipped"
      ? `${event.kind}-${event.side}`
      : event.kind;
  const st = KIND_STYLE[styleKey];
  const sideText = sideLabel(event.side);
  const submission = (
    <span className="font-medium text-contrast">{event.submission.label}</span>
  );

  return (
    <li
      className={`flex items-start gap-3 rounded-lg px-3 py-3 duration-(--duration-lg) motion-color ${
        fresh ? "bg-primary/10" : ""
      }`}
    >
      <span
        aria-hidden
        className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm ${st.dot}`}
      >
        {st.icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm leading-snug text-muted">
          <a
            href={`${BLOCK_EXPLORER_URL}/address/${event.account.id}`}
            target="_blank"
            rel="noreferrer"
            className="font-mono text-contrast hover:text-contrast"
          >
            {accountName(event.account)}
          </a>{" "}
          {event.kind === "submitted" && <>submitted {submission}</>}
          {event.kind === "voted" && (
            <>
              voted {sideText} {submission}
            </>
          )}
          {event.kind === "flipped" && (
            <>
              flipped their vote on {submission}: {sideLabel(event.fromSide)}{" "}
              <span aria-hidden className="text-subtle">
                →
              </span>
              <span className="sr-only">to</span> {sideText}
            </>
          )}
          {event.kind === "withdrew" && (
            <>
              withdrew their {sideText} vote on {submission}
            </>
          )}
          {showQuest && (
            <>
              {" "}
              in{" "}
              <Link
                to={`/app/quest/${event.quest.id}/overview`}
                className="text-contrast underline decoration-line underline-offset-2 hover:decoration-muted"
              >
                {event.quest.label}
              </Link>
            </>
          )}
        </p>
        <p className="mt-0.5 text-xs text-subtle">
          {event.amount > 0n && (
            <span className="font-mono tabular-nums">
              {event.kind === "submitted" ? "initial stake " : ""}
              {formatAmount(event.amount)} ·{" "}
            </span>
          )}
          <a
            href={`${BLOCK_EXPLORER_URL}/tx/${event.txHash}`}
            target="_blank"
            rel="noreferrer"
            className="hover:text-muted"
            title={event.at.toLocaleString()}
          >
            {ago(event.at, now)} ↗
          </a>
        </p>
      </div>
    </li>
  );
}

/**
 * Live activity feed (submissions, votes, withdrawals). The delegated votes
 * of one transaction show as one cast block (ADR 0020, 0024, 0025).
 * - `questId`: only that quest; omit for every quest
 * - `account`: only that wallet's activity, its History, where chips filter
 *   the list by role (All, My votes, Cast for others, Cast for me)
 * - `compact`: short recap (no header, fewer rows) for cards
 */
export function ActivityFeed({
  questId,
  account,
  limit = 50,
  compact = false,
  title = "Activity",
}: {
  questId?: string;
  account?: string;
  limit?: number;
  compact?: boolean;
  title?: string;
}) {
  const { events, loading, status, freshIds, redeemedTxs } = useActivityFeed({
    questId,
    account,
    limit,
  });
  const now = useNow();
  const castBy = useRedeemers(delegatedTxHashes(events));
  const [filter, setFilter] = useState<HistoryFilter>("all");
  // one block per delegated cast in every feed (ADR 0025); the History alone
  // has a wallet, hence the redeemed fallback and the role chips (ADR 0024)
  const items = useMemo(
    () =>
      groupHistory(events, { castBy, wallet: account ?? null, redeemedTxs }),
    [account, events, castBy, redeemedTxs],
  );
  const shown = useMemo(
    () => (account ? filterHistory(items, filter, account) : items),
    [account, items, filter],
  );

  return (
    <section aria-label={title} className="text-contrast">
      <div className="mb-3 flex items-center justify-between gap-3">
        {compact ? (
          <h2 className="text-xl font-bold">{title}</h2>
        ) : (
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        )}
        <StatusBadge status={status} />
      </div>

      {loading ? (
        <ul className="space-y-3">
          {Array.from({ length: compact ? 3 : 6 }).map((_, i) => (
            <li key={i} className="flex items-center gap-3 px-3 py-2">
              <Skeleton className="h-7 w-7 rounded-full" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-3 w-1/3" />
              </div>
            </li>
          ))}
        </ul>
      ) : events.length === 0 && (status === "error" || !account) ? (
        <p className={EMPTY}>
          {status === "error"
            ? "Activity is unavailable right now. Check your connection and refresh the page."
            : questId
              ? "No activity yet. Submissions and votes on this quest will appear here as they happen."
              : "No activity yet. Submissions and votes on any quest will appear here as they happen."}
        </p>
      ) : (
        <>
          {account && <HistoryChips value={filter} onChange={setFilter} />}
          {shown.length === 0 ? (
            <p className={EMPTY}>
              {HISTORY_FILTERS.find((f) => f.value === filter)?.empty}
            </p>
          ) : (
            <ol
              aria-label={`${title} events`}
              className="-mx-3 divide-y divide-line"
              aria-live="polite"
            >
              {shown.map((item) =>
                item.kind === "cast" ? (
                  <CastRow
                    key={item.id}
                    cast={item}
                    now={now}
                    showQuest={!questId}
                    fresh={item.votes.some((v) => freshIds.has(v.id))}
                  />
                ) : (
                  <ActivityRow
                    key={item.event.id}
                    event={item.event}
                    now={now}
                    showQuest={!questId}
                    fresh={freshIds.has(item.event.id)}
                  />
                ),
              )}
            </ol>
          )}
        </>
      )}
    </section>
  );
}
