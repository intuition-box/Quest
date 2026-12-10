import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";

import {
  browserStore,
  readChoice,
  writeChoice,
} from "@intuition-box/core/delegation/onboarding-choice";
import type { Address } from "viem";

import { useAuth } from "@/lib/use-auth";
import { ChooseDelegates } from "@/onboarding/choose-delegates";
import { HowItWorks } from "@/onboarding/how-it-works";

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

  // read after mount: the server renders no choice
  const [chosen, setChosen] = useState<Address[]>([]);
  useEffect(() => setChosen(readChoice(browserStore())), []);
  const choose = (next: Address[]) => {
    setChosen(next);
    writeChoice(browserStore(), next);
  };
  const go = (id: "how" | "delegates") =>
    setParams(id === "how" ? {} : { step: id });

  return (
    <div className="w-full py-6">
      <h1 className="text-3xl font-semibold tracking-tight text-white">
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
            {i > 0 && <span aria-hidden className="h-px w-6 bg-white/15" />}
            <span
              className={`grid h-6 w-6 place-items-center rounded-full font-mono text-xs ${i === at ? "bg-ib-brand text-ib-brand-dark" : i < at ? "bg-ib-brand/15 text-ib-brand" : "bg-white/10 text-white/50"}`}
            >
              {i + 1}
            </span>
            <span
              className={i === at ? "font-medium text-white" : "text-white/50"}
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
