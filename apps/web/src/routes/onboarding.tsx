import { useNavigate, useSearchParams } from "react-router";

import { useAuth } from "@/lib/use-auth";
import { ChooseDelegates } from "@/onboarding/choose-delegates";
import { HowItWorks } from "@/onboarding/how-it-works";
import { useStoredChoice } from "@/onboarding/use-stored-choice";

const STEPS = [
  { id: "how", label: "How it works" },
  { id: "delegates", label: "Your delegates" },
  { id: "budget", label: "Budget and signature" },
] as const;

/**
 * The onboarding (spec/brainstorm/onboarding.md, ADR 0034): what liquid
 * voting is and how Quest runs it, then the choice of delegates. Readable
 * without a wallet: nothing is signed before the budget step, which is the
 * profile page's setup, opened with the chosen set.
 */
export default function Onboarding() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { address } = useAuth();
  const step = params.get("step") === "delegates" ? "delegates" : "how";
  const at = STEPS.findIndex((s) => s.id === step);

  const [chosen, choose] = useStoredChoice();
  const go = (id: "how" | "delegates") =>
    setParams(id === "how" ? {} : { step: id });

  return (
    <div className="w-full py-6">
      <h1 className="text-3xl font-semibold tracking-tight text-contrast">
        Get started
      </h1>
      <ol
        className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-2 text-sm"
        aria-label="Steps"
      >
        {STEPS.map((s, i) => (
          <li
            key={s.id}
            className="flex items-center gap-2"
            aria-current={i === at ? "step" : undefined}
          >
            {i > 0 && <span aria-hidden className="h-px w-6 bg-line" />}
            <span
              className={`grid h-6 w-6 place-items-center rounded-full font-mono text-xs ${i === at ? "bg-primary text-white" : i < at ? "bg-primary/15 text-primary" : "bg-secondary text-muted"}`}
            >
              {i + 1}
            </span>
            <span
              className={i === at ? "font-medium text-contrast" : "text-muted"}
            >
              {s.label}
            </span>
          </li>
        ))}
      </ol>

      <div className="mt-6">
        {step === "how" ? (
          <HowItWorks onDone={() => go("delegates")} />
        ) : (
          <ChooseDelegates
            chosen={chosen}
            onChange={choose}
            wallet={address}
            onBack={() => go("how")}
            onContinue={() =>
              navigate("/app/profile?tab=delegates#my-delegates-title")
            }
          />
        )}
      </div>
    </div>
  );
}
