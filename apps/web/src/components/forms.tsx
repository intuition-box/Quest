import type { ReactNode } from "react";

import { Button } from "@waveso/ui/button";
import { Spinner } from "@waveso/ui/spinner";

/** The forms' kit: labeled fields, the submit button and the error line. */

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
