import { Link } from "react-router";

import { useMyDelegations } from "@/delegation/use-my-delegations";
import { useAuth } from "@/lib/use-auth";

import { useStoredChoice } from "./use-stored-choice";

/**
 * The way into the onboarding (ADR 0034: quest pages stay readable, behind a
 * banner). Shown to a visitor with no wallet and to a wallet with no delegate;
 * gone once the wallet has delegates. It resumes a choice already started.
 */
export function OnboardingBanner() {
  const { authenticated } = useAuth();
  const { data } = useMyDelegations();
  const [chosen] = useStoredChoice();
  const started = chosen.length;

  // a connected wallet is shown nothing until its delegations are read
  if (authenticated && (data?.kind !== "found" || data.delegations.length > 0))
    return null;

  return (
    <aside
      aria-labelledby="onboarding-banner-title"
      className="mx-auto mt-10 flex max-w-4xl flex-col gap-4 rounded-lg border border-primary/30 bg-primary/6 p-5 @xl:flex-row @xl:items-center"
    >
      <div className="min-w-0 flex-1">
        <h2
          id="onboarding-banner-title"
          className="font-semibold text-contrast"
        >
          {started > 0
            ? `You chose ${started} ${started === 1 ? "delegate" : "delegates"}. One step left`
            : "Choose your delegates"}
        </h2>
        <p className="mt-1 text-sm leading-relaxed text-muted">
          {started > 0
            ? "Set your budget and sign: they back your vote on every quest, and stand in for it when you don’t vote."
            : "In Quest everyone names 5 to 10 delegates. They back your vote on every quest, and stand in for it when you don’t vote. Two minutes to see how it works."}
        </p>
      </div>
      <Link
        to={started > 0 ? "/app/onboarding?step=delegates" : "/app/onboarding"}
        className="shrink-0 self-start rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-white motion-color hover:bg-primary/85 focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:outline-hidden sm:self-center"
      >
        {started > 0 ? "Continue" : "Get started"}
      </Link>
    </aside>
  );
}
