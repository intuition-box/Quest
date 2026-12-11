import { useState } from "react";

import { useAuth } from "@/lib/use-auth";

export type TxState =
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
