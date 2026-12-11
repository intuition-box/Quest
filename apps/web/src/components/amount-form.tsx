import { useState, type FormEvent } from "react";

import { Input } from "@waveso/ui/input";

import { parseAmount } from "./amount";
import { Field, SubmitButton, TxError } from "./forms";
import { useTxAction } from "./use-tx-action";

/** Amount input + submit, shared by the budget top-up, the key top-ups and the withdrawal. */
export function AmountForm({
  id,
  label,
  defaultAmount,
  cta,
  success,
  action,
}: {
  id: string;
  label: string;
  defaultAmount: string;
  cta: string;
  /** Shown once the transaction landed. */
  success?: string;
  action: (wei: bigint) => Promise<void>;
}) {
  const { state, run, authenticated } = useTxAction();
  const [amount, setAmount] = useState(defaultAmount);
  const parsed = parseAmount(amount);
  const hintId = `${id}-hint`;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (parsed.problem) return;
    void run(() => action(parsed.wei));
  };

  return (
    <form onSubmit={onSubmit} className="mt-3 flex flex-wrap items-end gap-3">
      <div className="w-40">
        <Field id={id} label={label}>
          <Input
            id={id}
            inputMode="decimal"
            className="font-mono"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            aria-invalid={!!parsed.problem}
            aria-describedby={parsed.problem ? hintId : undefined}
          />
        </Field>
      </div>
      <SubmitButton
        busy={state.kind === "busy"}
        authenticated={authenticated}
        disabled={!!parsed.problem}
      >
        {cta}
      </SubmitButton>
      {parsed.problem && (
        <p id={hintId} className="basis-full text-xs text-muted">
          {parsed.problem}
        </p>
      )}
      {state.kind === "done" && success && (
        <p role="status" className="basis-full text-sm text-primary">
          {success}
        </p>
      )}
      {state.kind === "error" && (
        <div className="basis-full">
          <TxError message={state.message} />
        </div>
      )}
    </form>
  );
}
