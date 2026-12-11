import type { ReactNode } from "react";

const CHIP = "rounded-md border border-edge bg-secondary/50 px-2 py-0.5";

/** One atom of the claim. */
const ATOM = `${CHIP} text-contrast`;

/** A kind of atom ("entry", "account") standing for any one of them. */
const KIND = `${CHIP} border-dashed text-muted`;

export interface TripleProps {
  subject: ReactNode;
  predicate: ReactNode;
  object: ReactNode;
  /** The subject names a kind of atom rather than one: its chip is dashed and quieter. */
  subjectIsKind?: boolean;
}

/**
 * A claim as its three atoms, subject, predicate and object, each a chip,
 * joined by short lines. It sits in a line of text and wraps with it.
 */
export function Triple({
  subject,
  predicate,
  object,
  subjectIsKind = false,
}: TripleProps) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-1 align-middle">
      <span className={subjectIsKind ? KIND : ATOM}>{subject}</span>
      <Connector />
      <span className={ATOM}>{predicate}</span>
      <Connector />
      <span className={ATOM}>{object}</span>
    </span>
  );
}

/**
 * The line between two atoms, drawn rather than typed. A screen reader hears a
 * comma there, so the atoms don't run together.
 */
const Connector = () => (
  <span className="h-px w-3 shrink-0 bg-subtle">
    <span className="sr-only">, </span>
  </span>
);
