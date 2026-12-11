import { useId, type ReactNode } from "react";

import { AccountAvatar } from "@intuition-box/ui/account-avatar";
import { Badge } from "@waveso/ui/badge";
import { Button } from "@waveso/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@waveso/ui/dialog";
import { Skeleton } from "@waveso/ui/skeleton";
import type { Address } from "viem";

import { shortAddress } from "@/components/account";

import { usePoint } from "./use-point";

/** How a card reads: live, not created yet (dashed), needing the user (amber) or not built (greyed). */
export type CardState = "live" | "not-set-up" | "attention" | "coming-soon";

const FRAME: Record<CardState, string> = {
  live: "border-edge bg-surface",
  "not-set-up": "border-dashed border-line bg-transparent",
  attention: "border-warning/40 bg-surface",
  "coming-soon": "border-dashed border-edge bg-transparent",
};

export interface FigureProps {
  value: ReactNode;
  label: string;
  tone?: "warn";
}

/** One figure of a card closed: the value in mono, its label under it. */
export function Figure({ value, label, tone }: FigureProps) {
  return (
    <div className="min-w-0 rounded-lg border border-edge bg-foundation px-3 py-2">
      <dt className="sr-only">{label}</dt>
      <dd
        className={`truncate font-mono text-lg leading-none tabular-nums ${tone === "warn" ? "text-warning" : "text-contrast"}`}
      >
        {value}
      </dd>
      <dd aria-hidden className="mt-1 truncate text-xs text-muted">
        {label}
      </dd>
    </div>
  );
}

/** How a card stands while one account is pointed at: itself, one that controls it, or neither. */
export type CardEmphasis = "focus" | "related" | "dim";

const EMPHASIS: Record<CardEmphasis, string> = {
  focus: "ring-1 ring-contour",
  related: "shadow-md ring-2 shadow-primary/30 ring-primary/70",
  dim: "opacity-45",
};

export interface AccountCardProps {
  id?: string;
  title: string;
  account?: Address;
  /** The line under the title when it is not the account's address. */
  subtitle?: ReactNode;
  /** The subtitle's element id, for a control it describes. */
  subtitleId?: string;
  state: CardState;
  /** One line under the title: what the account is, or what it needs. */
  note: ReactNode;
  /** False when the settings already say what the note says, as the recovery does. */
  noteInModal?: boolean;
  figures?: ReactNode;
  /** A line under the figures. */
  summary?: ReactNode;
  /** Whether its settings' modal is open. */
  open?: boolean;
  /** Opens or closes the settings' modal; a card without settings needs none. */
  onToggle?: () => void;
  /** The settings, shown in the modal. */
  children?: ReactNode;
  /** A control in the footer instead of "Manage" (the agent's "Add"). */
  action?: ReactNode;
  /**
   * Its state is still being read: the title and the note stay, and grey
   * shapes hold the place of the address, the figures and "Manage", at the
   * size they take once read, so the card does not change height.
   */
  loading?: boolean;
  /** Its place in what the control band shows; none when no account is pointed at. */
  emphasis?: CardEmphasis;
  /** The pointer or the focus entered (true) or left (false) the card. */
  onPoint?: (on: boolean) => void;
  /** A short tag after the title: the delegation account's signing policy. */
  badge?: ReactNode;
}

/**
 * One account of the profile's dashboard (ADRs 0080, 0082), in the
 * onboarding's card style: its name and address and its figures; "Manage"
 * opens its settings in a modal. A card without settings has no "Manage".
 */
export function AccountCard({
  id,
  title,
  account,
  subtitle,
  subtitleId,
  state,
  note,
  noteInModal = true,
  figures,
  summary,
  open,
  onToggle,
  children,
  action,
  loading = false,
  emphasis,
  onPoint,
  badge,
}: AccountCardProps) {
  const titleId = useId();
  const frame = usePoint<HTMLElement>(onPoint);
  return (
    <section
      id={id}
      tabIndex={id ? -1 : undefined}
      aria-labelledby={titleId}
      aria-busy={loading || undefined}
      data-emphasis={emphasis}
      ref={frame}
      className={`flex min-w-0 flex-col rounded-lg border motion-color focus-visible:outline-hidden ${FRAME[loading ? "live" : state]} ${emphasis ? EMPHASIS[emphasis] : ""}`}
    >
      <div className="flex items-center gap-3 px-4 pt-4">
        {loading ? (
          <Skeleton aria-hidden className="size-10 shrink-0 rounded-full" />
        ) : account ? (
          <AccountAvatar address={account} size="lg" />
        ) : (
          <span
            aria-hidden
            className="h-10 w-10 shrink-0 rounded-full border border-dashed border-line"
          />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <h3 id={titleId} className="truncate font-medium text-contrast">
              {title}
            </h3>
            {badge && !loading && <Badge variant="outline">{badge}</Badge>}
          </div>
          {loading ? (
            <div id={subtitleId} className="py-0.5">
              <span className="sr-only">Loading…</span>
              <Skeleton aria-hidden className="h-3 w-24" />
            </div>
          ) : (
            <p
              id={subtitleId}
              className={`truncate text-xs text-muted ${!subtitle && account ? "font-mono" : ""}`}
              title={account}
            >
              {subtitle ?? (account ? shortAddress(account) : "Not set up")}
            </p>
          )}
        </div>
      </div>
      <div className="space-y-3 px-4 pt-3 pb-3">
        <p
          className={`text-xs leading-relaxed ${state === "attention" && !loading ? "text-warning" : "text-muted"}`}
        >
          {note}
        </p>
        {loading ? (
          <div aria-hidden className="grid grid-cols-2 gap-2">
            <Skeleton className="h-13.5 rounded-lg" />
            <Skeleton className="h-13.5 rounded-lg" />
          </div>
        ) : (
          <>
            {figures && <dl className="grid grid-cols-2 gap-2">{figures}</dl>}
            {summary && <p className="text-xs text-muted">{summary}</p>}
          </>
        )}
      </div>
      <div className="mt-auto flex h-11 items-center justify-end gap-3 px-4 text-xs text-subtle">
        {loading ? (
          <Skeleton aria-hidden className="h-6 w-16 rounded-full" />
        ) : (
          (action ??
          (children && (
            <Button
              aria-haspopup="dialog"
              aria-label={`Manage ${title}`}
              onClick={onToggle}
              variant="outline"
              size="xs"
              className="shrink-0"
            >
              Manage
            </Button>
          )))
        )}
      </div>
      {children && !loading && (
        <Dialog open={!!open} onOpenChange={(next) => !next && onToggle?.()}>
          {/* the title, then the note right under it (ADR 0087); without the note, the settings' own alert describes the dialog */}
          <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
              {noteInModal && (
                <DialogDescription
                  className={`text-sm leading-relaxed ${state === "attention" ? "text-warning" : "text-muted"}`}
                >
                  {note}
                </DialogDescription>
              )}
            </DialogHeader>
            <div className="mt-2 space-y-6">{children}</div>
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}
