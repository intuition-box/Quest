import { useEffect, useId, useRef, type ReactNode } from "react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@0xintuition/buildproof_ui";
import type { Address } from "viem";

import { addressGradient, shortAddress } from "@/components/account-picker";

/** How a card reads: live, not created yet (dashed), needing the user (amber) or not built (greyed). */
export type CardState = "live" | "not-set-up" | "attention" | "coming-soon";

const FRAME: Record<CardState, string> = {
  live: "border-white/10 bg-ib-card",
  "not-set-up": "border-dashed border-white/15 bg-transparent",
  attention: "border-amber-400/40 bg-ib-card",
  "coming-soon": "border-dashed border-white/10 bg-transparent",
};

/** One figure of a card closed: the value in mono, its label under it. */
export function Figure({
  value,
  label,
  tone,
}: {
  value: ReactNode;
  label: string;
  tone?: "warn";
}) {
  return (
    <div className="min-w-0 rounded-xl border border-white/[0.07] bg-black/20 px-3 py-2">
      <dt className="sr-only">{label}</dt>
      <dd
        className={`truncate font-mono text-lg leading-none tabular-nums ${tone === "warn" ? "text-amber-400" : "text-white"}`}
      >
        {value}
      </dd>
      <dd aria-hidden className="mt-1 truncate text-xs text-white/55">
        {label}
      </dd>
    </div>
  );
}

/** One grey shape standing in for a value still being read. */
export function Bone({ className }: { className: string }) {
  return (
    <span
      aria-hidden
      className={`block rounded-md bg-white/[0.07] motion-safe:animate-pulse ${className}`}
    />
  );
}

/** How a card stands while one account is pointed at: itself, one that controls it, or neither. */
export type CardEmphasis = "focus" | "related" | "dim";

const EMPHASIS: Record<CardEmphasis, string> = {
  focus: "ring-1 ring-white/30",
  related: "ring-2 ring-ib-brand/70 shadow-[0_0_24px_-6px] shadow-ib-brand/40",
  dim: "opacity-45",
};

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
}: {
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
}) {
  const titleId = useId();
  // the pointer and the focus are only watched, to light the control band: the card itself is not a control
  const frame = useRef<HTMLElement>(null);
  const pointRef = useRef(onPoint);
  useEffect(() => {
    pointRef.current = onPoint;
  });
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const on = () => pointRef.current?.(true);
    const off = () => pointRef.current?.(false);
    el.addEventListener("pointerenter", on);
    el.addEventListener("pointerleave", off);
    el.addEventListener("focusin", on);
    el.addEventListener("focusout", off);
    return () => {
      el.removeEventListener("pointerenter", on);
      el.removeEventListener("pointerleave", off);
      el.removeEventListener("focusin", on);
      el.removeEventListener("focusout", off);
    };
  }, []);
  return (
    <section
      id={id}
      tabIndex={id ? -1 : undefined}
      aria-labelledby={titleId}
      aria-busy={loading || undefined}
      data-emphasis={emphasis}
      ref={frame}
      className={`flex min-w-0 flex-col rounded-2xl border transition-[color,background-color,border-color,box-shadow,opacity] focus-visible:outline-hidden ${FRAME[loading ? "live" : state]} ${emphasis ? EMPHASIS[emphasis] : ""}`}
    >
      <div className="flex items-center gap-3 px-4 pt-4">
        {loading ? (
          <Bone className="h-10 w-10 shrink-0 rounded-full" />
        ) : account ? (
          <span
            aria-hidden
            className="h-10 w-10 shrink-0 rounded-full"
            style={{ background: addressGradient(account) }}
          />
        ) : (
          <span
            aria-hidden
            className="h-10 w-10 shrink-0 rounded-full border border-dashed border-white/20"
          />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <h3 id={titleId} className="truncate font-medium text-white">
              {title}
            </h3>
            {badge && !loading && (
              <span className="shrink-0 rounded-full border border-white/15 px-2 py-px font-mono text-[10px] tracking-wide text-white/70">
                {badge}
              </span>
            )}
          </div>
          {loading ? (
            <p id={subtitleId} className="py-0.5">
              <span className="sr-only">Loading…</span>
              <Bone className="h-3 w-24" />
            </p>
          ) : (
            <p
              id={subtitleId}
              className={`truncate text-xs text-white/55 ${subtitle ? "" : "font-mono"}`}
              title={account}
            >
              {subtitle ?? (account ? shortAddress(account) : "Not set up")}
            </p>
          )}
        </div>
      </div>
      <div className="space-y-3 px-4 pt-3 pb-3">
        <p
          className={`text-xs leading-relaxed ${state === "attention" && !loading ? "text-amber-400" : "text-white/55"}`}
        >
          {note}
        </p>
        {loading ? (
          <div aria-hidden className="grid grid-cols-2 gap-2">
            <Bone className="h-[54px] rounded-xl" />
            <Bone className="h-[54px] rounded-xl" />
          </div>
        ) : (
          <>
            {figures && <dl className="grid grid-cols-2 gap-2">{figures}</dl>}
            {summary && <p className="text-xs text-white/70">{summary}</p>}
          </>
        )}
      </div>
      <div className="mt-auto flex h-11 items-center justify-end gap-3 px-4 text-xs text-white/45">
        {loading ? (
          <Bone className="h-6 w-16 rounded-full" />
        ) : (
          (action ??
          (children && (
            <button
              type="button"
              aria-haspopup="dialog"
              aria-label={`Manage ${title}`}
              onClick={onToggle}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/15 px-3 py-1 font-medium text-white/80 transition-colors hover:border-white/30 hover:text-white focus-visible:ring-2 focus-visible:ring-white/40 focus-visible:outline-hidden"
            >
              Manage
            </button>
          )))
        )}
      </div>
      {children && !loading && (
        <Dialog open={!!open} onOpenChange={(next) => !next && onToggle?.()}>
          {/* without the note, the settings' own alert describes the dialog: no aria-describedby */}
          {/* the kit pads the header and the content by pb-10 each: the title sits right above the note (ADR 0087) */}
          <DialogContent
            className="max-h-[90vh] max-w-xl gap-3 overflow-y-auto pb-6"
            {...(noteInModal ? {} : { "aria-describedby": undefined })}
          >
            <DialogHeader className="pb-0">
              <DialogTitle>{title}</DialogTitle>
            </DialogHeader>
            {noteInModal && (
              <DialogDescription
                className={`text-sm leading-relaxed ${state === "attention" ? "text-amber-400" : "text-white/60"}`}
              >
                {note}
              </DialogDescription>
            )}
            <div className="mt-2 space-y-6">{children}</div>
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}
