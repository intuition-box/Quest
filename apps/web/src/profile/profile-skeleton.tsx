import type { ReactNode } from "react";

import { Skeleton } from "@waveso/ui/skeleton";

/**
 * The profile's lists while they are read: each drawn near the size its
 * content takes, so the page does not jump when the chain answers. Shapes
 * only, hidden from screen readers; one status line says what is loading.
 * (The account cards hold their own place: see `AccountCard`'s `loading`.)
 */

/** What is loading, said once for screen readers; the shapes around it are decoration. */
function Loading({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div role="status" aria-busy className={className}>
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

/** The delegates panel: its heading line, then a few delegates with their share. */
export function DelegatesSkeleton() {
  return (
    <Loading
      label="Loading your delegates…"
      className="bg-ib-card rounded-2xl border border-white/10 p-5 md:p-6"
    >
      <div className="space-y-2">
        <Skeleton className="h-4 w-56" />
        <Skeleton className="h-3 w-80 max-w-full" />
      </div>
      <div className="mt-5 space-y-3">
        {[0, 1, 2].map((row) => (
          <div
            key={row}
            aria-hidden
            className="flex items-center gap-3 rounded-xl border border-white/10 px-4 py-3"
          >
            <Skeleton className="h-8 w-8 shrink-0 rounded-full" />
            <div className="min-w-0 flex-1 space-y-2">
              <Skeleton className="h-3.5 w-40" />
              <Skeleton className="h-3 w-24" />
            </div>
            <Skeleton className="h-2 w-1/3 rounded-full" />
            <Skeleton className="h-6 w-12" />
          </div>
        ))}
      </div>
    </Loading>
  );
}

/** The voices carried: one row, the size of the line shown when there are none. */
export function VoicesSkeleton() {
  return (
    <Loading
      label="Loading the voices you carry…"
      className="flex items-center gap-3 rounded-xl border border-white/10 px-5 py-6"
    >
      <Skeleton className="h-8 w-8 shrink-0 rounded-full" />
      <div className="min-w-0 flex-1 space-y-2">
        <Skeleton className="h-3.5 w-48" />
        <Skeleton className="h-3 w-72 max-w-full" />
      </div>
    </Loading>
  );
}
