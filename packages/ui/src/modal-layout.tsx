import { useId, type ReactNode } from "react";

/*
 * The parts of a card's modal (ADR 0087): sections under a small heading,
 * a list of facts, and the danger zone for what cannot be undone.
 */

const eyebrow = "text-xs font-medium uppercase tracking-widest";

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
      <h3 id={id} className={`${eyebrow} text-subtle`}>
        {title}
      </h3>
      {children}
    </section>
  );
}

/** The facts of a card's modal, one `Detail` per row. */
export function DetailList({ children }: { children: ReactNode }) {
  return (
    <dl className="divide-y divide-line rounded-lg border border-edge bg-foundation px-3">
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
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd
        className={`min-w-0 text-right wrap-anywhere text-contrast ${mono ? "font-mono" : ""}`}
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
      className="space-y-3 rounded-lg border border-danger/30 bg-danger/4 p-4"
    >
      <h3 id={id} className={`${eyebrow} text-danger`}>
        Danger zone
      </h3>
      <p className="max-w-prose text-sm leading-relaxed text-muted">
        {explanation}
      </p>
      {children}
    </section>
  );
}
