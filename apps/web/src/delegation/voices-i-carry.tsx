import type { CarriedVoice } from "@intuition-box/core/delegation/carried-voices";
import {
  relayCost,
  skippedLine,
  type RelayChanges,
} from "@intuition-box/core/delegation/relay-plan";
import {
  nestVoices,
  type VoiceNode,
} from "@intuition-box/core/delegation/voice-tree";
import { formatEther, type Address, type Hex } from "viem";

import { addressGradient, shortAddress } from "@/components/account-picker";
import { TxError, useTxAction } from "@/components/forms";
import { BLOCK_EXPLORER_URL, CURRENCY_SYMBOL } from "@/lib/constants";
import { usePeople } from "@/members/use-people";

import { DelegateCard } from "./delegate-card";
import type { useCarriedVoices } from "./use-carried-voices";

const fmt = (wei: bigint) =>
  `${Number(formatEther(wei))
    .toFixed(4)
    .replace(/\.?0+$/, "")} ${CURRENCY_SYMBOL}`;

const pillCls =
  "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs font-medium text-white/80 transition-colors hover:border-white/30 hover:bg-white/10 hover:text-white focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-white/40 disabled:cursor-not-allowed disabled:opacity-50";

/**
 * "Pass on to my delegates" on a voice not yet passed on to the wallet's
 * current delegates (ADR 0017): this browser's key signs one relay per
 * missing delegate and revokes the outdated ones, no wallet popup to sign. Nothing
 * without a delegate or once every delegate has its relay; a relay that
 * would loop back or whose cap rounds to zero is skipped, and the row says why (ADR 0018).
 */
function PassOn({
  owner,
  plan,
  publisher,
  run,
}: {
  owner: Address;
  plan: RelayChanges | null;
  publisher: boolean;
  run: () => Promise<void>;
}) {
  const { state, run: start } = useTxAction();
  if (!plan) return null;
  if (plan.skipped.length > 0) {
    return (
      <p className="mt-3 text-xs text-amber-400">
        {skippedLine(plan.skipped[0], shortAddress)}
      </p>
    );
  }
  if (plan.sign.length === 0) return null;
  const { transactions } = relayCost(plan, { publisher });
  return (
    <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-white/5 pt-3">
      <button
        type="button"
        className={pillCls}
        disabled={state.kind === "busy"}
        onClick={() => start(run)}
        aria-label={
          state.kind === "busy"
            ? undefined
            : `Pass on to my delegates: ${owner}’s voice`
        }
      >
        {state.kind === "busy" ? "Passing on…" : "Pass on to my delegates"}
      </button>
      <span className="text-xs text-white/45">
        At your current shares, this browser’s key signs{" "}
        <span className="font-mono tabular-nums">{plan.sign.length}</span>{" "}
        {plan.sign.length === 1 ? "relay" : "relays"}
        {plan.revoke.length > 0 &&
          ` and revokes ${plan.revoke.length} outdated ${plan.revoke.length === 1 ? "one" : "ones"} first`}
        {transactions > 0 ? (
          <>
            , then your wallet sends up to{" "}
            <span className="font-mono tabular-nums">{transactions}</span>{" "}
            {transactions === 1 ? "transaction" : "transactions"} to publish
            them
          </>
        ) : (
          ", and the Quest publisher shares them"
        )}
        . Until then you cast it yourself.
      </span>
      {state.kind === "error" && <TxError message={state.message} />}
    </div>
  );
}

type RowProps = {
  domainLabel: (id: Hex) => string;
  passOnPlan: (hash: Hex) => RelayChanges | null;
  passOn: (hash: Hex) => Promise<void>;
  publisher: boolean;
  nameOf: (address: Address) => string;
  /** The wallet has a name; otherwise `nameOf` gives its short address, written in mono. */
  named: (address: Address) => boolean;
};

/** Every wallet in the tree, once: whose names and cards are read together. */
const walletsOf = (nodes: VoiceNode<CarriedVoice>[]): Address[] =>
  nodes.flatMap((n) => [n.address, ...walletsOf(n.through)]);

/**
 * What comes through one wallet: the voices it gave the wallet, then the
 * voices it relays, nested one level per relay (PR #35 review, ADR 0079).
 */
function VoiceNodeBody({
  node,
  ...row
}: RowProps & { node: VoiceNode<CarriedVoice> }) {
  const { domainLabel, passOnPlan, passOn, publisher, nameOf } = row;
  return (
    <>
      {node.voices.length === 0 && (
        <p className="text-xs text-white/45">
          Relays these voices; no voice of its own to you.
        </p>
      )}
      {node.voices.map((v, i) => (
        <div
          key={v.hash}
          className={i > 0 ? "mt-3 border-t border-white/5 pt-3" : undefined}
        >
          <dl className="grid grid-cols-3 gap-2 text-xs">
            <div>
              <dt className="text-white/45">Quests</dt>
              <dd className="mt-0.5 text-white/85">
                {domainLabel(v.domainId)}
              </dd>
            </div>
            <div>
              <dt className="text-white/45">Cap per quest</dt>
              <dd className="mt-0.5 font-mono text-white/85 tabular-nums">
                {fmt(v.cap)}
              </dd>
            </div>
            <div>
              <dt className="text-white/45">Budget left</dt>
              <dd
                className={`mt-0.5 font-mono tabular-nums ${v.budget === 0n ? "text-amber-400" : "text-white/85"}`}
              >
                {fmt(v.budget)}
              </dd>
            </div>
          </dl>
          <PassOn
            owner={v.owner}
            plan={passOnPlan(v.hash)}
            publisher={publisher}
            run={() => passOn(v.hash)}
          />
        </div>
      ))}
      {node.through.length > 0 && (
        <ul
          aria-label={`Voices relayed by ${nameOf(node.address)}`}
          className="mt-3 space-y-3 border-l border-white/10 pl-3"
        >
          {node.through.map((child) => (
            <RelayedItem key={child.address} node={child} {...row} />
          ))}
        </ul>
      )}
    </>
  );
}

/** A wallet whose voices reach the wallet through another: a compact row inside its carrier's card. */
function RelayedItem({
  node,
  ...row
}: RowProps & { node: VoiceNode<CarriedVoice> }) {
  return (
    <li className="rounded-xl border border-white/10 bg-white/[0.02] px-4 py-3">
      <div className="mb-2 flex items-center gap-3">
        <span
          aria-hidden
          className="h-8 w-8 shrink-0 rounded-full"
          style={{ background: addressGradient(node.address) }}
        />
        <a
          href={`${BLOCK_EXPLORER_URL}/address/${node.address}`}
          target="_blank"
          rel="noreferrer"
          className={`truncate text-sm text-white hover:underline ${row.named(node.address) ? "" : "font-mono"} focus-visible:ring-2 focus-visible:ring-ib-brand/40 focus-visible:outline-hidden`}
          title={node.address}
        >
          {row.nameOf(node.address)}
        </a>
      </div>
      <VoiceNodeBody node={node} {...row} />
    </li>
  );
}

/**
 * "Voices I carry" (spec/plan/profile.md "Decided" 6 and 8): the delegations
 * and relays the wallet received, with owner, domain, cap per quest and the
 * budget left. It is how a delegate knows it has voices to cast in the
 * delegation window. Receiving needs no signature; a voice not yet passed on
 * to the wallet's delegates offers to pass it on (ADR 0017). Each wallet the
 * voices come through is the onboarding's delegate card, the voices and
 * relays under it (ADR 0084).
 */
export function VoicesICarry({
  hook,
  domainLabel,
  passOnPlan,
  passOn,
  publisher,
}: {
  hook: ReturnType<typeof useCarriedVoices>;
  domainLabel: (id: Hex) => string;
  /** The relays passing a voice on would sign, null without a delegate (`useMyDelegations`). */
  passOnPlan: (hash: Hex) => RelayChanges | null;
  passOn: (hash: Hex) => Promise<void>;
  /** A Quest publisher shares the new relays: passing on asks the wallet for no transaction (ADR 0027). */
  publisher: boolean;
}) {
  const { data, error } = hook;
  const tree = data?.kind === "found" ? nestVoices(data.voices) : [];
  const people = usePeople(walletsOf(tree));
  if (error) {
    return (
      <p role="alert" className="text-sm text-ib-red">
        The voices you carry couldn’t be read:{" "}
        {
          (error instanceof Error ? error.message : String(error)).split(
            "\n",
          )[0]
        }
      </p>
    );
  }
  if (!data)
    return (
      <p className="text-sm text-white/50">Loading the voices you carry…</p>
    );
  if (data.kind === "predicate-missing" || data.voices.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-white/10 px-5 py-6 text-center text-sm text-white/55">
        Nobody has delegated their voice to you yet. When someone does, it shows
        here, and you cast it on each quest while delegates vote (from the
        quest’s start + 3 days to its end − 1 day).
      </p>
    );
  }
  const row = {
    domainLabel,
    passOnPlan,
    passOn,
    publisher,
    nameOf: (a: Address) => people.of(a).name,
    named: people.named,
  };
  return (
    <ul
      aria-label="Voices you carry"
      className="grid grid-flow-dense items-start gap-3 xl:grid-cols-2"
    >
      {tree.map((node) => {
        return (
          <DelegateCard
            key={node.address}
            {...people.of(node.address)}
            memberCount={people.memberCount}
            href={`${BLOCK_EXPLORER_URL}/address/${node.address}`}
          >
            <VoiceNodeBody node={node} {...row} />
          </DelegateCard>
        );
      })}
    </ul>
  );
}
