import { useId, type ReactNode } from "react";

/** A neutral pill: the profile's secondary buttons and links. */
export const pillCls =
  "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs font-medium text-white/80 transition-colors hover:border-white/30 hover:bg-white/10 hover:text-white focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-white/40 disabled:cursor-not-allowed disabled:opacity-50";

/** A red pill: an action that cannot be undone, and its confirmation. */
export const dangerPillCls =
  "inline-flex items-center whitespace-nowrap rounded-full border border-ib-red/60 bg-ib-red/10 px-3 py-1 text-xs font-medium text-ib-red transition-colors hover:bg-ib-red/20 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ib-red/50 disabled:cursor-not-allowed disabled:opacity-50";

const eyebrow = "text-[11px] font-medium uppercase tracking-[0.14em]";

/** One part of a card's modal under a small uppercase heading (ADR 0087). */
export function ModalSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-2">
      <h3 id={id} className={`${eyebrow} text-white/45`}>
        {title}
      </h3>
      {children}
    </section>
  );
}

/** The facts of a card's modal, one `Detail` per row. */
export function DetailList({ children }: { children: ReactNode }) {
  return (
    <dl className="divide-y divide-white/5 rounded-xl border border-white/[0.07] bg-black/20 px-3">
      {children}
    </dl>
  );
}

/** One fact: its label left, its value right; `mono` for data. */
export function Detail({
  label,
  mono,
  children,
}: {
  label: string;
  mono?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2 text-sm">
      <dt className="shrink-0 text-white/50">{label}</dt>
      <dd
        className={`min-w-0 text-right break-all text-white/90 ${mono ? "font-mono" : ""}`}
      >
        {children}
      </dd>
    </div>
  );
}

/** The last part of a card's modal, for an action that cannot be undone: what it does, then the red action. */
export function DangerZone({
  explanation,
  children,
}: {
  explanation: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="space-y-3 rounded-xl border border-ib-red/30 bg-ib-red/[0.04] p-4"
    >
      <h3 id={id} className={`${eyebrow} text-ib-red`}>
        Danger zone
      </h3>
      <p className="max-w-[62ch] text-sm leading-relaxed text-white/70">
        {explanation}
      </p>
      {children}
    </section>
  );
}
