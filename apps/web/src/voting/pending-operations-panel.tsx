import { useEffect } from "react";
import { createPortal } from "react-dom";

import { BLOCK_EXPLORER_URL } from "@/lib/constants";

/** How long the finished state stays visible before the modal closes itself. */
const AUTO_CLOSE_MS = 1500;

export type OpStatus =
  | "queued" // waiting for an earlier step
  | "signing" // preparing + waiting for the wallet signature
  | "confirming" // broadcast, waiting for the block
  | "done"
  | "failed"
  | "skipped"; // not run because an earlier step failed, or not needed

export interface OpLine {
  label: string;
  text: string;
  kind: "withdraw" | "flip" | "add";
}

/** One wallet action inside a step: a signature or a transaction. */
export interface OpSubstep {
  key: string;
  /** e.g. "Transaction · MultiVault createAtoms" */
  title: string;
  /** What it does, in a sentence. */
  summary?: string;
  lines?: OpLine[];
  status: OpStatus;
  /** What it is doing right now, in place of the status text. */
  detail?: string;
  /** Shown in place of the status text when skipped, e.g. "Already on Intuition". */
  note?: string;
  hash?: string;
  error?: string;
  /** The transactions it is made of, each with its own status (e.g. sharing = createAtoms, then createTriples). */
  children?: OpSubstep[];
}

export interface OpStep {
  /** Unique within the run: the vote uses `withdraw` and `deposit`. */
  key: string;
  title: string;
  lines: OpLine[];
  status: OpStatus;
  /** What the step is doing right now, in place of the status text (e.g. "Sign the delegation in your wallet…"). */
  detail?: string;
  hash?: string;
  /** For a step with several transactions: each one sent so far. */
  hashes?: string[];
  /** Its wallet actions, in order: shown with their own status in place of the step's transaction links. */
  substeps?: OpSubstep[];
  error?: string;
}

/** The panel's wording; the vote's by default. */
export interface OpLabels {
  running: string;
  done: string;
  failed: string;
  /** The dialog's accessible name. */
  dialog: string;
}

const VOTE_LABELS: OpLabels = {
  running: "Updating your votes…",
  done: "Votes updated",
  failed: "Vote update stopped",
  dialog: "Vote update progress",
};

export interface OpRun {
  steps: OpStep[];
  status: "running" | "done" | "failed";
}

const STATUS_TEXT: Record<OpStatus, string> = {
  queued: "Waiting",
  signing: "Confirm in your wallet…",
  confirming: "Confirming on-chain…",
  done: "Confirmed",
  failed: "Failed",
  skipped: "Not sent",
};

const active = (status: OpStatus) =>
  status === "signing" || status === "confirming";

const StatusIcon = ({
  status,
  small = false,
}: {
  status: OpStatus;
  small?: boolean;
}) => {
  const size = small ? "h-3.5 w-3.5" : "h-4 w-4";
  if (active(status)) {
    return (
      <span
        aria-hidden
        className={`inline-block ${size} shrink-0 animate-spin rounded-full border-2 border-white/20 border-t-white`}
      />
    );
  }
  const glyph: Record<string, [string, string]> = {
    queued: ["○", "text-white/40"],
    done: ["✓", "text-ib-brand"],
    failed: ["✕", "text-red-400"],
    skipped: ["–", "text-white/40"],
  };
  const [g, cls] = glyph[status];
  return (
    <span
      aria-hidden
      className={`inline-flex ${size} shrink-0 items-center justify-center text-sm ${cls}`}
    >
      {g}
    </span>
  );
};

const lineColor = (kind: OpLine["kind"]) =>
  kind === "add" ? "text-white/70" : "text-amber-400/90";

function TxLink({ hash }: { hash: string }) {
  return (
    <a
      href={`${BLOCK_EXPLORER_URL}/tx/${hash}`}
      target="_blank"
      rel="noreferrer"
      className="inline-block text-xs text-white/50 underline hover:text-gray-200"
    >
      tx {hash.slice(0, 10)}…{hash.slice(-6)} ↗
    </a>
  );
}

function Lines({ lines }: { lines: OpLine[] }) {
  return (
    <ul className="space-y-1">
      {lines.map((line) => (
        <li key={line.label + line.text} className="text-sm">
          <span className="text-white/80">{line.label}</span>
          <span className={`ml-2 ${lineColor(line.kind)}`}>{line.text}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * One step: its title, status and lines, then each wallet action it runs
 * (signature, transactions) with its own status. Used by the live panel and
 * by the list a form shows before anything is signed.
 */
export function OpStepBlock({
  step,
  index,
  live = true,
}: {
  step: OpStep;
  index: number;
  live?: boolean;
}) {
  const txs = [
    ...(step.hashes ?? []),
    ...(step.hash && !step.hashes?.includes(step.hash) ? [step.hash] : []),
  ];
  return (
    <div
      className={`rounded-lg border p-3 ${live && active(step.status) ? "border-white/30" : "border-white/10"}`}
    >
      <div className="flex items-start gap-2">
        {live && (
          <span className="mt-1">
            <StatusIcon status={step.status} />
          </span>
        )}
        <span className="font-medium text-white/90">
          {index + 1}. {step.title}
        </span>
        {live && (
          <span
            className={`ml-auto shrink-0 pl-2 text-right text-xs ${step.status === "failed" ? "text-red-400" : "text-white/50"}`}
          >
            {active(step.status) && step.detail
              ? step.detail
              : STATUS_TEXT[step.status]}
          </span>
        )}
      </div>

      {step.lines.length > 0 && (
        <div className="mt-2 ml-6">
          <Lines lines={step.lines} />
        </div>
      )}

      {step.substeps && step.substeps.length > 0 ? (
        <ol className="mt-3 ml-6 space-y-2">
          {step.substeps.map((sub, j) => (
            <li
              key={sub.key}
              className={`rounded-md border px-3 py-2 ${live && active(sub.status) ? "border-white/25 bg-white/[0.03]" : "border-white/5"}`}
            >
              <div className="flex items-start gap-2">
                {live && (
                  <span className="mt-0.5">
                    <StatusIcon status={sub.status} small />
                  </span>
                )}
                <span className="text-sm text-white/90">
                  {index + 1}.{j + 1} {sub.title}
                </span>
                {live && (
                  <span
                    className={`ml-auto shrink-0 pl-2 text-right text-xs ${sub.status === "failed" ? "text-red-400" : "text-white/50"}`}
                  >
                    {active(sub.status) && sub.detail
                      ? sub.detail
                      : sub.status === "skipped" && sub.note
                        ? sub.note
                        : STATUS_TEXT[sub.status]}
                  </span>
                )}
              </div>
              {sub.summary && (
                <p className="mt-1 ml-5 text-xs leading-relaxed text-white/55">
                  {sub.summary}
                </p>
              )}
              {sub.lines && sub.lines.length > 0 && (
                <div className="mt-1.5 ml-5">
                  <Lines lines={sub.lines} />
                </div>
              )}
              {sub.hash && (
                <div className="mt-1 ml-5">
                  <TxLink hash={sub.hash} />
                </div>
              )}
              {sub.children && sub.children.length > 0 && (
                <ul className="mt-2 ml-5 space-y-1.5 border-l border-white/10 pl-3">
                  {sub.children.map((child) => (
                    <li key={child.key}>
                      <div className="flex items-start gap-2">
                        {live && (
                          <span className="mt-0.5">
                            <StatusIcon status={child.status} small />
                          </span>
                        )}
                        <span className="text-xs text-white/80">
                          {child.title}
                        </span>
                        {live && (
                          <span
                            className={`ml-auto shrink-0 pl-2 text-right text-xs ${child.status === "failed" ? "text-red-400" : "text-white/45"}`}
                          >
                            {active(child.status) && child.detail
                              ? child.detail
                              : child.status === "skipped" && child.note
                                ? child.note
                                : STATUS_TEXT[child.status]}
                          </span>
                        )}
                      </div>
                      {child.summary && (
                        <p className="mt-0.5 ml-5 text-xs leading-relaxed text-white/50">
                          {child.summary}
                        </p>
                      )}
                      {child.hash && (
                        <div className="mt-0.5 ml-5">
                          <TxLink hash={child.hash} />
                        </div>
                      )}
                      {child.error && (
                        <div className="mt-0.5 ml-5 text-xs break-words text-red-400">
                          {child.error}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {sub.error && (
                <div className="mt-1 ml-5 text-xs break-words text-red-400">
                  {sub.error}
                </div>
              )}
            </li>
          ))}
        </ol>
      ) : (
        txs.length > 0 && (
          <div className="mt-2 ml-6 flex flex-wrap gap-x-3">
            {txs.map((hash) => (
              <TxLink key={hash} hash={hash} />
            ))}
          </div>
        )
      )}
      {step.error && (
        <div className="mt-2 ml-6 text-xs break-words text-red-400">
          {step.error}
        </div>
      )}
    </div>
  );
}

/**
 * Live view of a multi-transaction action (the vote update, saving
 * delegates): one block per step, with what it signs and sends. Rendered as
 * a modal in a portal on <body> so nothing on the page (sticky footer, claim
 * rows with their own stacking) can paint over it. Closes itself once every
 * step is confirmed; stays open on failure.
 */
export function PendingOperationsPanel({
  run,
  onClose,
  labels = VOTE_LABELS,
}: {
  run: OpRun;
  onClose: () => void;
  labels?: OpLabels;
}) {
  useEffect(() => {
    if (run.status !== "done") return;
    const t = setTimeout(onClose, AUTO_CLOSE_MS);
    return () => clearTimeout(t);
  }, [run.status, onClose]);

  if (typeof document === "undefined") return null;

  const headline =
    run.status === "running"
      ? labels.running
      : run.status === "done"
        ? labels.done
        : labels.failed;
  const wide = run.steps.some((s) => s.substeps?.length);

  return createPortal(
    <div
      className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/70 p-4"
      onClick={run.status !== "running" ? onClose : undefined}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-live="polite"
        aria-label={labels.dialog}
        onClick={(e) => e.stopPropagation()}
        className={`w-full ${wide ? "max-w-2xl" : "max-w-xl"} rounded-xl border border-white/10 bg-ib-card p-5 shadow-2xl`}
      >
        <div className="mb-3 flex items-center justify-between">
          <div className="font-medium text-white">{headline}</div>
          {run.status !== "running" && (
            <button
              onClick={onClose}
              className="text-sm text-white/50 hover:text-gray-200"
            >
              Close
            </button>
          )}
        </div>

        {/* a save with many relays lists more steps than fit on screen */}
        <ol className="max-h-[75vh] space-y-3 overflow-y-auto pr-1">
          {run.steps.map((step, i) => (
            <li key={step.key}>
              <OpStepBlock step={step} index={i} />
            </li>
          ))}
        </ol>
      </div>
    </div>,
    document.body,
  );
}
