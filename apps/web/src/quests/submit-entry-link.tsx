import { Link } from "react-router";

import { buttonVariants } from "@waveso/ui/button";

import { useComposerHref } from "@/components/use-composer-href";

export interface SubmitEntryLinkProps {
  questId: string;
}

/** On a live quest: opens the composer on an entry to it. */
export function SubmitEntryLink({ questId }: SubmitEntryLinkProps) {
  const href = useComposerHref("entry", questId);
  return (
    <section
      aria-labelledby="submit-entry-title"
      className="rounded-lg border border-primary/25 bg-surface p-4 shadow sm:p-6"
    >
      <h2 id="submit-entry-title" className="text-xl font-bold text-contrast">
        Submit your entry
      </h2>
      <p className="mt-1 text-sm text-muted">
        Link your work for this quest. Your entry becomes a claim on the
        Intuition graph that members vote on.
      </p>
      <Link to={href} className={buttonVariants({ className: "mt-4" })}>
        Submit an entry
      </Link>
    </section>
  );
}
