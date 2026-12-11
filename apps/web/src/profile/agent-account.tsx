import { useEffect, useRef, useState, type FormEvent } from "react";

import type {
  AgentLimits,
  AgentScope,
} from "@intuition-box/core/delegation/agent-permissions";
import { INTUITION } from "@intuition-box/core/intuition/network";
import {
  DangerZone,
  Detail,
  DetailList,
  ModalSection,
} from "@intuition-box/ui/modal-layout";
import { Button } from "@waveso/ui/button";
import { Checkbox } from "@waveso/ui/checkbox";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@waveso/ui/collapsible";
import { Input } from "@waveso/ui/input";
import { Textarea } from "@waveso/ui/textarea";
import { formatEther, type Address } from "viem";

import { shortAddress } from "@/components/account";
import { fmtTrust, parseAmount } from "@/components/amount";
import { Field, SubmitButton, TxError } from "@/components/forms";
import { useTxAction } from "@/components/use-tx-action";
import { BLOCK_EXPLORER_URL, CURRENCY_SYMBOL } from "@/lib/constants";

import { linkPrompt, SCOPE_LABEL, setupPrompt } from "./agent-prompt";
import {
  isInForce,
  type AgentAccountHook,
  type AgentRead,
  type CeilingRead,
} from "./use-agent-account";
import type { AgentHandoff } from "./use-agent-handoff";

const DAY = 86_400n;
/** The limits' duration offered first: the skill's own advice for a permission in daily use. */
const DEFAULT_DAYS = 30n;

const fmtDay = (second: bigint): string =>
  new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(Number(second) * 1000));

/** A cap and what was spent against it, mid-sentence: "0.3 of 5 TRUST spent", or "no cap". */
const fmtCap = (cap: bigint | null, spent: bigint): string =>
  cap === null
    ? spent > 0n
      ? `no cap (${fmtTrust(spent)} spent)`
      : "no cap"
    : `${formatEther(spent)} of ${fmtTrust(cap)} spent`;

/** An expiry, mid-sentence: "until Dec 11, 2027". */
const fmtExpiry = (expiresAt: bigint | null, now: bigint): string =>
  expiresAt === null
    ? "no expiry"
    : expiresAt <= now
      ? `expired ${fmtDay(expiresAt)}`
      : `until ${fmtDay(expiresAt)}`;

/** The same text opening a line: its first letter in capital. */
const sentence = (text: string): string =>
  text.charAt(0).toUpperCase() + text.slice(1);

/** A text to copy whole: shown read-only, with its "Copy" button. */
function CopyBlock({
  id,
  label,
  text,
  rows,
}: {
  id: string;
  label: string;
  text: string;
  rows: number;
}) {
  const [copied, setCopied] = useState(false);
  const reset = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(reset.current), []);
  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    window.clearTimeout(reset.current);
    reset.current = window.setTimeout(() => setCopied(false), 2000);
  };
  return (
    <div className="space-y-2">
      <Field id={id} label={label}>
        <Textarea
          id={id}
          readOnly
          rows={rows}
          value={text}
          className="field-sizing-fixed w-full font-mono text-xs wrap-anywhere"
          onFocus={(e) => e.currentTarget.select()}
        />
      </Field>
      <div className="flex items-center gap-3">
        <Button variant="outline" size="xs" onClick={() => void copy()}>
          Copy
        </Button>
        <span role="status" className="text-xs text-primary">
          {copied ? "Copied." : ""}
        </span>
      </div>
    </div>
  );
}

/** No agent yet: the prompt to run in a terminal, then the field for the code it gives back. */
function SetUp({
  agent,
  read,
  wallet,
  problem,
}: {
  agent: AgentAccountHook;
  read: AgentRead;
  wallet: Address;
  /** Why the setup the agent handed over was refused. */
  problem?: string | null;
}) {
  const { state, run, authenticated } = useTxAction();
  const [code, setCode] = useState("");
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void run(() => agent.addSetup(code));
  };
  return (
    <>
      {problem && <TxError message={problem} />}
      <ModalSection title="Run the setup with your agent">
        <p className="max-w-prose text-sm leading-relaxed text-muted">
          Paste this prompt into your coding agent, on your own computer. It
          installs the skill, creates your agent’s key and has you sign, in your
          terminal, the most your agent will ever be allowed. Your wallet
          becomes a smart account (EIP-7702) on {INTUITION.chain.name}. When it
          is done, your agent opens this page again for you to set its limits.
        </p>
        <CopyBlock
          id="agent-setup-prompt"
          label="Prompt"
          rows={11}
          text={setupPrompt({
            network: INTUITION.key,
            chainId: INTUITION.chain.id,
            wallet,
            account: read.account.address,
            profileUrl: `${window.location.origin}${window.location.pathname}`,
          })}
        />
      </ModalSection>
      <Collapsible>
        <CollapsibleTrigger className="text-sm text-muted underline decoration-line underline-offset-2 hover:text-contrast">
          My agent could not open this page
        </CollapsibleTrigger>
        <CollapsibleContent>
          <form onSubmit={onSubmit} className="space-y-3 pt-3">
            <Field
              id="agent-setup-code"
              label="Setup code"
              hint="Ask your agent for the setup code and paste it here. It holds no key."
            >
              <Textarea
                id="agent-setup-code"
                rows={3}
                value={code}
                onValueChange={setCode}
                className="field-sizing-fixed w-full font-mono text-xs wrap-anywhere"
                placeholder="quest-agent-setup.v1.…"
              />
            </Field>
            <SubmitButton
              busy={state.kind === "busy"}
              authenticated={authenticated}
              disabled={!code.trim()}
              busyLabel="Checking…"
            >
              Check the code
            </SubmitButton>
            {state.kind === "error" && <TxError message={state.message} />}
          </form>
        </CollapsibleContent>
      </Collapsible>
    </>
  );
}

interface LimitDraft {
  cap: string;
  days: string;
  canWithdraw: boolean;
}

/** The most days a link under `ceiling` can last from `now`; null when the ceiling has no expiry. */
const maxDays = (ceiling: CeilingRead, now: bigint): bigint | null =>
  ceiling.expiresAt === null ? null : (ceiling.expiresAt - now) / DAY;

/** A draft read as limits, or the line saying what is wrong with it. */
function readDraft(
  draft: LimitDraft,
  ceiling: CeilingRead,
  now: bigint,
): { limits: AgentLimits; problem: "" } | { limits: null; problem: string } {
  const left = ceiling.cap === null ? null : ceiling.cap - ceiling.spent;
  let cap: bigint | null = null;
  if (draft.cap.trim()) {
    const parsed = parseAmount(draft.cap);
    if (parsed.problem) return { limits: null, problem: parsed.problem };
    if (left !== null && parsed.wei > left)
      return {
        limits: null,
        problem: `At most ${fmtTrust(left)}: what is left under the ceiling.`,
      };
    cap = parsed.wei;
  }
  if (!/^\d+$/.test(draft.days.trim()) || BigInt(draft.days.trim()) < 1n)
    return { limits: null, problem: "Enter a number of days, 1 or more." };
  const days = BigInt(draft.days.trim());
  const most = maxDays(ceiling, now);
  if (most !== null && days > most)
    return {
      limits: null,
      problem: `At most ${most.toString()} days: the ceiling ends ${fmtDay(ceiling.expiresAt ?? 0n)}.`,
    };
  return {
    limits: {
      cap,
      expiresAt: now + days * DAY,
      canWithdraw: draft.canWithdraw,
    },
    problem: "",
  };
}

/** The limits form: one block per ceiling in force, one wallet signature each. */
function Limits({ agent, read }: { agent: AgentAccountHook; read: AgentRead }) {
  const { state, run, authenticated } = useTxAction();
  const open = read.ceilings.filter((ceiling) => isInForce(ceiling, read.now));
  const [drafts, setDrafts] = useState<Record<string, LimitDraft>>(() =>
    Object.fromEntries(
      open.map((ceiling) => {
        const current = read.links.find((l) => l.scope === ceiling.scope);
        const most = maxDays(ceiling, read.now);
        return [
          ceiling.scope,
          {
            cap: current?.cap ? formatEther(current.cap) : "",
            days: (most !== null && most < DEFAULT_DAYS
              ? most
              : DEFAULT_DAYS
            ).toString(),
            canWithdraw: current?.canWithdraw ?? false,
          },
        ];
      }),
    ),
  );
  const edit = (scope: AgentScope, change: Partial<LimitDraft>) =>
    setDrafts((all) => ({ ...all, [scope]: { ...all[scope], ...change } }));
  const parsed = open.map((ceiling) => ({
    ceiling,
    ...readDraft(drafts[ceiling.scope], ceiling, read.now),
  }));
  const invalid = parsed.some((p) => p.limits === null);
  const hasLive = read.links.some((link) => !link.isDisabled);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (invalid) return;
    const limits: Partial<Record<AgentScope, AgentLimits>> = {};
    for (const p of parsed) if (p.limits) limits[p.ceiling.scope] = p.limits;
    void run(() => agent.setLimits(limits));
  };

  if (open.length === 0) return null;
  return (
    <ModalSection title={hasLive ? "Change the limits" : "Set the limits"}>
      <form onSubmit={onSubmit} className="space-y-4">
        {parsed.map(({ ceiling, problem }) => {
          const { scope } = ceiling;
          const draft = drafts[scope];
          return (
            <fieldset
              key={scope}
              className="space-y-3 rounded-lg border border-edge bg-foundation p-3"
            >
              <legend className="px-1 text-sm font-medium text-contrast">
                {SCOPE_LABEL[scope]}
              </legend>
              <div className="flex flex-wrap gap-3">
                <div className="w-40">
                  <Field
                    id={`agent-cap-${scope}`}
                    label={`Cap (${CURRENCY_SYMBOL})`}
                  >
                    <Input
                      id={`agent-cap-${scope}`}
                      inputMode="decimal"
                      className="font-mono"
                      placeholder="Ceiling’s"
                      value={draft.cap}
                      onChange={(e) => edit(scope, { cap: e.target.value })}
                      aria-invalid={!!problem}
                      aria-describedby={`agent-hint-${scope}`}
                    />
                  </Field>
                </div>
                <div className="w-28">
                  <Field id={`agent-days-${scope}`} label="Days">
                    <Input
                      id={`agent-days-${scope}`}
                      inputMode="numeric"
                      className="font-mono"
                      value={draft.days}
                      onChange={(e) => edit(scope, { days: e.target.value })}
                      aria-invalid={!!problem}
                      aria-describedby={`agent-hint-${scope}`}
                    />
                  </Field>
                </div>
              </div>
              {scope === "positions" && (
                <div className="flex items-start gap-2 text-sm text-contrast">
                  <Checkbox
                    id="agent-withdraw"
                    className="mt-0.5"
                    checked={draft.canWithdraw}
                    onCheckedChange={(checked) =>
                      edit(scope, { canWithdraw: checked })
                    }
                  />
                  <label htmlFor="agent-withdraw">
                    Let the agent withdraw too. Withdrawals have no cap: it
                    could exit any position of your wallet, back to your wallet.
                  </label>
                </div>
              )}
              <p id={`agent-hint-${scope}`} className="text-xs text-muted">
                {problem ||
                  `Ceiling: ${fmtCap(ceiling.cap, ceiling.spent)}, ${fmtExpiry(ceiling.expiresAt, read.now)}. An empty cap leaves the ceiling’s.`}
              </p>
            </fieldset>
          );
        })}
        <SubmitButton
          busy={state.kind === "busy"}
          authenticated={authenticated}
          disabled={invalid}
        >
          {hasLive ? "Sign the new limits" : "Sign the limits"}
        </SubmitButton>
        <p className="text-xs leading-relaxed text-muted">
          {hasLive
            ? "Your wallet first disables the limits in force (one signature, one transaction), then signs the new ones."
            : read.state.deployed
              ? "Your wallet signs once per permission. Nothing is sent on-chain."
              : "Your wallet first creates your agent delegation account (one transaction), then signs once per permission."}
        </p>
        {state.kind === "error" && <TxError message={state.message} />}
      </form>
    </ModalSection>
  );
}

/** A red action asked twice, as "Revoke everything" is. */
export function Confirmed({
  label,
  confirmLabel,
  explanation,
  action,
}: {
  label: string;
  confirmLabel: string;
  explanation: string;
  action: () => Promise<void>;
}) {
  const { state, run } = useTxAction();
  const [asking, setAsking] = useState(false);
  const confirm = useRef<HTMLButtonElement>(null);
  // the button clicked is gone: focus moves to the confirmation that replaced it
  useEffect(() => {
    if (asking) confirm.current?.focus();
  }, [asking]);
  return (
    <div className="space-y-2">
      <p className="max-w-prose text-sm leading-relaxed text-muted">
        {explanation}
      </p>
      {asking ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            ref={confirm}
            variant="danger"
            size="xs"
            disabled={state.kind === "busy"}
            onClick={() => void run(action)}
          >
            {state.kind === "busy" ? "Confirm in your wallet…" : confirmLabel}
          </Button>
          <Button
            variant="outline"
            size="xs"
            disabled={state.kind === "busy"}
            onClick={() => setAsking(false)}
          >
            Cancel
          </Button>
        </div>
      ) : (
        <Button variant="danger" size="xs" onClick={() => setAsking(true)}>
          {label}
        </Button>
      )}
      {state.kind === "error" && <TxError message={state.message} />}
    </div>
  );
}

/**
 * The agent card's settings (spec/plan/agent-account.md): the setup in a
 * terminal while there is no agent; then the agent key, what it holds for its
 * gas, what it sent, and the two ways to end it. Its limits are in the agent
 * delegation account's card.
 */
export function AgentSettings({
  agent,
  wallet,
  handoff,
}: {
  agent: AgentAccountHook;
  wallet: Address;
  /** The hand-over with the agent, when it opened this page (ADR 0104). */
  handoff?: AgentHandoff;
}) {
  const { read } = agent;
  if (!read) return null;
  if (!read.setup)
    return (
      <SetUp
        agent={agent}
        read={read}
        wallet={wallet}
        problem={handoff?.problem}
      />
    );
  const { setup } = read;
  return (
    <>
      {!read.isUpgraded && (
        <p role="alert" className="text-sm leading-relaxed text-warning">
          Your wallet is not a smart account (EIP-7702) on{" "}
          {INTUITION.chain.name} anymore, so your agent cannot act. Run the
          setup again with your agent.
        </p>
      )}
      {read.state.deployed && !read.state.isWalletOnly && (
        <p role="alert" className="text-sm leading-relaxed text-warning">
          Someone else than your wallet can sign for your agent delegation
          account. Remove the agent below, then set it up again.
        </p>
      )}
      <ModalSection title="Details">
        <DetailList>
          <Detail label="Agent key" mono>
            <span title={setup.agent}>{shortAddress(setup.agent)}</span>
          </Detail>
          {read.key && (
            <>
              <Detail label="Balance">
                {fmtTrust(read.key.balance)}, for its gas
              </Detail>
              <Detail label="Transactions sent">{read.key.transactions}</Detail>
            </>
          )}
          <Detail label="Limits">Set in your agent delegation account</Detail>
        </DetailList>
      </ModalSection>
      <DangerZone
        explanation={
          <>
            Stopping keeps the setup: you can set limits again without a
            terminal. Removing ends it: a new agent takes the setup again.
          </>
        }
      >
        {read.links.some((link) => !link.isDisabled) && (
          <Confirmed
            label="Stop the agent"
            confirmLabel="Yes, stop the agent"
            explanation="Disables the limits in force. Your wallet signs, then sends one transaction."
            action={agent.stop}
          />
        )}
        <Confirmed
          label="Remove the agent"
          confirmLabel="Yes, remove the agent"
          explanation="Disables what you signed in the terminal, one transaction per permission, and forgets the agent in this browser."
          action={agent.remove}
        />
      </DangerZone>
    </>
  );
}

/**
 * The agent delegation account card's settings (ADR 0101): the account
 * between the wallet and the agent, who owns it, the limits the wallet signs
 * from here with the code that hands them to the agent, and the ceilings the
 * wallet signed to it in a terminal.
 */
export function AgentDelegationAccountSettings({
  agent,
  read,
  handoff,
}: {
  agent: AgentAccountHook;
  read: AgentRead;
  /** The hand-over with the agent, when it opened this page (ADR 0104). */
  handoff?: AgentHandoff;
}) {
  const { account, state, setup } = read;
  const delivery = handoff?.delivery ?? "none";
  const live = read.links.filter((link) => isInForce(link, read.now));
  return (
    <>
      {state.deployed && !state.isWalletOnly && (
        <p role="alert" className="text-sm leading-relaxed text-warning">
          Someone else than your wallet can sign for this account. Remove the
          agent from its card, then set it up again.
        </p>
      )}
      <ModalSection title="Details">
        <DetailList>
          <Detail label="Address" mono>
            <a
              href={`${BLOCK_EXPLORER_URL}/address/${account.address}`}
              target="_blank"
              rel="noreferrer"
              className="underline decoration-line underline-offset-2 hover:text-contrast focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:outline-hidden"
            >
              {account.address} <span aria-hidden>↗</span>
            </a>
          </Detail>
          <Detail label="Owner">Your wallet, alone</Detail>
          <Detail label="On chain">
            {state.deployed
              ? "Created"
              : "Not created yet: your first limits create it"}
          </Detail>
          <Detail label="Holds">No funds</Detail>
        </DetailList>
      </ModalSection>
      {setup && (
        <ModalSection title="Limits in force">
          <DetailList>
            {read.ceilings.map((ceiling) => {
              const link = live.find((l) => l.scope === ceiling.scope);
              return (
                <Detail key={ceiling.scope} label={SCOPE_LABEL[ceiling.scope]}>
                  {ceiling.isDisabled
                    ? "Removed"
                    : link
                      ? `${sentence(fmtCap(link.cap ?? ceiling.cap, link.cap === null ? ceiling.spent : link.spent))} · ${fmtExpiry(link.expiresAt, read.now)}${ceiling.scope === "positions" && !link.canWithdraw ? " · deposits only" : ""}`
                      : "No limits set: the agent cannot use it"}
                </Detail>
              );
            })}
          </DetailList>
        </ModalSection>
      )}
      {delivery === "waiting" && !read.linkCode && (
        <p role="status" className="text-sm leading-relaxed text-contrast">
          Your agent is waiting: sign its limits below and it receives them.
        </p>
      )}
      {read.linkCode && (
        <ModalSection title="Give the limits to your agent">
          {delivery === "sent" && (
            <p role="status" className="text-sm leading-relaxed text-contrast">
              Your agent has its limits. Go back to it.
            </p>
          )}
          {delivery === "sending" && (
            <p role="status" className="text-sm leading-relaxed text-muted">
              Sending the limits to your agent…
            </p>
          )}
          {delivery === "failed" && handoff && (
            <div role="alert" className="space-y-2">
              <p className="text-sm leading-relaxed text-warning">
                {handoff.failure}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="xs" onClick={handoff.retry}>
                  Send again
                </Button>
                {handoff.pageUrl && (
                  <a
                    href={handoff.pageUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-sm underline decoration-line underline-offset-2 hover:text-contrast"
                  >
                    Open the hand-over page
                  </a>
                )}
              </div>
            </div>
          )}
          {(delivery === "none" || delivery === "failed") && (
            <>
              <p className="max-w-prose text-sm leading-relaxed text-muted">
                {delivery === "none"
                  ? "Tell your agent you changed its limits: it opens this page and takes them. Or paste this to it."
                  : "Or paste this to your agent."}
              </p>
              <CopyBlock
                id="agent-link-prompt"
                label="Prompt"
                rows={5}
                text={linkPrompt(read.linkCode)}
              />
            </>
          )}
        </ModalSection>
      )}
      {/* a new read starts the form again from the limits now in force */}
      {setup && (
        <Limits key={read.linkCode ?? "none"} agent={agent} read={read} />
      )}
      {setup && (
        <ModalSection title="Ceilings">
          <p className="max-w-prose text-sm leading-relaxed text-muted">
            The most your agent could ever do. Your wallet signed them in your
            terminal; only your agent’s key can use them, and only inside the
            limits you sign above.
          </p>
          <DetailList>
            {read.ceilings.map((ceiling) => (
              <Detail key={ceiling.scope} label={SCOPE_LABEL[ceiling.scope]}>
                {ceiling.isDisabled
                  ? "Removed"
                  : `${sentence(fmtCap(ceiling.cap, ceiling.spent))} · ${fmtExpiry(ceiling.expiresAt, read.now)}`}
              </Detail>
            ))}
          </DetailList>
        </ModalSection>
      )}
    </>
  );
}
