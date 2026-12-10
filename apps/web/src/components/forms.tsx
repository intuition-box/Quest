import { useState, type ReactNode } from "react";

import { Button } from "@waveso/ui/button";
import { Spinner } from "@waveso/ui/spinner";

import { useAuth } from "@/lib/use-auth";

/** The forms' kit: labeled fields, the submit button and the error line. */

/** The old inputs' look, until the last of them is Wave UI's Input (step 7). */
export const inputCls =
  "w-full rounded-md border border-line bg-foundation px-3.5 py-2.5 text-sm text-contrast placeholder:text-muted focus:border-focus focus:outline-hidden focus:ring-3 focus:ring-focus/50";

export function Field({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium text-contrast">
        {label}
      </label>
      {children}
      {hint && <p className="text-xs leading-relaxed text-muted">{hint}</p>}
    </div>
  );
}

export const isHttpUrl = (value: string) => {
  try {
    const u = new URL(value);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
};

type TxState =
  | { kind: "idle" }
  | { kind: "busy" }
  | { kind: "done" }
  | { kind: "error"; message: string };

/**
 * Runs an on-chain action with a busy / done / error state. Asks to connect a
 * wallet first when none is connected.
 */
export function useTxAction() {
  const { authenticated, login } = useAuth();
  const [state, setState] = useState<TxState>({ kind: "idle" });

  const run = async (action: () => Promise<void>) => {
    if (!authenticated) {
      login();
      return;
    }
    setState({ kind: "busy" });
    try {
      await action();
      setState({ kind: "done" });
    } catch (err) {
      console.error(err);
      const raw = err instanceof Error ? err.message : String(err);
      // wallet rejections are long and noisy: keep the first line
      const message = /user (rejected|denied)/i.test(raw)
        ? "You cancelled the transaction in your wallet."
        : raw.split("\n")[0];
      setState({ kind: "error", message });
    }
  };

  return { state, run, authenticated, reset: () => setState({ kind: "idle" }) };
}

export function SubmitButton({
  busy,
  authenticated,
  children,
  disabled,
  busyLabel = "Confirm in your wallet…",
}: {
  busy: boolean;
  authenticated: boolean;
  children: ReactNode;
  disabled?: boolean;
  /** What the button says while busy; defaults to the wallet prompt, for actions the wallet signs. */
  busyLabel?: string;
}) {
  return (
    <Button type="submit" disabled={busy || disabled}>
      {/* the label says it is busy: the spinner only shows it */}
      {busy && <Spinner aria-hidden />}
      {busy
        ? busyLabel
        : authenticated
          ? children
          : "Connect wallet to continue"}
    </Button>
  );
}

export function TxError({ message }: { message: string }) {
  return (
    <p role="alert" className="text-sm text-danger">
      {message}
    </p>
  );
}

export const TX_NOTE =
  "Publishing takes up to two wallet transactions: one creates the atoms, one creates the claim. The graph can take a few seconds to show it.";
