import { useCallback, useState } from "react";

import {
  planDelegateVote,
  type CounterStake,
  type DelegateVote,
  type NotCastReason,
} from "@intuition-box/core/delegation/delegate-vote";
import {
  readDelegationWindow,
  windowStatus,
  type WindowStatus,
} from "@intuition-box/core/delegation/delegation-window";
import { keyAccount } from "@intuition-box/core/delegation/manager-key";
import { loadManagerKey } from "@intuition-box/core/delegation/manager-key-store";
import { readOwnSplit } from "@intuition-box/core/delegation/own-split";
import { findCarriedThroughManager } from "@intuition-box/core/delegation/published-delegations";
import { readEntryWitness } from "@intuition-box/core/delegation/quest-vote-enforcer";
import { redeemThroughManager } from "@intuition-box/core/delegation/redemption";
import {
  floatCovers,
  PRE_VERIFICATION_GAS,
  VERIFICATION_GAS,
} from "@intuition-box/core/delegation/user-operation";
import {
  chainCap,
  stakeOf,
  type DepositLine,
} from "@intuition-box/core/delegation/vote";
import { multivaultV2Abi } from "@intuition-box/core/intuition/abi";
import { META } from "@intuition-box/core/quests/constants";
import {
  scheduleWitnessCandidates,
  type ScheduleTriple,
} from "@intuition-box/core/quests/schedule";
import { getDelegationHashOffchain } from "@metamask/smart-accounts-kit/utils";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { formatEther, isAddressEqual, type Address, type Hex } from "viem";

import { refreshAfterTx } from "@/intuition/indexer";
import { DEFAULT_SLIPPAGE_BPS } from "@/intuition/multivault";
import { QUEST_ADMINS } from "@/lib/constants";

import {
  DELEGATION_CHAIN_ID,
  DELEGATION_KEY,
  DELEGATION_QUERY,
  useDelegationEnv,
} from "./use-delegation-env";

/**
 * The delegate's vote for the voices it carries on one quest
 * (spec/plan/delegate-phase.md, ADRs 0013, 0015): in the delegation window,
 * every voice it carries, the amounts its own split gives each, and the
 * voices left out with their reason; then one `redeemDelegations` for all.
 * Revoked, expired and out-of-domain voices are not shown at all.
 */

/** The reasons a delegate sees; every other one hides the voice. */
const SHOWN = [
  "empty-balance",
  "holds-other-side",
  "below-minimum",
  "used",
  "shares-a-delegation",
  "no-split",
  "not-approved",
] as const;
export type ShownReason = (typeof SHOWN)[number];
// widened to string[] only to call includes: the guard narrows the result back
const isShown = (reason: NotCastReason): reason is ShownReason =>
  (SHOWN as readonly string[]).includes(reason);

export type VoiceOutcome =
  | {
      kind: "cast";
      deposits: DepositLine[];
      scaled: boolean;
      dropped: CounterStake[];
    }
  | { kind: "skipped"; reason: Exclude<ShownReason, "below-minimum"> }
  /** `minDeposit`: the vault's minimum, read live, that a line falls under (ADR 0026). */
  | { kind: "skipped"; reason: "below-minimum"; minDeposit: bigint };

export type DelegateVoice = {
  hash: Hex;
  owner: Address;
  cap: bigint;
  budget: bigint;
  outcome: VoiceOutcome;
};

export type DelegateVoteState =
  | { kind: "predicate-missing" }
  /** The wallet carries no voice. */
  | { kind: "none" }
  | {
      kind: "closed";
      status: Exclude<WindowStatus, "open">;
      opensAt: bigint | null;
    }
  | {
      kind: "open";
      closesAt: bigint;
      voices: DelegateVoice[];
      plan: DelegateVote;
      hasSplit: boolean;
    };

export type CastResult = {
  hash: Hex;
  casts: Array<{ owner: Address; amount: bigint }>;
};

export function useDelegateVote({
  questId,
  meta,
  terms,
  positionsKey,
}: {
  questId: Hex | undefined;
  /** The quest atom's outgoing triples with the admins' positions: the schedule witnesses' candidates. */
  meta: ScheduleTriple[] | null | undefined;
  /** Every term of the quest's entries, FOR and AGAINST: where the delegate's own split is read. */
  terms: Hex[];
  /** Changes when the delegate's own positions change, so the plan follows its vote. */
  positionsKey: string;
}) {
  const {
    wallet,
    client,
    deployment,
    published,
    keys,
    ready,
    keySubmitter,
    refresh,
  } = useDelegationEnv();
  const queryClient = useQueryClient();
  const [lastCast, setLastCast] = useState<CastResult | null>(null);

  const query = useQuery({
    queryKey: [
      ...DELEGATION_KEY,
      "delegate-vote",
      wallet ?? null,
      questId ?? null,
      positionsKey,
    ],
    queryFn: async (): Promise<DelegateVoteState> => {
      if (!wallet || !client || !questId || deployment.kind !== "deployed")
        throw new Error("Connect a wallet first");
      const config = deployment.config;
      const reads = await published();
      if (reads.kind === "predicate-missing")
        return { kind: "predicate-missing" };
      // the voices published to the wallet through the delegation account (payload version 2, ADR 0047)
      const carried = (
        await findCarriedThroughManager(reads.ctx, wallet)
      ).flatMap((p) =>
        p.usable && !isAddressEqual(p.owner, wallet)
          ? [{ chain: p.chain, owner: p.owner }]
          : [],
      );
      if (carried.length === 0) return { kind: "none" };

      const candidates = scheduleWitnessCandidates(meta, {
        admins: QUEST_ADMINS,
        startsOn: META.startsOn,
        endsOn: META.endsOn,
      });
      const [window, block] = await Promise.all([
        readDelegationWindow(client, { config, questId, candidates }),
        client.getBlock(),
      ]);
      const now = block.timestamp;
      const status = windowStatus(window, now);
      if (status !== "open" || window.kind !== "scheduled") {
        return {
          kind: "closed",
          status: status === "open" ? "unscheduled" : status,
          opensAt: window.kind === "scheduled" ? window.opensAt : null,
        };
      }

      const { defaultCurveId: curveId } = await client.readContract({
        address: config.multivault,
        abi: multivaultV2Abi,
        functionName: "getBondingCurveConfig",
      });
      const own = await readOwnSplit(client, {
        multivault: config.multivault,
        wallet,
        curveId,
        terms,
      });
      const witness =
        own.length > 0
          ? await readEntryWitness(client, {
              multivault: config.multivault,
              termIds: own.map((l) => l.termId),
            })
          : null;
      const entryOf =
        witness?.kind === "ok" ? witness.entryOf : () => undefined;
      const deposits = own.filter((line) => entryOf(line.termId));
      const plan = await planDelegateVote(client, {
        config,
        wallet,
        slippageBps: DEFAULT_SLIPPAGE_BPS,
        deposits,
        questId,
        entryOf,
        window,
        now,
        carried,
      });

      const budgets = await Promise.all(
        carried.map((c) =>
          client.getBalance({ address: c.chain[c.chain.length - 1].delegator }),
        ),
      );
      const voices = carried.flatMap((c, i): DelegateVoice[] => {
        const hash = getDelegationHashOffchain(c.chain[0]);
        const base = {
          hash,
          owner: c.owner,
          cap: chainCap(c.chain, config) ?? 0n,
          budget: budgets[i],
        };
        const cast = plan.casts.find(
          (p) =>
            getDelegationHashOffchain(p.chain[0]).toLowerCase() ===
            hash.toLowerCase(),
        );
        if (cast) {
          const dropped = plan.dropped.filter((d) =>
            isAddressEqual(d.owner, c.owner),
          );
          return [
            {
              ...base,
              outcome: {
                kind: "cast",
                deposits: cast.deposits,
                scaled: cast.scaled,
                dropped,
              },
            },
          ];
        }
        const skipped = plan.notCast.find(
          (n) => n.delegationHash.toLowerCase() === hash.toLowerCase(),
        );
        if (!skipped) return [];
        if (skipped.reason === "below-minimum") {
          return [
            {
              ...base,
              outcome: {
                kind: "skipped",
                reason: "below-minimum",
                minDeposit: skipped.minDeposit,
              },
            },
          ];
        }
        const { reason } = skipped;
        return isShown(reason)
          ? [{ ...base, outcome: { kind: "skipped", reason } }]
          : [];
      });
      if (voices.length === 0) return { kind: "none" };
      return {
        kind: "open",
        closesAt: window.closesAt,
        voices,
        plan,
        hasSplit: deposits.length > 0,
      };
    },
    enabled:
      !!wallet && !!client && !!questId && deployment.kind === "deployed",
    ...DELEGATION_QUERY,
  });

  /**
   * One `redeemDelegations` for every usable voice, run by the wallet's DA:
   * this browser's key signs the user operation and sends it, no popup
   * (spec/plan/delegation-account.md "Votes"). Simulated first: a revert
   * names its cause. A key short of gas sends nothing and says so.
   */
  const cast = useCallback(async () => {
    const state = query.data;
    if (state?.kind !== "open" || !state.plan.call)
      throw new Error("No voice to cast right now.");
    const { call } = state.plan;
    const { wallet: owner, client: c } = await ready();
    const key = await loadManagerKey(DELEGATION_CHAIN_ID, owner, keys);
    if (!key)
      throw new Error(
        "This browser can’t sign for you yet: add it on your Browser account card, then cast.",
      );
    const float = await floatCovers(c, {
      key: key.address,
      gas: VERIFICATION_GAS + PRE_VERIFICATION_GAS + call.callGasLimit,
    });
    if (!float.ok) {
      throw new Error(
        `Browser key low on gas: it holds ${formatEther(float.have)}, the cast needs ${formatEther(float.need)}. Top it up on your profile, then cast.`,
      );
    }
    const result = await redeemThroughManager(c, {
      chainId: DELEGATION_CHAIN_ID,
      call,
      key: keyAccount(key),
      submitter: keySubmitter(key),
    });
    if (!result.ok) throw new Error(result.message);
    const { hash } = result;
    setLastCast({
      hash,
      casts: state.plan.casts.map((c) => ({
        owner: c.owner,
        amount: stakeOf(c.deposits),
      })),
    });
    await refreshAfterTx(queryClient, [hash]);
    await refresh();
  }, [query.data, ready, keys, keySubmitter, queryClient, refresh]);

  return {
    data: query.data,
    isLoading: query.isLoading,
    error: query.error,
    cast,
    lastCast,
  };
}
