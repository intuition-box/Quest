import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Link } from "react-router";

import {
  capOf,
  diluteShares,
  moveKeepingShares,
  refillShares,
  rebalanceShares,
  sharesOfCaps,
  type DelegateRow,
} from "@intuition-box/core/delegation/delegate-split";
import {
  browserStore,
  clearChoice,
  readChoice,
  rowsFromChoice,
} from "@intuition-box/core/delegation/onboarding-choice";
import { planSave } from "@intuition-box/core/delegation/relay-plan";
import {
  saveSteps,
  type SaveProgressEvent,
  type SaveStep,
  type SaveStepId,
} from "@intuition-box/core/delegation/save-steps";
import {
  formatEther,
  getAddress,
  isAddress,
  isAddressEqual,
  parseEther,
  type Address,
  type Hex,
} from "viem";

import {
  AccountPicker,
  addressGradient,
  shortAddress,
} from "@/components/account-picker";
import {
  Field,
  inputCls,
  SubmitButton,
  TxError,
  useTxAction,
} from "@/components/forms";
import { useProtocolConfig } from "@/intuition/multivault";
import { CURRENCY_SYMBOL } from "@/lib/constants";
import { useReorder } from "@/lib/use-reorder";
import { useAccountNames } from "@/members/use-account-names";
import { DelegatesSkeleton } from "@/profile/profile-skeleton";
import {
  OpStepBlock,
  PendingOperationsPanel,
  type OpLabels,
  type OpRun,
  type OpStep,
  type OpSubstep,
} from "@/voting/pending-operations-panel";

import { DelegateReputation, ReputationChips } from "./delegate-reputation";
import { DelegateSignal, type SignalView } from "./delegate-signal";
import { ShareSlider } from "./share-slider";
import { useDelegateReputation } from "./use-delegate-reputation";
import { useDelegateSignals } from "./use-delegate-signals";
import type {
  GivenDelegation,
  SaveLeft,
  useMyDelegations,
} from "./use-my-delegations";

type MyDelegationsHook = ReturnType<typeof useMyDelegations>;

/** A quest a delegation may be limited to: id and title. */
export type DomainQuest = { id: string; title: string };

/** `locked`: the share stays as it is while the others move (offered from three delegates). */
type EditRow = DelegateRow & { key: string; locked?: boolean };

/** An amount without its symbol, for the marks of a slider. */
const fmtAmount = (wei: bigint) =>
  Number(formatEther(wei))
    .toFixed(4)
    .replace(/\.?0+$/, "");

const fmt = (wei: bigint) =>
  `${Number(formatEther(wei))
    .toFixed(4)
    .replace(/\.?0+$/, "")} ${CURRENCY_SYMBOL}`;

const pillCls =
  "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs font-medium text-white/80 transition-colors hover:border-white/30 hover:bg-white/10 hover:text-white focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-white/40 disabled:cursor-not-allowed disabled:opacity-50";

/** The editor's starting point: the live delegations, their caps as shares of their sum. */
function fromLive(delegations: GivenDelegation[]): {
  total: string;
  rows: EditRow[];
} {
  const total = delegations.reduce((sum, d) => sum + d.cap, 0n);
  const shares = sharesOfCaps(delegations.map((d) => d.cap));
  return {
    total: total > 0n ? formatEther(total) : "",
    rows: delegations.map((d, i) => ({
      key: d.hash,
      delegate: d.delegate,
      percent: shares[i],
      domainId: d.domainId,
      current: d.hash,
    })),
  };
}

const count = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** What a stopped save still has to do: "1 delegation, 2 relays of the voices you carry". */
function leftLine(left: SaveLeft): string {
  return [
    left.revoke > 0 && "1 revocation",
    left.sign > 0 && count(left.sign, "delegation", "delegations"),
    left.revokeRelays > 0 &&
      count(left.revokeRelays, "relay to revoke", "relays to revoke"),
    left.signRelays > 0 &&
      `${count(left.signRelays, "relay", "relays")} of the voices you carry`,
  ]
    .filter(Boolean)
    .join(", ");
}

const toWei = (v: string) => {
  try {
    return v.trim() ? parseEther(v.trim()) : null;
  } catch {
    return null;
  }
};

const SAVE_LABELS: OpLabels = {
  running: "Saving your delegates…",
  done: "Delegates saved",
  failed: "Saving stopped",
  dialog: "Progress of saving your delegates",
};

/** What the step views need from the page: names, quest labels, the vault's creation costs, who shares. */
type StepContext = {
  nameOf: (address: string) => string;
  domainLabel: (id: Hex) => string;
  costs: { atom: bigint; triple: bigint } | null;
  /** The Quest publisher shares new delegations, at its cost (ADR 0027). */
  publisher: boolean;
};

/** Every delegation, relay and revocation is signed by this browser's key for the delegation account (step 5). */
const SIGNED_HOW = "signed by this browser’s key, no popup";

const BY_PUBLISHER =
  " · by the Quest publisher, nothing for you to sign or pay";
const BY_WALLET = " · up to 2 transactions";

const line = (
  label: string,
  text: string,
  kind: "add" | "withdraw" = "add",
) => ({ label, text, kind });

/** The rules a signed delegation or relay carries: QuestVoteEnforcer's terms, and nothing else. */
function rules(s: SaveStep, ctx: StepContext) {
  return [
    line("Quests", s.domainId ? ctx.domainLabel(s.domainId) : "—"),
    line(
      "Only",
      "stakes FOR or AGAINST the entries of these quests: deposits, never withdrawals",
    ),
    line(
      "Cap",
      s.cap !== undefined
        ? `${fmt(s.cap)} per quest, used once per quest`
        : "—",
    ),
    line("When", "from a quest’s start + 3 days to its end − 1 day"),
    line(
      "Credited to",
      "your wallet, always: the stakes are yours, you can withdraw or change them any time",
    ),
    line("Until", "you revoke it"),
  ];
}

/**
 * The second half of a delegation or relay: sharing it, so the delegate finds
 * it. Two MultiVault transactions; neither is an approval.
 */
function shareSubstep(
  s: SaveStep,
  ctx: StepContext,
  what: "delegation" | "relay",
): OpSubstep {
  const name = s.delegate ? ctx.nameOf(s.delegate) : "your delegate";
  const cost = (wei: bigint | undefined) =>
    wei !== undefined ? fmt(wei) : "—";
  const payer = ctx.publisher ? "paid by the publisher" : "plus gas";
  return {
    key: "share",
    title: `Share it with ${name}${ctx.publisher ? BY_PUBLISHER : BY_WALLET}`,
    summary: ctx.publisher
      ? `The Quest publisher checks the signed ${what} on chain, pins it to IPFS and publishes it on Intuition with its own wallet, where ${name} finds it. Not an approval: the ${what} is already valid once created.`
      : `Pins the signed ${what} to IPFS and publishes it on Intuition, where ${name} finds it. Not an approval: the ${what} is already valid once created.`,
    status: "queued",
    children: [
      {
        key: "atoms",
        title: `MultiVault createAtoms · ${cost(ctx.costs?.atom)} per atom, ${payer}`,
        summary: `Stores the signed ${what} as an atom, and ${name}’s account atom if it doesn’t exist yet.`,
        status: "queued",
      },
      {
        key: "triple",
        title: `MultiVault createTriples · ${cost(ctx.costs?.triple)}, ${payer}`,
        summary: ctx.publisher
          ? `The claim (${what}, delegates to, ${name}), with a small position of the publisher’s: it withdraws it once you revoke.`
          : `The claim (${what}, delegates to, ${name}).`,
        status: "queued",
      },
    ],
  };
}

/** A save step as the panel shows it: a block per delegation, its parts below (create, then share). */
function stepView(step: SaveStep, ctx: StepContext): OpStep {
  const who = (a?: Address) => (a ? ctx.nameOf(a) : "a voice you carry");
  const base = { key: step.id, status: "queued" as const, lines: [] };
  switch (step.kind) {
    case "revoke":
      return {
        ...base,
        title: `Revoke ${count(step.revoked?.length ?? 0, "delegation", "delegations")}`,
        lines: (step.revoked ?? []).map((d) =>
          line(
            ctx.nameOf(d.delegate),
            `${ctx.domainLabel(d.domainId)} · ${fmt(d.cap)} per quest`,
            "withdraw",
          ),
        ),
        substeps: [
          {
            key: "create",
            title: `Create the revocation · ${SIGNED_HOW}`,
            summary:
              "An operation of your delegation account per delegation, each disabling it (DelegationManager disableDelegation).",
            status: "queued",
          },
          {
            key: "handle-ops",
            title:
              "Send it · this browser’s key, no popup (EntryPoint handleOps)",
            summary:
              "This browser’s key submits each operation and pays its gas from its own balance: no bundler is involved.",
            status: "queued",
          },
        ],
      };
    case "sign":
      return {
        ...base,
        title: `Delegation to ${who(step.delegate)}`,
        substeps: [
          {
            key: "create",
            title: `Create the delegation · ${SIGNED_HOW}`,
            summary: `Your delegation account → ${who(step.delegate)}’s: permission to vote with your voting account’s TRUST, under these rules.`,
            lines: rules(step, ctx),
            status: "queued",
          },
          shareSubstep(step, ctx, "delegation"),
        ],
      };
    case "revoke-relay":
      return {
        ...base,
        title: `Revoke the relay of ${who(step.owner)}’s voice to ${who(step.delegate)}`,
        substeps: [
          {
            key: "create",
            title: `Create the revocation · ${SIGNED_HOW}`,
            summary: `Your delegation account revokes the relay it signed: ${who(step.delegate)} can no longer vote with ${who(step.owner)}’s voice.`,
            lines: [
              line(
                "Quests",
                step.domainId ? ctx.domainLabel(step.domainId) : "—",
                "withdraw",
              ),
              line(
                "Cap",
                step.cap !== undefined ? `${fmt(step.cap)} per quest` : "—",
                "withdraw",
              ),
            ],
            status: "queued",
          },
          {
            key: "handle-ops",
            title:
              "Send it · this browser’s key, no popup (EntryPoint handleOps)",
            summary:
              "This browser’s key submits the operation and pays its gas from its own balance.",
            status: "queued",
          },
        ],
      };
    case "relay":
      return {
        ...base,
        title: `Relay of ${who(step.owner)}’s voice to ${who(step.delegate)}`,
        substeps: [
          {
            key: "create",
            title: `Create the relay · ${SIGNED_HOW}`,
            summary: `Your delegation account → ${who(step.delegate)}’s: passes on the delegation ${who(step.owner)} gave you, under the same rules and within its cap.`,
            lines: rules(step, ctx).map((l) =>
              l.label === "Credited to"
                ? line("Credited to", `${who(step.owner)}’s wallet, always`)
                : l,
            ),
            status: "queued",
          },
          shareSubstep(step, ctx, "relay"),
        ],
      };
  }
}

const isActive = (s: { status: OpSubstep["status"] }) =>
  s.status === "signing" || s.status === "confirming";
const finished = (s: { status: OpSubstep["status"] }) =>
  s.status === "done" || s.status === "skipped";

/** A part with transactions inside takes its status from them. */
function rollUpPart(part: OpSubstep): OpSubstep {
  const kids = part.children;
  if (!kids || kids.length === 0) return part;
  const current = kids.find(isActive);
  if (current)
    return { ...part, status: current.status, detail: current.detail };
  if (kids.every((k) => k.status === "skipped"))
    return {
      ...part,
      status: "skipped",
      note: "Already on Intuition",
      detail: undefined,
    };
  if (kids.every(finished))
    return { ...part, status: "done", detail: undefined };
  // pinning runs before its first transaction: keep the part's own state
  return part;
}

/** The step's status: from its parts' (the active one, else done when all are finished). */
function rollUp(step: OpStep): OpStep {
  const parts = (step.substeps ?? []).map(rollUpPart);
  const current = parts.find(isActive);
  if (current)
    return {
      ...step,
      substeps: parts,
      status: current.status,
      detail: current.detail,
    };
  if (parts.length > 0 && parts.every(finished))
    return { ...step, substeps: parts, status: "done", detail: undefined };
  return { ...step, substeps: parts, detail: undefined };
}

/** Applies `patch` to the part or transaction named `key`, wherever it sits. */
function patchKey(
  parts: OpSubstep[],
  key: string,
  patch: (s: OpSubstep) => OpSubstep,
): OpSubstep[] {
  return parts.map((p) =>
    p.key === key
      ? patch(p)
      : p.children
        ? {
            ...p,
            children: p.children.map((c) => (c.key === key ? patch(c) : c)),
          }
        : p,
  );
}

/** Everything still confirming is done once the next wallet action starts. */
function settle(parts: OpSubstep[]): OpSubstep[] {
  const done = (s: OpSubstep): OpSubstep =>
    isActive(s) ? { ...s, status: "done", detail: undefined } : s;
  return parts.map((p) =>
    p.children ? { ...p, children: p.children.map(done) } : done(p),
  );
}

/** One progress event applied to its step. */
function applyEvent(step: OpStep, event: SaveProgressEvent): OpStep {
  let parts = step.substeps ?? [];
  switch (event.phase) {
    case "signature":
      parts = patchKey(parts, "create", (s) => ({
        ...s,
        status: "signing",
        detail:
          event.by === "browser"
            ? "Signing in this browser…"
            : "Sign in your wallet…",
      }));
      break;
    case "publisher":
      parts = patchKey(settle(parts), "share", (s) => ({
        ...s,
        status: "confirming",
        detail: "The Quest publisher is publishing it…",
      }));
      break;
    case "self-publish":
      // the publisher is unavailable: the wallet pays and confirms the transactions
      parts = patchKey(parts, "share", (s) => ({
        ...s,
        title: s.title.replace(BY_PUBLISHER, BY_WALLET),
        summary: `${event.reason} ${s.summary ?? ""}`,
        children: s.children?.map((c) => ({
          ...c,
          title: c.title.replace("paid by the publisher", "plus gas"),
        })),
      }));
      break;
    case "pin":
      parts = patchKey(settle(parts), "share", (s) => ({
        ...s,
        status: "confirming",
        detail: "Pinning to IPFS…",
      }));
      break;
    case "publish-plan":
      parts = patchKey(parts, "atoms", (s) =>
        !event.atoms
          ? { ...s, status: "skipped", note: "Already on Intuition" }
          : event.atoms.includes("account")
            ? s
            : {
                ...s,
                summary: s.summary?.replace(
                  /, and .*? if it doesn’t exist yet/,
                  "",
                ),
              },
      );
      if (!event.triple)
        parts = patchKey(parts, "triple", (s) => ({
          ...s,
          status: "skipped",
          note: "Already on Intuition",
        }));
      break;
    case "transaction":
      parts = patchKey(settle(parts), event.part, (s) => ({
        ...s,
        status: "signing",
        detail: "Confirm in your wallet…",
      }));
      break;
    case "confirming":
      // what ran before (a signature in this browser, an earlier transaction) has finished
      parts = patchKey(settle(parts), event.part, (s) => ({
        ...s,
        status: "confirming",
        detail: "Confirming on-chain…",
        hash: event.hash,
      }));
      break;
    case "done": {
      const done = (s: OpSubstep): OpSubstep =>
        s.status === "skipped"
          ? s
          : { ...s, status: "done", detail: undefined };
      parts = parts.map((p) => ({
        ...done(p),
        children: p.children?.map(done),
      }));
      break;
    }
  }
  return rollUp({ ...step, substeps: parts });
}

/** The failure, on the part (and transaction) that was running, or the step's first waiting one. */
function failStep(step: OpStep, message: string): OpStep {
  const parts = step.substeps ?? [];
  const at = parts.findIndex(isActive);
  const failedAt = at >= 0 ? at : parts.findIndex((s) => s.status === "queued");
  if (failedAt < 0)
    return { ...step, status: "failed", detail: undefined, error: message };
  const fail = (s: OpSubstep): OpSubstep => {
    const kid = s.children?.findIndex(isActive) ?? -1;
    return {
      ...s,
      status: "failed",
      detail: undefined,
      error: kid >= 0 ? undefined : message,
      children: s.children?.map((c, i) =>
        i === kid
          ? { ...c, status: "failed", detail: undefined, error: message }
          : c.status === "queued"
            ? { ...c, status: "skipped" }
            : c,
      ),
    };
  };
  return {
    ...step,
    status: "failed",
    detail: undefined,
    substeps: parts.map((s, i) =>
      i === failedAt
        ? fail(s)
        : s.status === "queued"
          ? {
              ...s,
              status: "skipped",
              children: s.children?.map((c) => ({
                ...c,
                status: "skipped" as const,
              })),
            }
          : s,
    ),
  };
}

function Person({
  address,
  name,
  member,
}: {
  address: Address;
  name: string;
  member: boolean;
}) {
  const named = name !== shortAddress(address);
  return (
    <span className="flex min-w-0 items-center gap-3">
      <span
        aria-hidden
        className="h-8 w-8 shrink-0 rounded-full"
        style={{ background: addressGradient(address) }}
      />
      <span
        className={`truncate text-sm text-white ${named ? "font-medium" : "font-mono"}`}
        title={address}
      >
        {name}
      </span>
      {named && (
        <span className="hidden shrink-0 font-mono text-xs text-white/40 sm:inline">
          {shortAddress(address)}
        </span>
      )}
      {member && (
        <span className="shrink-0 rounded-full border border-ib-brand/30 bg-ib-brand/10 px-2 py-0.5 text-[11px] text-ib-brand">
          Member
        </span>
      )}
    </span>
  );
}

function RevokeButton({
  label,
  action,
}: {
  label: string;
  action: () => Promise<void>;
}) {
  const { state, run } = useTxAction();
  return (
    <span className="flex flex-col items-end gap-1">
      <button
        type="button"
        className={pillCls}
        disabled={state.kind === "busy"}
        onClick={() => run(action)}
        aria-label={label}
      >
        {state.kind === "busy" ? "Revoking…" : "Revoke"}
      </button>
      {state.kind === "error" && <TxError message={state.message} />}
    </span>
  );
}

/**
 * "My delegates" (spec/plan/profile.md, ADR 0015): a total per quest, one
 * slider per delegate (shares sum to 100 %, cap = total × share), a domain per
 * delegation, the relays under each delegate, and revoke. Saving revokes what
 * changed and signs and publishes what is new, and passes on every voice the
 * wallet carries at the same shares (ADR 0017); this browser's key signs and
 * revokes, and the editor says how many wallet transactions publishing asks for.
 */
export function MyDelegates({
  hook,
  funded,
  quests,
  isMember,
  memberCount,
  signalSource,
}: {
  hook: MyDelegationsHook;
  /** The voting account is set up and funded: signing is allowed (spec/plan/voting-account.md "Decided" 1). */
  funded: boolean;
  quests: DomainQuest[];
  isMember: (address: string) => boolean;
  /** How many members there are: what a delegate's load is compared to. */
  memberCount: number;
  /** What the signal on a delegate is read from (ADR 0021): every quest with its status and end date, the curve. */
  signalSource: {
    quests: ReadonlyArray<{
      id: string;
      title: string;
      status: string;
      endDate: string;
    }>;
    curveId: string;
  };
}) {
  const { data, collectionId, publisher, save, revoke } = hook;
  const live = data?.kind === "found" ? data.delegations : null;
  const [total, setTotal] = useState("");
  const [rows, setRows] = useState<EditRow[]>([]);
  const [picked, setPicked] = useState("");
  // rows added in this session, counted: each new row's key, never reused after a removal
  const added = useRef(0);
  const { state, run, authenticated, reset } = useTxAction();
  // the live panel of a save: every step, what it signs, where it stands
  const [opRun, setOpRun] = useState<OpRun | null>(null);
  const closePanel = useCallback(() => setOpRun(null), []);
  // a save that stopped midway (PR #21 review, finding 5): what landed, what is left, and the edit to resume
  const [stopped, setStopped] = useState<{
    done: number;
    left: SaveLeft;
  } | null>(null);
  const resume = useRef<{ total: string; rows: EditRow[] } | null>(null);
  // the rows come from the onboarding's choice, not from the chain: said above the editor until saved
  const [fromOnboarding, setFromOnboarding] = useState(false);
  const pickedAddress = isAddress(picked.trim())
    ? getAddress(picked.trim())
    : null;
  const signals = useDelegateSignals({
    ...signalSource,
    delegates: rows.map((r) => r.delegate),
  });
  const signalView = (address: Address): SignalView =>
    signals.error
      ? { kind: "error", message: signals.error.message.split("\n")[0] }
      : signals.isLoading
        ? { kind: "loading" }
        : { kind: "ready", signal: signals.signals[getAddress(address)] };
  // what the picker's suggestions show too: voices carried and the graph's attestations
  const [suggested, setSuggested] = useState<Address[]>([]);
  const reputationOf = useMemo(
    () => [
      ...rows.map((r) => r.delegate),
      ...(pickedAddress ? [pickedAddress] : []),
      ...suggested,
    ],
    [rows, pickedAddress, suggested],
  );
  const reputation = useDelegateReputation({
    delegates: reputationOf,
    isMember,
  });
  // names instead of addresses, everywhere: the delegates, their relays, the owners of carried voices
  const found = data?.kind === "found" ? data : null;
  const { nameOf } = useAccountNames([
    ...rows.map((r) => r.delegate),
    ...(live ?? []).flatMap((d) =>
      d.relays.flatMap((r) => [r.carrier, r.delegate]),
    ),
    ...(found?.voices ?? []).map((v) => v.owner),
    ...(found?.relays ?? []).map((r) => r.delegate),
  ]);
  const protocol = useProtocolConfig();
  const costs = protocol.data
    ? { atom: protocol.data.atomCost, triple: protocol.data.tripleCost }
    : null;

  // the editor restarts from chain state whenever the live delegations change
  const liveKey = live?.map((d) => d.hash).join(",") ?? "";
  const wallet = data?.kind === "found" ? data.wallet : null;
  const shownFor = useRef(wallet);
  // saving would refuse it as a loop; the picker says so at once
  const pickedSelf =
    !!pickedAddress && !!wallet && isAddressEqual(pickedAddress, wallet);
  useEffect(() => {
    if (!live) return;
    // another wallet connected: nothing of the previous one's edit or save carries over
    if (shownFor.current !== wallet) {
      shownFor.current = wallet;
      resume.current = null;
      setStopped(null);
      setOpRun(null);
      setPicked("");
      reset();
    }
    // after a stopped save the edit stays as typed, its rows linked to what already landed
    // a wallet with no delegate yet starts from the set chosen in the onboarding, in equal parts
    const chosen =
      live.length === 0 && collectionId
        ? rowsFromChoice(readChoice(browserStore()), collectionId, wallet)
        : [];
    const start =
      resume.current ??
      (chosen.length > 0
        ? {
            total: "",
            rows: chosen.map((r) => ({
              ...r,
              key: `new:${(added.current += 1)}`,
            })),
          }
        : fromLive(live));
    setFromOnboarding(!resume.current && chosen.length > 0);
    setTotal(start.total);
    setRows(start.rows);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wallet, liveKey]);

  // drag a delegate to another position, as on the vote page: the positions keep their shares (12 px between rows)
  const reorder = useReorder(
    rows.length,
    (from, to) =>
      // a lock holds a share, so it stays with the position, as the share does
      setRows((prev) =>
        moveKeepingShares(prev, from, to).map((r, i) => ({
          ...r,
          locked: prev[i].locked,
        })),
      ),
    12,
  );

  if (!data) return <DelegatesSkeleton />;
  if (data.kind === "predicate-missing") {
    return (
      <p
        role="status"
        className="rounded-xl border border-dashed border-white/10 px-5 py-6 text-sm text-white/55"
      >
        Delegations are published on Intuition with the “{data.label}”
        predicate, which doesn’t exist on this network yet. Delegating opens
        once it is created.
      </p>
    );
  }
  if (!collectionId) return null;

  const totalWei = toWei(total);
  const sum = Math.round(rows.reduce((s, r) => s + r.percent, 0) * 100) / 100;
  const domainLabel = (id: Hex) =>
    id.toLowerCase() === collectionId.toLowerCase()
      ? "Every quest"
      : (quests.find((q) => q.id.toLowerCase() === id.toLowerCase())?.title ??
        shortAddress(id));
  const domainOptions = [
    { id: collectionId, title: "Every quest" },
    ...quests,
    // a delegation limited to a quest no longer listed keeps its option
    ...rows
      .filter(
        (r) =>
          r.domainId.toLowerCase() !== collectionId.toLowerCase() &&
          !quests.some((q) => q.id.toLowerCase() === r.domainId.toLowerCase()),
      )
      .map((r) => ({ id: r.domainId, title: shortAddress(r.domainId) })),
  ];
  // what saving would do, as the hook will plan it: which live delegations it revokes, whether it signs, which relays
  const plan = planSave({
    total: totalWei ?? 0n,
    rows,
    current: live ?? [],
    voices: data.voices,
    relays: data.relays,
  });
  const revoking = new Set(
    plan.kind === "ok" ? plan.revoke.map((d) => d.hash) : [],
  );
  const changed = (r: EditRow) => !!r.current && revoking.has(r.current);
  const signs = plan.kind === "ok" && plan.sign.length > 0;
  const update = (key: string, patch: Partial<EditRow>) =>
    setRows((prev) =>
      prev.map((r) => (r.key === key ? { ...r, ...patch } : r)),
    );

  // already a delegate for every quest: a second row would only split the same voice
  const listed = (address: Address) =>
    rows.some(
      (r) =>
        isAddressEqual(r.delegate, address) &&
        r.domainId.toLowerCase() === collectionId.toLowerCase(),
    );
  const pickedListed = !!pickedAddress && listed(pickedAddress);

  // a lock holds from three delegates: with two, moving one share has to move the other
  const isLocked = (list: readonly EditRow[], r: EditRow) =>
    list.length >= 3 && !!r.locked;
  // a share can move when it is not locked and another unlocked one can take the difference
  const movable = (r: EditRow) =>
    !isLocked(rows, r) &&
    rows.some((o) => o.key !== r.key && !isLocked(rows, o));

  /** A new share for one row; the others take what is left, so the whole total stays given. */
  const setShare = (key: string, value: number) =>
    setRows((prev) => {
      const next = rebalanceShares(
        Object.fromEntries(prev.map((r) => [r.key, r.percent])),
        key,
        value,
        prev.filter((r) => isLocked(prev, r)).map((r) => r.key),
      );
      return prev.map((r) => ({ ...r, percent: next[r.key] }));
    });

  /** Picking an account adds it at once with an equal part; the others are diluted and keep their order. */
  const onPick = (value: string) => {
    const address = isAddress(value.trim()) ? getAddress(value.trim()) : null;
    // typed text, or an account that cannot be added: it stays in the field, with the reason under it
    if (
      !address ||
      (!!wallet && isAddressEqual(address, wallet)) ||
      listed(address)
    )
      return setPicked(value);
    const key = `new:${(added.current += 1)}`;
    setRows((prev) => {
      const next = diluteShares(
        prev.map((r) => r.percent),
        prev.map((r) => isLocked(prev, r)),
      );
      return [
        ...prev.map((r, i) => ({ ...r, percent: next[i] })),
        {
          key,
          delegate: address,
          percent: next[prev.length],
          domainId: collectionId,
        },
      ];
    });
    setPicked("");
  };

  /** A row not signed yet leaves; the delegates left share the whole total, in their proportions. */
  const remove = (key: string) =>
    setRows((prev) => {
      const left = prev.filter((r) => r.key !== key);
      const filled = refillShares(
        left.map((r) => r.percent),
        left.map((r) => isLocked(left, r)),
      );
      return left.map((r, i) => ({ ...r, percent: filled[i] }));
    });

  // the steps saving runs, in order, as the hook reports them
  const ownerOf = (voiceHash: Hex) =>
    data.voices.find((v) => v.hash.toLowerCase() === voiceHash.toLowerCase())
      ?.owner;
  const steps =
    plan.kind === "ok"
      ? saveSteps(plan, ownerOf, { publisher: !!publisher, manager: true })
      : [];
  const stepCtx: StepContext = {
    nameOf,
    domainLabel,
    costs,
    publisher: !!publisher,
  };
  // what the wallet is asked for: only the sharing, when no Quest publisher shares (this browser's key signs and revokes)
  const asked = { transactions: steps.reduce((n, s) => n + s.transactions, 0) };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    // nothing to show (or a login first): the button's own error line is enough
    if (steps.length === 0 || !authenticated) {
      void run(async () => {
        await save({ total: totalWei ?? 0n, rows });
      });
      return;
    }
    const submitted = { total, rows };
    setStopped(null);
    setOpRun({
      steps: steps.map((s) => stepView(s, stepCtx)),
      status: "running",
    });
    const onProgress = (id: SaveStepId, event: SaveProgressEvent) =>
      setOpRun(
        (prev) =>
          prev && {
            ...prev,
            steps: prev.steps.map((s) =>
              s.key === id ? applyEvent(s, event) : s,
            ),
          },
      );
    void run(async () => {
      try {
        const outcome = await save({ total: totalWei ?? 0n, rows }, onProgress);
        if (outcome.kind === "interrupted") {
          const resumed = submitted.rows.map((r, i) => ({
            ...outcome.rows[i],
            key: r.key,
          }));
          resume.current = { total: submitted.total, rows: resumed };
          setTotal(submitted.total);
          setRows(resumed);
          setStopped({ done: outcome.done, left: outcome.left });
          throw new Error(`Stopped: ${outcome.message}`);
        }
        resume.current = null;
        // saved: the onboarding's choice is on chain now
        clearChoice(browserStore());
        setFromOnboarding(false);
        setOpRun((prev) => prev && { ...prev, status: "done" });
      } catch (error) {
        const raw = error instanceof Error ? error.message : String(error);
        const message = /user (rejected|denied)/i.test(raw)
          ? "You cancelled it in your wallet."
          : raw.split("\n")[0];
        setOpRun((prev) => {
          if (!prev) return prev;
          // the step in the wallet failed; one failing before any step (a check) is shown on the first
          const active = prev.steps.findIndex(
            (s) => s.status === "signing" || s.status === "confirming",
          );
          const failedAt =
            active >= 0
              ? active
              : prev.steps.findIndex((s) => s.status === "queued");
          return {
            status: "failed",
            steps: prev.steps.map((s, i) =>
              i === failedAt
                ? failStep(s, message)
                : s.status === "queued"
                  ? {
                      ...s,
                      status: "skipped",
                      substeps: s.substeps?.map((x) => ({
                        ...x,
                        status: "skipped" as const,
                      })),
                    }
                  : s,
            ),
          };
        });
        throw error;
      }
    });
  };

  return (
    <form
      onSubmit={onSubmit}
      className="rounded-2xl border border-white/10 bg-ib-card p-4 text-white sm:p-6"
    >
      {fromOnboarding && (
        <p
          role="status"
          className="mb-5 rounded-xl border border-ib-brand/30 bg-ib-brand/[0.06] px-4 py-3 text-sm leading-relaxed text-white/85"
        >
          These are the{" "}
          {rows.length === 1 ? "delegate" : `${rows.length} delegates`} you
          chose while getting started, in equal parts. Set your total per quest,
          adjust the shares if you want, then save.{" "}
          <Link
            to="/app/onboarding?step=delegates"
            className="text-ib-brand underline-offset-4 hover:underline"
          >
            Change the list
          </Link>
        </p>
      )}
      <div className="w-48">
        <Field
          id="delegates-total"
          label={`Total per quest (${CURRENCY_SYMBOL})`}
          hint="The most your delegates spend for you on one quest, all together."
        >
          <input
            id="delegates-total"
            inputMode="decimal"
            className={`${inputCls} font-mono`}
            value={total}
            onChange={(e) => setTotal(e.target.value)}
            aria-invalid={totalWei === null && total.trim() !== ""}
          />
        </Field>
      </div>

      {rows.length === 0 ? (
        <p className="mt-5 rounded-xl border border-dashed border-white/10 px-5 py-6 text-center text-sm text-white/55">
          No delegates yet. Add someone below: they will vote for you, with
          their own split, on the quests you choose.
        </p>
      ) : (
        <ul className="mt-5 space-y-3">
          {rows.map((r, index) => {
            const given = live?.find((l) => l.hash === r.current);
            const canDrag = rows.length > 1;
            const cap = totalWei !== null ? capOf(totalWei, r.percent) : null;
            return (
              <li
                key={r.key}
                ref={(el) => {
                  reorder.rows.current[index] = el;
                }}
                style={reorder.style(index)}
                className={`relative rounded-xl border border-white/10 p-3 ${canDrag ? "pl-10" : ""} ${
                  reorder.dragging === index
                    ? "z-20 bg-ib-card shadow-2xl ring-1 shadow-black/70 ring-ib-brand/40"
                    : `bg-white/[0.02] ${reorder.dragging !== null ? "transition-transform duration-200 ease-out" : ""}`
                }`}
              >
                {canDrag && (
                  <button
                    type="button"
                    {...reorder.handleProps(index)}
                    aria-label={`Move ${nameOf(r.delegate)}: drag, or use the arrow keys (position ${index + 1})`}
                    title="Drag to trade places: each position keeps its share"
                    className="absolute top-1/2 left-1.5 z-10 grid h-10 w-7 -translate-y-1/2 cursor-grab touch-none place-items-center rounded-lg text-white/35 transition-colors hover:bg-white/5 hover:text-white/80 focus-visible:ring-2 focus-visible:ring-ib-brand/50 focus-visible:outline-hidden active:cursor-grabbing"
                  >
                    <svg
                      aria-hidden
                      viewBox="0 0 10 16"
                      className="h-4 w-2.5"
                      fill="currentColor"
                    >
                      <circle cx="2" cy="2" r="1.4" />
                      <circle cx="8" cy="2" r="1.4" />
                      <circle cx="2" cy="8" r="1.4" />
                      <circle cx="8" cy="8" r="1.4" />
                      <circle cx="2" cy="14" r="1.4" />
                      <circle cx="8" cy="14" r="1.4" />
                    </svg>
                  </button>
                )}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <Person
                    address={r.delegate}
                    name={nameOf(r.delegate)}
                    member={isMember(r.delegate)}
                  />
                  <div className="flex items-center gap-2">
                    {rows.length >= 3 && (
                      <button
                        type="button"
                        className={`${pillCls} ${r.locked ? "border-ib-brand/50 bg-ib-brand/10 text-ib-brand hover:border-ib-brand/70 hover:bg-ib-brand/15 hover:text-ib-brand" : ""}`}
                        aria-pressed={!!r.locked}
                        aria-label={`Lock the share of ${nameOf(r.delegate)}`}
                        title={
                          r.locked
                            ? "Locked: this share stays while the others move"
                            : "Lock this share while you move the others"
                        }
                        onClick={() => update(r.key, { locked: !r.locked })}
                      >
                        <svg
                          aria-hidden
                          viewBox="0 0 16 16"
                          className="h-3.5 w-3.5"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <rect x="3" y="7" width="10" height="7" rx="1.5" />
                          <path
                            d={
                              r.locked
                                ? "M5.5 7V5a2.5 2.5 0 0 1 5 0v2"
                                : "M5.5 7V5a2.5 2.5 0 0 1 4.8-1"
                            }
                          />
                        </svg>
                        {r.locked ? "Locked" : "Lock"}
                      </button>
                    )}
                    {given && !changed(r) && (
                      <span className="text-xs text-white/45">Signed</span>
                    )}
                    {given && changed(r) && (
                      <span className="text-xs text-amber-400">
                        Saving revokes and re-signs it
                      </span>
                    )}
                    {!given && (
                      <span className="text-xs text-white/45">New</span>
                    )}
                    {given ? (
                      <RevokeButton
                        label={`Revoke the delegation to ${r.delegate}`}
                        action={() => revoke(given)}
                      />
                    ) : (
                      <button
                        type="button"
                        className={pillCls}
                        onClick={() => remove(r.key)}
                        aria-label={`Remove ${r.delegate}`}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-start gap-4">
                  <label className="flex shrink-0 items-center gap-2 text-sm text-white/60">
                    Quests
                    <select
                      value={r.domainId}
                      onChange={(e) =>
                        update(r.key, {
                          domainId: e.target
                            .value as Hex /* an option value: a term id */,
                        })
                      }
                      className="rounded-full border border-white/10 bg-ib-card px-3 py-1.5 text-sm text-white focus:border-ib-brand/50 focus:ring-2 focus:ring-ib-brand/30 focus:outline-hidden"
                    >
                      {domainOptions.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.title}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="min-w-[280px] flex-1">
                    <ShareSlider
                      label={`Share of ${nameOf(r.delegate)}`}
                      value={r.percent}
                      onChange={(value) => setShare(r.key, value)}
                      amountAt={(percent) =>
                        totalWei !== null
                          ? fmtAmount(capOf(totalWei, percent))
                          : null
                      }
                      disabled={!movable(r)}
                    />
                  </div>
                  {/* a fixed width, wide enough for four decimals: the slider keeps its length as the amount changes */}
                  <span className="w-[24ch] shrink-0 text-right font-mono text-sm whitespace-nowrap text-white/80 tabular-nums">
                    {cap !== null ? `${fmt(cap)} per quest` : "—"}
                  </span>
                </div>
                <div className="mt-3 space-y-2 pl-11">
                  <DelegateReputation
                    reputation={reputation.of(r.delegate)}
                    memberCount={memberCount}
                    name={nameOf(r.delegate)}
                  />
                  <DelegateSignal view={signalView(r.delegate)} />
                </div>
                {given && given.relays.length > 0 && (
                  <ul className="mt-2 space-y-1 pl-11 text-xs text-white/55">
                    {given.relays.map((relay) => (
                      <li key={relay.hash}>
                        <span title={relay.carrier}>
                          {nameOf(relay.carrier)}
                        </span>{" "}
                        relayed it to{" "}
                        <span title={relay.delegate}>
                          {nameOf(relay.delegate)}
                        </span>
                        , {domainLabel(relay.domainId)}, cap{" "}
                        <span className="font-mono">{fmt(relay.cap)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <div className="mt-5 max-w-xl">
        <label
          htmlFor="delegate-picker"
          className="mb-1.5 block text-sm font-medium text-white"
        >
          Add a delegate
        </label>
        <AccountPicker
          id="delegate-picker"
          value={picked}
          onChange={onPick}
          statusOf={(a) => (isMember(a) ? "member" : undefined)}
          membersFirst
          invalid={picked.trim() !== "" && !pickedAddress}
          // the signals on each suggestion: picking adds at once, so they are read in the list
          metaOf={(a) => <ReputationChips reputation={reputation.of(a)} />}
          onShown={(shown) =>
            setSuggested(
              shown.filter((a) => isAddress(a)).map((a) => getAddress(a)),
            )
          }
        />
        {pickedSelf ? (
          <p role="alert" className="mt-2 text-xs text-ib-red">
            You can’t delegate to yourself.
          </p>
        ) : pickedListed ? (
          <p role="alert" className="mt-2 text-xs text-ib-red">
            Already one of your delegates for every quest.
          </p>
        ) : (
          <p className="mt-2 text-xs text-white/45">
            Picking an account adds it with an equal part of your total. The
            shares of your other delegates shrink to make room, in the same
            order.
          </p>
        )}
      </div>

      <div className="mt-6 space-y-3 border-t border-white/5 pt-4">
        <p
          className={`text-sm ${rows.length > 0 && sum !== 100 ? "text-amber-400" : "text-white/55"}`}
        >
          Shares: <span className="font-mono tabular-nums">{sum} %</span>
          {rows.length > 0 && sum !== 100 && " — they must add up to 100 %."}
        </p>
        <p className="max-w-[70ch] text-xs leading-relaxed text-white/45">
          A signed delegation cannot be modified. Saving a changed share or
          quest revokes the old delegation and signs a new one. This browser’s
          key signs and revokes for your delegation account, with no popup;
          revoking spends a little of its gas.
          {publisher
            ? " The Quest publisher then publishes each new delegation on Intuition, at its cost, where your delegate finds it."
            : " Each new delegation then takes up to two transactions to publish it on Intuition, where your delegate finds it."}
          {data.voices.length > 0 &&
            " The voices you carry go to your delegates at the same shares: one relay per voice and delegate, signed and published the same way."}
        </p>
        {plan.kind === "invalid" && rows.length > 0 && sum === 100 && (
          <p role="status" className="text-sm text-amber-400">
            {plan.reason}
          </p>
        )}
        {plan.kind === "ok" && steps.length > 0 && (
          <p role="status" className="text-sm text-white/80">
            {asked.transactions > 0 ? (
              <>
                Saving asks your wallet for up to{" "}
                <span className="font-mono tabular-nums">
                  {asked.transactions}
                </span>{" "}
                {asked.transactions === 1 ? "transaction" : "transactions"} to
                publish the new delegations on Intuition; this browser’s key
                signs and revokes.
              </>
            ) : (
              <>
                Saving asks your wallet for nothing: this browser’s key signs
                and revokes
                {plan.sign.length + plan.signRelays.length > 0 &&
                  ", and the Quest publisher shares the new delegations"}
                .
              </>
            )}
          </p>
        )}
        {steps.length > 0 && (
          <details className="group rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2">
            <summary className="cursor-pointer text-sm text-white/70 hover:text-white">
              Show each step and what you sign
            </summary>
            <ol className="mt-3 space-y-3">
              {steps.map((s, i) => (
                <li key={s.id}>
                  <OpStepBlock
                    step={stepView(s, stepCtx)}
                    index={i}
                    live={false}
                  />
                </li>
              ))}
            </ol>
          </details>
        )}
        {!funded && (
          <p role="status" className="text-sm text-amber-400">
            Set up and fund your voting account above before you sign a
            delegation.
          </p>
        )}
        <SubmitButton
          busy={state.kind === "busy"}
          authenticated={authenticated}
          disabled={!funded && signs}
          busyLabel={asked.transactions > 0 ? undefined : "Saving…"}
        >
          {stopped
            ? "Retry the remaining steps"
            : live && live.length > 0
              ? "Save changes"
              : "Sign and publish"}
        </SubmitButton>
        {state.kind === "error" && <TxError message={state.message} />}
        {stopped && state.kind !== "busy" && (
          <p role="status" className="text-sm text-white/80">
            <span className="font-mono tabular-nums">{stopped.done}</span>{" "}
            {stopped.done === 1 ? "step" : "steps"} landed and stay on chain.
            Left: {leftLine(stopped.left)}. Retrying runs only these.
          </p>
        )}
        {state.kind === "done" && (
          <p className="text-sm text-ib-brand">
            Saved. Your delegates can find their delegations on Intuition.
          </p>
        )}
      </div>
      {opRun && (
        <PendingOperationsPanel
          run={opRun}
          onClose={closePanel}
          labels={SAVE_LABELS}
        />
      )}
    </form>
  );
}
