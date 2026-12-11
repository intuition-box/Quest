import { useState, type FormEvent } from "react";

import { INTUITION } from "@intuition-box/core/intuition/network";
import { Input } from "@waveso/ui/input";

import { DEFAULT_FLOAT, parseAmount } from "@/components/amount";
import { Field, SubmitButton, TxError } from "@/components/forms";
import { StepMark, type StepState } from "@/components/step-mark";
import { useTxAction } from "@/components/use-tx-action";
import { BLOCK_EXPLORER_URL, CURRENCY_SYMBOL } from "@/lib/constants";

import type {
  SetupActor,
  SetupProgressEvent,
  SetupSequenceStepId,
  useAccountSetup,
} from "./use-account-setup";
import { needsRecovery } from "./use-manager-security";
import type { useManagerSecurity } from "./use-manager-security";

type AccountSetupHook = ReturnType<typeof useAccountSetup>;

/** What a screen reader hears of a step's state. */
const STEP_STATUS: Record<"done" | "current" | "waiting", string> = {
  done: "done",
  current: "in progress",
  waiting: "to do",
};

const STEP_STATE = {
  done: "done",
  current: "running",
  waiting: "todo",
} as const satisfies Record<keyof typeof STEP_STATUS, StepState>;

/** The step's mark, centered on its first line, and its state in words for a screen reader. */
function StepIcon({ status }: { status: keyof typeof STEP_STATUS }) {
  return (
    <>
      <span className="mt-1 flex">
        <StepMark state={STEP_STATE[status]} />
      </span>
      <span className="sr-only">{STEP_STATUS[status]}:</span>
    </>
  );
}

/** What each step does, as the user reads it. */
const STEP_TITLE: Record<SetupSequenceStepId, string> = {
  "create-key": "Create this browser’s key",
  "send-float-and-budget": "Send your budget and the key’s gas",
  "send-float": "Send the key’s gas",
  "deploy-voting-account": "Create your voting account",
  "forward-budget": "Move the budget to your voting account",
  "fund-budget": "Fund your delegation budget",
  "approve-deposit": "Approve your voting account for deposits only",
  "deploy-manager": "Create your delegation account",
  "sign-add-signer": "Let this browser’s key sign for your delegation account",
  "submit-add-signer": "Send that change",
  "sign-manager-link": "Link your voting account to your delegation account",
  "publish-manager-link": "Share the link on Intuition",
};

/** Who acts, said on every step (ADR 0070). */
const ACTOR: Record<SetupActor, string> = {
  "wallet-tx": "Wallet popup · transaction",
  "wallet-signature": "Wallet popup · signature",
  key: "This browser’s key · no popup",
  publisher: "Quest publisher · no popup",
};

type StepRun = { phase: "waiting" } | SetupProgressEvent;

/**
 * The setup in one guided sequence (ADRs 0042, 0065, 0070): the budget and
 * the key's gas typed once, then every step in order, each saying who acts.
 * A step that failed shows why; running again resumes from the chain.
 */
function SetupSequence({
  hook,
  steps,
  popups,
  needsBudget,
}: {
  hook: AccountSetupHook;
  steps: Array<{ id: SetupSequenceStepId; by: SetupActor }>;
  popups: number;
  needsBudget: boolean;
}) {
  const { state, run, authenticated } = useTxAction();
  const [budget, setBudget] = useState("");
  const [float, setFloat] = useState(DEFAULT_FLOAT);
  const [progress, setProgress] = useState<
    Partial<Record<SetupSequenceStepId, StepRun>>
  >({});
  const budgetParsed = needsBudget
    ? parseAmount(budget)
    : { wei: 0n, problem: "" };
  const floatParsed = parseAmount(float);
  const problem = budgetParsed.problem || floatParsed.problem;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (problem) return;
    setProgress({});
    void run(() =>
      hook.run(
        { amounts: { budget: budgetParsed.wei, float: floatParsed.wei } },
        (id, event) => setProgress((prev) => ({ ...prev, [id]: event })),
      ),
    );
  };

  return (
    <form onSubmit={onSubmit} className="mt-4 space-y-4">
      <div className="flex flex-wrap gap-4">
        {needsBudget && (
          <div className="w-44">
            <Field
              id="setup-budget"
              label={`Budget (${CURRENCY_SYMBOL})`}
              hint="What your delegates may vote with for you."
            >
              <Input
                id="setup-budget"
                inputMode="decimal"
                className="font-mono"
                value={budget}
                onChange={(e) => setBudget(e.target.value)}
                aria-invalid={!!budgetParsed.problem && budget !== ""}
              />
            </Field>
          </div>
        )}
        <div className="w-44">
          <Field
            id="setup-float"
            label={`Key gas (${CURRENCY_SYMBOL})`}
            hint="Pays this browser’s key for the transactions it sends."
          >
            <Input
              id="setup-float"
              inputMode="decimal"
              className="font-mono"
              value={float}
              onChange={(e) => setFloat(e.target.value)}
              aria-invalid={!!floatParsed.problem}
            />
          </Field>
        </div>
      </div>

      <ol className="space-y-2" aria-live="polite">
        {steps.map((s, i) => {
          const p = progress[s.id] ?? { phase: "waiting" };
          const icon =
            p.phase === "done"
              ? "done"
              : p.phase === "start" || p.phase === "confirming"
                ? "current"
                : "waiting";
          return (
            <li
              key={s.id}
              className={`flex items-start gap-2 rounded-lg border p-3 ${icon === "current" ? "border-line" : "border-edge"}`}
            >
              <StepIcon status={icon} />
              {/* the mark stays beside the title on a phone; who acts, the
                  transaction and an error wrap under the title */}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <span className="text-contrast">
                    {i + 1}. {STEP_TITLE[s.id]}
                  </span>
                  <span className="ml-auto text-xs text-muted">
                    {ACTOR[s.by]}
                  </span>
                </div>
                {p.phase === "confirming" && (
                  <a
                    href={`${BLOCK_EXPLORER_URL}/tx/${p.hash}`}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1 inline-block font-mono text-xs text-muted underline hover:text-contrast"
                  >
                    tx {p.hash.slice(0, 10)}… ↗
                  </a>
                )}
                {p.phase === "failed" && (
                  <p
                    role="alert"
                    className="mt-1 text-xs break-words text-danger"
                  >
                    {p.message}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      <p className="text-sm text-muted">
        Asks your wallet for{" "}
        <span className="font-mono tabular-nums">{popups}</span>{" "}
        {popups === 1 ? "popup" : "popups"}; this browser’s key does the rest.
        If it stops, run it again: it resumes where it stopped.
      </p>
      {problem && (budget !== "" || !needsBudget) && (
        <p className="text-xs text-muted">{problem}</p>
      )}
      <SubmitButton
        busy={state.kind === "busy"}
        authenticated={authenticated}
        disabled={!!problem}
      >
        Set up
      </SubmitButton>
      {state.kind === "error" && <TxError message={state.message} />}
    </form>
  );
}

/**
 * The setup at the top of the profile (spec/plan/delegation-account.md
 * "Setup", ADRs 0042, 0070, 0080): the guided sequence until the voting
 * account and the delegation account are ready, resumed from chain state. Once
 * they are, the dashboard's cards hold every setting; a browser that lost its
 * key recovers in the browser account card, not here.
 */
export function AccountSetup({
  hook,
  security,
}: {
  hook: AccountSetupHook;
  security: ReturnType<typeof useManagerSecurity>;
}) {
  const { status } = hook;
  if (status.kind === "no-wallet") return null;
  if (status.kind === "loading") {
    return <p className="text-sm text-muted">Loading your voting account…</p>;
  }
  if (status.kind === "no-client" || status.kind === "failed") {
    return (
      <p role="alert" className="text-sm text-danger">
        Your voting account couldn’t be read:{" "}
        {status.kind === "no-client"
          ? `no connection to ${INTUITION.chain.name} (chain ${INTUITION.chain.id}).`
          : `${status.message.replace(/\.+$/, "")}. Refresh the page to retry.`}
      </p>
    );
  }

  const { state, steps, popups, blocked } = status.setup;
  if (blocked) {
    return (
      <p role="alert" className="text-sm text-warning">
        {blocked === "manager-taken-over"
          ? "Your wallet is no longer a signer of your delegation account: someone holding a browser key removed it. Revoke everything, then set up again."
          : "Two live manager links name your wallet. Revoke everything, then set up again."}
      </p>
    );
  }
  if (status.setup.ready || needsRecovery(security)) return null;

  return (
    <section
      aria-labelledby="setup-title"
      className="w-full rounded-lg border border-edge bg-surface p-4 text-contrast sm:p-6"
    >
      <h2 id="setup-title" className="text-xl font-semibold text-contrast">
        Setup
      </h2>
      <p className="mt-1 max-w-prose text-base leading-relaxed text-muted">
        Set up once: a voting account that holds your budget, a delegation
        account, and a key in this browser that votes and delegates without a
        wallet popup. The cards below fill as each step lands. Every vote lands
        on your wallet.
      </p>
      <SetupSequence
        hook={hook}
        steps={steps}
        popups={popups}
        needsBudget={state.budget === 0n}
      />
    </section>
  );
}
