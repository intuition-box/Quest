import { useState, type FormEvent } from "react";

import { formatEther, parseEther } from "viem";

import { CURRENCY_SYMBOL } from "@/lib/constants";

import { Field, inputCls, SubmitButton, TxError, useTxAction } from "./forms";

/** An amount of TRUST as the delegation screens show it: up to 4 decimals, with the symbol. */
export const fmtTrust = (wei: bigint) =>
  `${Number(formatEther(wei))
    .toFixed(4)
    .replace(/\.?0+$/, "")} ${CURRENCY_SYMBOL}`;

/** The key's gas, at setup, at a top-up and at a recovery: 1 TRUST lasts a long time on this chain (ADRs 0070, 0072); the user may change it. */
export const DEFAULT_FLOAT = "1";

/** Parses a typed amount of TRUST: the wei, or the line saying what is wrong. */
export function parseAmount(value: string): { wei: bigint; problem: string } {
  if (!value.trim()) return { wei: 0n, problem: "Enter an amount." };
  try {
    const wei = parseEther(value.trim());
    return wei > 0n
      ? { wei, problem: "" }
      : { wei, problem: "Enter an amount above 0." };
  } catch {
    return {
      wei: 0n,
      problem: `Enter a number of ${CURRENCY_SYMBOL}, such as 1 or 0.5.`,
    };
  }
}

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
          <input
            id={id}
            inputMode="decimal"
            className={`${inputCls} font-mono`}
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
        <p id={hintId} className="basis-full text-xs text-white/50">
          {parsed.problem}
        </p>
      )}
      {state.kind === "done" && success && (
        <p role="status" className="basis-full text-sm text-ib-brand">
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
