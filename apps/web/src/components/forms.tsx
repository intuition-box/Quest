import { useState, type ReactNode } from "react";

import { useAuth } from "@/lib/use-auth";

/** Small form kit for the quest forms (brand styling, accessible labels). */

export const inputCls =
  "w-full rounded-xl border border-white/10 bg-ib-black px-3.5 py-2.5 text-sm text-white placeholder:text-white/35 focus:border-ib-brand/50 focus:outline-hidden focus:ring-2 focus:ring-ib-brand/30";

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
      <label htmlFor={id} className="block text-sm font-medium text-white">
        {label}
      </label>
      {children}
      {hint && <p className="text-xs leading-relaxed text-white/50">{hint}</p>}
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
    <button
      type="submit"
      disabled={busy || disabled}
      className="inline-flex items-center justify-center gap-2 rounded-full bg-ib-brand px-5 py-2.5 text-sm font-medium text-ib-brand-dark transition-colors hover:bg-ib-brand/85 focus-visible:ring-2 focus-visible:ring-ib-brand/60 focus-visible:outline-hidden disabled:cursor-not-allowed disabled:opacity-50"
    >
      {busy && (
        <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-ib-brand-dark border-t-transparent" />
      )}
      {busy
        ? busyLabel
        : authenticated
          ? children
          : "Connect wallet to continue"}
    </button>
  );
}

export function TxError({ message }: { message: string }) {
  return (
    <p role="alert" className="text-sm text-ib-red">
      {message}
    </p>
  );
}

export const TX_NOTE =
  "Publishing takes up to two wallet transactions: one creates the atoms, one creates the claim. The graph can take a few seconds to show it.";
