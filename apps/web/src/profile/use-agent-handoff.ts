import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { Address } from "viem";

import {
  forgetReturn,
  handoffPageUrl,
  keepReturn,
  loadReturn,
  readHandoff,
  sendLinkCode,
  type Delivery,
} from "./agent-handoff";
import type { AgentAccountHook } from "./use-agent-account";

/** Where the limits are on their way to the agent. */
export type HandoffDelivery =
  /** No agent asked for them: they go by hand. */
  | "none"
  /** The agent waits for limits that are not signed yet. */
  | "waiting"
  | "sending"
  | "sent"
  | "failed";

export interface AgentHandoff {
  /** The agent just opened this page with its setup: its card opens. */
  arrived: boolean;
  /** Why the setup it brought was refused. */
  problem: string | null;
  delivery: HandoffDelivery;
  /** Why the limits did not reach the agent. */
  failure: string | null;
  /** The same hand-over as a page to open, when the request did not go through. */
  pageUrl: string | null;
  retry: () => void;
}

/**
 * The hand-over with the member's agent (ADR 0104): takes the setup the agent
 * put in the address, then sends it the link code once limits are in force.
 * Nothing leaves this computer, and nothing is sent without a return address
 * the agent gave.
 */
export function useAgentHandoff(
  agent: AgentAccountHook,
  wallet: Address | undefined,
): AgentHandoff {
  const { read, addSetup } = agent;
  // what the agent put in the address, read once, before it is cleared
  const [handoff] = useState(() =>
    typeof window === "undefined" ? null : readHandoff(window.location.hash),
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  /** What the agent answered, for the attempt and the code it was sent. */
  const [answer, setAnswer] = useState<{
    key: string;
    delivery: Delivery;
    pageUrl: string;
  } | null>(null);
  const taken = useRef(false);
  const sent = useRef<string | null>(null);

  const loaded = !!read;
  const keptSetup = read?.setupCode ?? null;
  // the setup in the address: taken once, when the wallet's agent is read
  useEffect(() => {
    if (!wallet || !loaded || !handoff || taken.current) return;
    taken.current = true;
    // the codes do not stay in the address bar or the history
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname + window.location.search,
    );
    if (handoff.returnUrl) keepReturn(wallet, handoff.returnUrl);
    if (handoff.setupCode !== keptSetup)
      addSetup(handoff.setupCode).catch((error: unknown) =>
        setProblem(error instanceof Error ? error.message : String(error)),
      );
  }, [wallet, loaded, handoff, keptSetup, addSetup]);

  // the agent that waits: the one that just arrived, or the one this tab kept
  const returnUrl = useMemo(
    () => (!wallet ? null : handoff ? handoff.returnUrl : loadReturn(wallet)),
    [wallet, handoff],
  );
  const linkCode = read?.linkCode ?? null;
  const key =
    returnUrl && linkCode ? `${attempt.toString()}:${linkCode}` : null;
  // once it has its limits the agent stops listening: later changes go by hand
  const delivered = answer?.delivery.ok === true;
  // the limits in force go to the agent that waits for them, once per code
  useEffect(() => {
    if (!wallet || !returnUrl || !linkCode || !key || delivered) return;
    if (sent.current === key) return;
    sent.current = key;
    void sendLinkCode(returnUrl, linkCode).then((delivery) => {
      if (delivery.ok) forgetReturn(wallet);
      setAnswer({
        key,
        delivery,
        pageUrl: handoffPageUrl(returnUrl, linkCode),
      });
    });
  }, [wallet, returnUrl, linkCode, key, delivered]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  const failed =
    answer && !answer.delivery.ok && answer.key === key ? answer : null;
  return {
    arrived: !!handoff && loaded,
    problem,
    delivery: delivered
      ? "sent"
      : failed
        ? "failed"
        : key
          ? "sending"
          : returnUrl
            ? "waiting"
            : "none",
    failure: failed && !failed.delivery.ok ? failed.delivery.reason : null,
    pageUrl: failed?.pageUrl ?? null,
    retry,
  };
}
