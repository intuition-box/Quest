import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";

import { Checkbox } from "@0xintuition/buildproof_ui";
import { maxUint256, type Address, type Hex } from "viem";

import { shortAddress } from "@/components/account-picker";
import { DEFAULT_FLOAT, fmtTrust, parseAmount } from "@/components/amount-form";
import {
  Field,
  inputCls,
  SubmitButton,
  TxError,
  useTxAction,
} from "@/components/forms";
import { CURRENCY_SYMBOL } from "@/lib/constants";
import {
  DangerZone,
  dangerPillCls,
  ModalSection,
  pillCls,
} from "@/profile/modal-layout";

import type {
  OwnKeyOutcome,
  ResignCandidate,
  RecoveryStep,
  useManagerSecurity,
} from "./use-manager-security";

type SecurityHook = ReturnType<typeof useManagerSecurity>;

const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

/** The set with `value` added, or removed when it was in. */
const toggleIn = <T,>(set: Set<T>, value: T) => {
  const next = new Set(set);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
};

/** What a screen reader hears of a recovery step's state. */
const STEP_STATUS = {
  done: "done",
  start: "in progress",
  waiting: "to do",
} as const;

/** Whether the security read calls for a recovery of this browser's key (ADRs 0051, 0054). */
export const needsRecovery = (security: SecurityHook) => {
  const kind = security.data?.recovery.kind;
  return (
    kind === "no-key" ||
    kind === "key-not-signer" ||
    kind === "pending-key-signer"
  );
};

/** "Revoke everything" (ADR 0039), the delegation manager's danger zone (ADR 0087): says what stops before the one wallet popup. */
function RevokeEverythingButton({
  security,
  onRevoked,
}: {
  security: SecurityHook;
  onRevoked: () => void;
}) {
  const { state, run } = useTxAction();
  const [asking, setAsking] = useState(false);
  const confirm = useRef<HTMLButtonElement>(null);
  // the button clicked is gone: focus moves to the confirmation that replaced it
  useEffect(() => {
    if (asking) confirm.current?.focus();
  }, [asking]);
  return (
    <DangerZone
      explanation={
        <>
          Cuts the link from your voting account to this manager: every
          delegation you gave and the voices entrusted to you stop, and
          delegating again takes a new setup. Use it when you no longer know who
          controls this manager; a lost or stolen browser key is answered by
          “Declare lost”. Your wallet signs, then sends the transaction.
        </>
      }
    >
      {asking ? (
        <div className="flex flex-wrap items-center gap-2">
          <button
            ref={confirm}
            type="button"
            className={dangerPillCls}
            disabled={state.kind === "busy"}
            onClick={() =>
              run(async () => {
                await security.revokeEverything();
                onRevoked();
              })
            }
          >
            {state.kind === "busy"
              ? "Confirm in your wallet…"
              : "Yes, revoke everything"}
          </button>
          <button
            type="button"
            className={pillCls}
            disabled={state.kind === "busy"}
            onClick={() => setAsking(false)}
          >
            Cancel
          </button>
        </div>
      ) : (
        <button
          type="button"
          className={dangerPillCls}
          onClick={() => setAsking(true)}
        >
          Revoke everything
        </button>
      )}
      {state.kind === "error" && <TxError message={state.message} />}
    </DangerZone>
  );
}

/**
 * What a removed key signed, each with its delegate, scope, cap and date; only
 * the ticked are re-signed (ADR 0057). Recent ones are flagged: a stolen key
 * may have signed them.
 */
function ResignList({
  candidates,
  readError,
  ticked,
  onToggle,
}: {
  candidates: ResignCandidate[] | null;
  readError: string | null;
  ticked: Set<Hex>;
  onToggle: (hash: Hex) => void;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium text-white">
        Delegations to re-sign
      </legend>
      <p className="text-xs text-white/50">
        This browser’s key signs again only the ones you tick; the others stay
        void.
      </p>
      {readError ? (
        <TxError
          message={`Your published delegations couldn’t be read: ${readError}`}
        />
      ) : candidates === null ? (
        <p className="text-sm text-white/50">
          Reading your published delegations…
        </p>
      ) : candidates.length === 0 ? (
        <p className="text-sm text-white/50">
          No published delegation from this delegation manager: nothing to
          re-sign.
        </p>
      ) : (
        candidates.map((c) => (
          <div
            key={c.hash}
            className="flex items-start gap-2 text-sm text-white/80"
          >
            <Checkbox
              id={`resign-${c.hash}`}
              className="mt-0.5"
              checked={ticked.has(c.hash)}
              onCheckedChange={() => onToggle(c.hash)}
            />
            <label htmlFor={`resign-${c.hash}`}>
              {c.kind === "relay" ? "Relay" : "Delegation"} to{" "}
              <span className="font-mono" title={c.delegate}>
                {shortAddress(c.delegate)}
              </span>{" "}
              ·{" "}
              {c.quest ? (
                <>
                  quest{" "}
                  <span className="font-mono">{shortAddress(c.quest)}</span>
                </>
              ) : (
                "all quests"
              )}
              {c.cap !== null && (
                <>
                  {" "}
                  ·{" "}
                  <span className="font-mono">
                    {c.cap === maxUint256 ? "no cap" : fmtTrust(c.cap)}
                  </span>{" "}
                  per quest
                </>
              )}{" "}
              · {day(c.publishedAt)}
              {c.recent && (
                <span className="block text-xs text-amber-400">
                  Created recently: check it
                </span>
              )}
            </label>
          </div>
        ))
      )}
    </fieldset>
  );
}

const STEP_TITLE: Record<RecoveryStep, string> = {
  float: "Send the new key its gas",
  replace: "Add the new key, remove the ones you picked",
  resign: "Re-sign the delegations you ticked",
};

/**
 * The recovery, shown as "Add this browser" (ADRs 0051, 0055, 0057, 0088): the
 * keys to remove behind a disclosure, the new key's gas, and what the lost key
 * signed, each with its delegate and date; only the ticked ones are re-signed.
 * Recent ones start unticked: a stolen key may have signed them.
 */
function Recovery({
  security,
  onRecovered,
}: {
  security: SecurityHook;
  onRecovered: () => void;
}) {
  const recovery = security.data?.recovery;
  const pending = recovery?.kind === "pending-key-signer";
  const { state, run, authenticated } = useTxAction();
  const [candidates, setCandidates] = useState<ResignCandidate[] | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [ticked, setTicked] = useState<Set<Hex>>(new Set());
  const [remove, setRemove] = useState<Set<Address>>(new Set());
  // the other keys are valid more often than not: kept out of sight until asked for (ADR 0088)
  const [removing, setRemoving] = useState(false);
  const [float, setFloat] = useState(DEFAULT_FLOAT);
  const [progress, setProgress] = useState<
    Partial<Record<RecoveryStep, "start" | "done">>
  >({});
  const { resignCandidates } = security;

  useEffect(() => {
    let live = true;
    resignCandidates()
      .then((list) => {
        if (!live) return;
        setCandidates(list);
        setTicked(new Set(list.filter((c) => !c.recent).map((c) => c.hash)));
      })
      .catch(
        (error: unknown) =>
          live &&
          setReadError(error instanceof Error ? error.message : String(error)),
      );
    return () => {
      live = false;
    };
  }, [resignCandidates]);

  const floatParsed = pending ? { wei: 0n, problem: "" } : parseAmount(float);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (floatParsed.problem || candidates === null) return;
    setProgress({});
    void run(async () => {
      // a key ticked then folded away is not removed: only what is shown is sent
      await security.recover(
        {
          remove: removing ? [...remove] : [],
          float: floatParsed.wei,
          // a delegation no longer listed is not re-signed, ticked or not
          resign: (toResign ?? [])
            .filter((c) => ticked.has(c.hash))
            .map((c) => c.hash),
        },
        candidates,
        (step, phase) => setProgress((prev) => ({ ...prev, [step]: phase })),
      );
      onRecovered();
    });
  };

  const otherKeys = security.data?.keys.filter((k) => !k.thisDevice) ?? [];
  // Adding a key voids nothing: a delegation needs a new signature only when
  // the manager already refuses its own, or when its key is removed here (ADR 0094).
  const removed = new Set(
    (removing ? [...remove] : []).map((key) => key.toLowerCase()),
  );
  const toResign =
    candidates?.filter(
      (c) => c.void || (c.signer && removed.has(c.signer.toLowerCase())),
    ) ?? null;
  const steps: RecoveryStep[] = pending
    ? ["resign"]
    : ["float", "replace", "resign"];

  return (
    <form
      onSubmit={onSubmit}
      className="space-y-4 rounded-xl border border-amber-400/30 p-4"
    >
      <p role="alert" className="text-sm text-amber-400">
        {recovery?.kind === "pending-key-signer"
          ? "Adding this browser stopped after its new key was added: finish it."
          : recovery?.kind === "key-not-signer"
            ? "The key saved here no longer signs."
            : "This browser can’t sign for you yet."}
      </p>

      {!pending && otherKeys.length > 0 && (
        <div className="space-y-2">
          <button
            type="button"
            aria-expanded={removing}
            aria-controls="recovery-remove"
            onClick={() => setRemoving((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-full text-sm text-white/80 transition-colors hover:text-white focus-visible:ring-2 focus-visible:ring-white/40 focus-visible:outline-hidden"
          >
            <svg
              aria-hidden
              viewBox="0 0 12 12"
              className={`h-3 w-3 transition-transform ${removing ? "rotate-180" : ""}`}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M2.5 4.5 6 8l3.5-3.5" />
            </svg>
            Also remove a key
          </button>
          {removing && (
            <div
              id="recovery-remove"
              role="group"
              aria-label="Keys to remove"
              className="space-y-2"
            >
              <p className="text-xs text-white/50">
                Remove a key you lost or no longer trust: what it signed stops
                counting.
              </p>
              {otherKeys.map((k) => (
                <div
                  key={k.address}
                  className="flex items-start gap-2 text-sm text-white/80"
                >
                  <Checkbox
                    id={`remove-${k.address}`}
                    className="mt-0.5"
                    checked={remove.has(k.address)}
                    onCheckedChange={() =>
                      setRemove((s) => toggleIn(s, k.address))
                    }
                  />
                  <label htmlFor={`remove-${k.address}`}>
                    <span className="font-mono" title={k.address}>
                      {shortAddress(k.address)}
                    </span>
                    {k.addedAt !== null && (
                      <span className="text-xs text-white/50">
                        {" "}
                        · added at block{" "}
                        <span className="font-mono">
                          {k.addedAt.toString()}
                        </span>
                      </span>
                    )}
                  </label>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {!pending && (
        <div className="w-44">
          <Field
            id="recovery-float"
            label={`Gas for its key (${CURRENCY_SYMBOL})`}
          >
            <input
              id="recovery-float"
              inputMode="decimal"
              className={`${inputCls} font-mono`}
              value={float}
              onChange={(e) => setFloat(e.target.value)}
              aria-invalid={!!floatParsed.problem}
              aria-describedby={
                floatParsed.problem ? "recovery-float-hint" : undefined
              }
            />
          </Field>
          {floatParsed.problem && (
            <p id="recovery-float-hint" className="mt-1 text-xs text-white/50">
              {floatParsed.problem}
            </p>
          )}
        </div>
      )}

      {/* nothing to tick, or not read yet: no block at all (ADR 0088) */}
      {(readError !== null || (toResign !== null && toResign.length > 0)) && (
        <ResignList
          candidates={toResign}
          readError={readError}
          ticked={ticked}
          onToggle={(hash) => setTicked((s) => toggleIn(s, hash))}
        />
      )}

      {state.kind !== "idle" && (
        <ol className="space-y-1 text-sm" aria-live="polite">
          {steps.map((s) => (
            <li
              key={s}
              className={
                progress[s] === "done"
                  ? "text-ib-brand"
                  : progress[s] === "start"
                    ? "text-white"
                    : "text-white/50"
              }
            >
              <span aria-hidden>
                {progress[s] === "done"
                  ? "✓ "
                  : progress[s] === "start"
                    ? "● "
                    : "○ "}
              </span>
              <span className="sr-only">
                {STEP_STATUS[progress[s] ?? "waiting"]}:{" "}
              </span>
              {STEP_TITLE[s]}
            </li>
          ))}
        </ol>
      )}

      {!pending && (
        <p className="text-sm text-white/70">Your wallet confirms twice.</p>
      )}
      <SubmitButton
        busy={state.kind === "busy"}
        authenticated={authenticated}
        disabled={!!floatParsed.problem || candidates === null}
      >
        {pending ? "Finish adding this browser" : "Add this browser"}
      </SubmitButton>
      {state.kind === "error" && <TxError message={state.message} />}
    </form>
  );
}

/** "Revoke everything" on the delegation manager card (ADRs 0039, 0080); the confirmation outlives the link. */
export function RevokeEverything({ security }: { security: SecurityHook }) {
  const [revoked, setRevoked] = useState(false);
  if (revoked && !security.data?.revocable) {
    return (
      <p role="status" className="text-sm text-white/80">
        Revoked: your delegations and the voices entrusted to you no longer
        count.
      </p>
    );
  }
  if (!security.data?.revocable) return null;
  return (
    <RevokeEverythingButton
      security={security}
      onRevoked={() => setRevoked(true)}
    />
  );
}

/**
 * "Declare lost" on another device's key (ADR 0081): asked once, then the
 * wallet signs the removal and this browser's key sends it; what the key
 * signed is listed to re-sign, the older ones ticked.
 */
function DeclareLost({
  security,
  address,
}: {
  security: SecurityHook;
  address: Address;
}) {
  const { state, run } = useTxAction();
  const [phase, setPhase] = useState<"idle" | "asking" | "removed">("idle");
  const [candidates, setCandidates] = useState<ResignCandidate[] | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [ticked, setTicked] = useState<Set<Hex>>(new Set());
  const [done, setDone] = useState(false);
  const confirm = useRef<HTMLButtonElement>(null);
  const ask = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  // the button clicked is gone: focus follows to the confirmation, and back to "Declare lost" on Cancel
  useEffect(() => {
    if (phase === "asking") {
      asked.current = true;
      confirm.current?.focus();
    } else if (phase === "idle" && asked.current) ask.current?.focus();
  }, [phase]);

  const declare = () =>
    run(async () => {
      await security.declareLost([address]);
      setPhase("removed");
      try {
        const list = await security.resignCandidates();
        setCandidates(list);
        setTicked(new Set(list.filter((c) => !c.recent).map((c) => c.hash)));
      } catch (error) {
        setReadError(error instanceof Error ? error.message : String(error));
      }
    });

  if (phase === "removed") {
    return (
      <div className="mt-2 space-y-3 rounded-xl border border-white/10 p-3">
        <p role="status" className="text-sm text-white/80">
          Key <span className="font-mono">{shortAddress(address)}</span>{" "}
          removed: what it signed no longer counts.
        </p>
        {done ? (
          <p role="status" className="text-sm text-ib-brand">
            Re-signed and shared.
          </p>
        ) : (
          <>
            <ResignList
              candidates={candidates}
              readError={readError}
              ticked={ticked}
              onToggle={(hash) => setTicked((s) => toggleIn(s, hash))}
            />
            {candidates !== null && candidates.length > 0 && (
              <button
                type="button"
                className={pillCls}
                disabled={state.kind === "busy"}
                onClick={() =>
                  run(async () => {
                    await security.resign(candidates, [...ticked]);
                    setDone(true);
                  })
                }
              >
                {state.kind === "busy"
                  ? "Re-signing…"
                  : `Re-sign ${ticked.size} ticked`}
              </button>
            )}
          </>
        )}
        {state.kind === "error" && <TxError message={state.message} />}
      </div>
    );
  }
  return phase === "asking" ? (
    <div className="mt-2 space-y-2">
      <p className="text-sm text-white/60">
        Remove this key from your delegation manager? What it signed stops
        counting; you then pick what to re-sign. Your wallet signs the removal;
        this browser’s key pays the gas.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button
          ref={confirm}
          type="button"
          className={dangerPillCls}
          disabled={state.kind === "busy"}
          onClick={declare}
        >
          {state.kind === "busy"
            ? "Confirm in your wallet…"
            : "Yes, declare it lost"}
        </button>
        <button
          type="button"
          className={pillCls}
          disabled={state.kind === "busy"}
          onClick={() => setPhase("idle")}
        >
          Cancel
        </button>
      </div>
      {state.kind === "error" && <TxError message={state.message} />}
    </div>
  ) : (
    <button
      ref={ask}
      type="button"
      className={pillCls}
      aria-label={`Declare lost: key ${address}`}
      onClick={() => setPhase("asking")}
    >
      Declare lost
    </button>
  );
}

/**
 * "Remove this browser's key" (ADR 0083): asked once, then the wallet signs
 * the removal, the key pays for it and sends its gas back to the wallet. It
 * stays mounted once started: the refreshed data no longer lists the key, and
 * the outcome, an error included, must still show.
 */
function RemoveOwnKey({
  security,
  onOpen,
}: {
  security: SecurityHook;
  onOpen: (open: boolean) => void;
}) {
  const { state, run } = useTxAction();
  const [phase, setPhase] = useState<"idle" | "asking" | "removed">("idle");
  const [outcome, setOutcome] = useState<OwnKeyOutcome | null>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const ask = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  // the button clicked is gone: focus follows to the confirmation, and back to the trigger on Cancel
  useEffect(() => {
    if (phase === "asking") {
      asked.current = true;
      confirm.current?.focus();
    } else if (phase === "idle" && asked.current) ask.current?.focus();
  }, [phase]);

  const open = (next: "idle" | "asking") => {
    setPhase(next);
    onOpen(next === "asking");
  };

  if (phase === "removed" && outcome?.kind === "gas-kept") {
    return (
      <TxError
        message={`${outcome.message}. Adding this browser again sends that gas back first.`}
      />
    );
  }
  if (phase === "removed") {
    const returned =
      outcome?.kind === "removed" ? (outcome.returned?.amount ?? 0n) : 0n;
    return (
      <p role="status" className="text-sm text-white/80">
        This browser’s key is removed
        {returned > 0n ? (
          <>
            : <span className="font-mono">{fmtTrust(returned)}</span> back to
            your wallet.
          </>
        ) : (
          "."
        )}{" "}
        What it signed no longer counts.
      </p>
    );
  }
  if (phase === "idle") {
    return (
      <button
        ref={ask}
        type="button"
        className={dangerPillCls}
        onClick={() => open("asking")}
      >
        Remove this browser’s key
      </button>
    );
  }
  return (
    <div className="space-y-2">
      <p className="text-sm text-white/60">
        Remove this browser’s key from your delegation manager? What it signed
        stops counting; another device’s key can re-sign it. Your wallet signs
        the removal, the key pays its gas and sends the rest back to your
        wallet. This browser then needs to be added again to vote and delegate.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button
          ref={confirm}
          type="button"
          className={dangerPillCls}
          disabled={state.kind === "busy"}
          onClick={() =>
            run(async () => {
              setOutcome(await security.removeOwnKey());
              setPhase("removed");
            })
          }
        >
          {state.kind === "busy" ? "Confirm in your wallet…" : "Yes, remove it"}
        </button>
        <button
          type="button"
          className={pillCls}
          disabled={state.kind === "busy"}
          onClick={() => open("idle")}
        >
          Cancel
        </button>
      </div>
      {state.kind === "error" && <TxError message={state.message} />}
    </div>
  );
}

/**
 * The browser account's modal below its note (ADRs 0080, 0081, 0087): the
 * recovery first when this browser holds no working key, then what the card
 * gives (its details and top-up), every key of the delegation manager with
 * this browser's marked and "Declare lost" on another device's while this
 * browser holds a working key, and "Remove this browser's key" in the danger
 * zone.
 */
export function BrowserKeys({
  security,
  children,
}: {
  security: SecurityHook;
  children?: ReactNode;
}) {
  const { data, error } = security;
  const [recovered, setRecovered] = useState(false);
  // while the removal is asked or ran: the key leaves the list when the data refreshes, its outcome stays
  const [ownStarted, setOwnStarted] = useState(false);
  if (error) {
    return (
      <>
        <p role="alert" className="text-sm text-ib-red">
          Your delegation manager couldn’t be read:{" "}
          {error.message.replace(/\.+$/, "")}. Refresh the page to retry.
        </p>
        {children}
      </>
    );
  }
  if (!data || data.recovery.kind === "not-set-up") return <>{children}</>;
  const healthy = data.recovery.kind === "healthy";
  return (
    <>
      {recovered ? (
        <p role="status" className="text-sm text-ib-brand">
          Added: this browser’s key signs for your delegation manager. Vote and
          delegate from here.
        </p>
      ) : (
        needsRecovery(security) && (
          <ModalSection title="Add this browser">
            <Recovery
              security={security}
              onRecovered={() => setRecovered(true)}
            />
          </ModalSection>
        )
      )}
      {children}
      {data.keys.length > 0 && (
        <ModalSection title="Browser keys">
          <ul className="divide-y divide-white/5" aria-label="Browser keys">
            {data.keys.map((k) => (
              <li key={k.address} className="py-2">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <span className="text-sm text-white/60">
                    {k.thisDevice ? "This browser" : "Another device"}
                  </span>
                  <span
                    className="font-mono text-sm text-white/90"
                    title={k.address}
                  >
                    {shortAddress(k.address)}
                    {k.addedAt !== null && (
                      <span className="text-white/50">
                        {" "}
                        · block {k.addedAt.toString()}
                      </span>
                    )}
                  </span>
                </div>
                {/* a key's gas only comes back from its own browser: the amount says if it is worth it */}
                <p className="mt-1 text-right text-xs text-white/50">
                  {k.gas === null ? (
                    "Gas not read"
                  ) : (
                    <>
                      <span className="font-mono text-white/80">
                        {fmtTrust(k.gas)}
                      </span>{" "}
                      of gas
                      {!k.thisDevice &&
                        k.gas > 0n &&
                        ". Only that browser can send it back, by removing its key."}
                    </>
                  )}
                </p>
                {!k.thisDevice && healthy && (
                  <DeclareLost security={security} address={k.address} />
                )}
              </li>
            ))}
          </ul>
        </ModalSection>
      )}
      {!recovered &&
        (ownStarted || (healthy && data.keys.some((k) => k.thisDevice))) && (
          <DangerZone explanation="Takes this browser’s key off your delegation manager and sends its gas back to your wallet.">
            <RemoveOwnKey security={security} onOpen={setOwnStarted} />
          </DangerZone>
        )}
    </>
  );
}
