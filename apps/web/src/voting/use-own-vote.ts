import { useCallback } from "react";

import {
  castCarrierVote,
  planCarrierVote,
  type CarrierVotePlan,
} from "@intuition-box/core/delegation/carrier-vote";
import {
  readDelegationWindow,
  windowStatus,
} from "@intuition-box/core/delegation/delegation-window";
import { loadManagerKey } from "@intuition-box/core/delegation/manager-key-store";
import {
  castOwnVote,
  planOwnVote,
  type BlockedEntry,
  type OwnVoteContext,
  type OwnVoteEntry,
  type OwnVotePlan,
  type WalletReason,
} from "@intuition-box/core/delegation/own-vote";
import { findCarriedThroughManager } from "@intuition-box/core/delegation/published-delegations";
import { readEntryWitness } from "@intuition-box/core/delegation/quest-vote-enforcer";
import type { RedemptionResult } from "@intuition-box/core/delegation/redemption";
import type { RedeemCall } from "@intuition-box/core/delegation/vote";
import { META } from "@intuition-box/core/quests/constants";
import {
  scheduleWitnessCandidates,
  type ScheduleTriple,
} from "@intuition-box/core/quests/schedule";
import { isAddressEqual, type Hex } from "viem";

import {
  DELEGATION_CHAIN_ID,
  useDelegationEnv,
  type TxProgress,
} from "@/delegation/use-delegation-env";
import { DEFAULT_SLIPPAGE_BPS } from "@/intuition/multivault";
import { QUEST_ADMINS } from "@/lib/constants";

/**
 * The owner's vote through its delegation account (spec/plan/delegation-account.md
 * "Vote", ADRs 0033, 0052, 0059, 0061, 0070, 0072): the browser key casts it
 * with no popup. When the wallet carries voices on the quest and its
 * delegation window is open, the same operation casts them (the carrier
 * vote). A key too low on gas asks for a top-up first; any other reason the
 * key cannot vote hands the vote to the wallet with one line saying why; a
 * line the vault would refuse blocks the own part whole.
 */

/** Why the wallet signs the vote instead of the key, in one line (ADR 0070). */
export const WALLET_REASON: Record<
  Exclude<WalletReason, "float-low">,
  string
> = {
  "no-manager-link": "Your account is not set up: your wallet signs this vote",
  "link-disabled": "You revoked everything: your wallet signs this vote",
  "ambiguous-manager-link":
    "Two manager links name your wallet: your wallet signs this vote",
  "no-key":
    "This browser keeps no key for your wallet: your wallet signs this vote",
  "key-not-signer":
    "This browser’s key no longer signs for your account: your wallet signs this vote",
  "budget-low":
    "Your voting account holds less than this vote: your wallet signs it",
};

/** What the vote's deposit step does. */
export type OwnVotePrep =
  /** The key casts `call`: the own lines, and the carried voices when there are any. */
  | {
      kind: "key";
      cast: () => Promise<RedemptionResult>;
      /** The own lines the wallet still deposits itself (a carrier whose own part the budget cannot pay, ADR 0061); null when none. */
      walletReason: string | null;
      /** How many carried voices the operation casts. */
      carried: number;
    }
  /** The key holds too little gas: top it up (one popup), then prepare again. */
  | { kind: "top-up"; need: bigint; have: bigint }
  /** The wallet deposits the lines itself. */
  | { kind: "wallet"; reason: string }
  /** A line the vault would refuse: nothing is sent (ADR 0052). */
  | { kind: "blocked"; blocked: BlockedEntry[]; carriedWait: boolean };

/** What a planned vote needs to cast itself: the chain's client and the key that signs. */
interface Caster {
  client: Parameters<typeof castOwnVote>[0];
  submitter: () => Promise<Parameters<typeof castOwnVote>[1]["submitter"]>;
}

function fromOwnPlan(plan: OwnVotePlan, caster: Caster): OwnVotePrep {
  if (plan.kind === "blocked")
    return { kind: "blocked", blocked: plan.blocked, carriedWait: false };
  if (plan.kind === "wallet") {
    if (plan.reason === "float-low")
      return { kind: "top-up", need: plan.need, have: plan.have };
    return { kind: "wallet", reason: WALLET_REASON[plan.reason] };
  }
  return {
    kind: "key",
    carried: 0,
    walletReason: null,
    cast: async () =>
      castOwnVote(caster.client, {
        chainId: DELEGATION_CHAIN_ID,
        plan,
        submitter: await caster.submitter(),
      }),
  };
}

function fromCarrierPlan(plan: CarrierVotePlan, caster: Caster): OwnVotePrep {
  if (plan.kind === "wallet") {
    if (plan.reason === "float-low")
      return { kind: "top-up", need: plan.need, have: plan.have };
    if (plan.own.kind === "blocked")
      return {
        kind: "blocked",
        blocked: plan.own.blocked,
        carriedWait: true,
      };
    return { kind: "wallet", reason: WALLET_REASON[plan.reason] };
  }
  // a blocked own part holds back the carried voices until the carrier chooses (ADR 0059)
  if (plan.own.kind === "blocked")
    return { kind: "blocked", blocked: plan.own.blocked, carriedWait: true };
  const call = plan.call;
  if (!call) return { kind: "wallet", reason: WALLET_REASON["budget-low"] };
  const ready: CarrierVotePlan & { kind: "manager"; call: RedeemCall } = {
    ...plan,
    call,
  };
  return {
    kind: "key",
    carried: plan.carried.casts.length,
    walletReason:
      plan.own.kind === "wallet" ? WALLET_REASON["budget-low"] : null,
    cast: async () =>
      castCarrierVote(caster.client, {
        chainId: DELEGATION_CHAIN_ID,
        plan: ready,
        submitter: await caster.submitter(),
      }),
  };
}

export function useOwnVote({
  questId,
  meta,
}: {
  questId: Hex | undefined;
  meta: ScheduleTriple[] | null | undefined;
}) {
  const {
    wallet,
    client,
    deployment,
    keys,
    published,
    managerLinks,
    keySubmitter,
    send,
  } = useDelegationEnv();

  /** The key that signs and sends: this browser's, as the plan read it. */
  const submitter = useCallback(async () => {
    if (!wallet) throw new Error("Connect a wallet first");
    const key = await loadManagerKey(DELEGATION_CHAIN_ID, wallet, keys);
    if (!key) throw new Error("This browser keeps no key for your wallet");
    return keySubmitter(key);
  }, [wallet, keys, keySubmitter]);

  /** Plans the deposits `entries` and says how they go: through the key, a top-up first, the wallet, or not at all. */
  const prepare = useCallback(
    async (entries: OwnVoteEntry[]): Promise<OwnVotePrep> => {
      if (!wallet || !client || !questId || deployment.kind !== "deployed")
        throw new Error("Connect a wallet first");
      const config = deployment.config;
      const ctx: OwnVoteContext = {
        config,
        client,
        links: await managerLinks(),
        storage: keys,
      };
      const witness = await readEntryWitness(client, {
        multivault: config.multivault,
        termIds: entries.map((e) => e.termId),
      });
      if (witness.kind !== "ok")
        throw new Error("These lines are not entries of one quest");
      const base = {
        wallet,
        questId,
        entryOf: witness.entryOf,
        slippageBps: DEFAULT_SLIPPAGE_BPS,
      };

      const carrier = await carrierInput();
      if (!carrier)
        return fromOwnPlan(await planOwnVote(ctx, { ...base, entries }), {
          client,
          submitter,
        });
      return fromCarrierPlan(
        await planCarrierVote(ctx, {
          ...base,
          ownEntries: entries,
          ...carrier,
        }),
        { client, submitter },
      );

      /** The carried chains and the open window, or null when the wallet carries nothing it can cast here now. */
      async function carrierInput() {
        if (!wallet || !client || !questId || deployment.kind !== "deployed")
          return null;
        const reads = await published();
        if (reads.kind !== "found") return null;
        const carried = (
          await findCarriedThroughManager(reads.ctx, wallet)
        ).flatMap((p) =>
          p.usable && !isAddressEqual(p.owner, wallet)
            ? [{ chain: p.chain, owner: p.owner }]
            : [],
        );
        if (carried.length === 0) return null;
        const candidates = scheduleWitnessCandidates(meta, {
          admins: QUEST_ADMINS,
          startsOn: META.startsOn,
          endsOn: META.endsOn,
        });
        const [window, block] = await Promise.all([
          readDelegationWindow(client, { config, questId, candidates }),
          client.getBlock(),
        ]);
        if (windowStatus(window, block.timestamp) !== "open") return null;
        return { window, now: block.timestamp, carried };
      }
    },
    [
      wallet,
      client,
      questId,
      deployment,
      keys,
      managerLinks,
      published,
      meta,
      submitter,
    ],
  );

  /** Sends `amount` from the wallet to this browser's key for its gas: one popup (ADR 0072). */
  const topUpKey = useCallback(
    async (amount: bigint, on?: TxProgress): Promise<Hex> => {
      if (!wallet) throw new Error("Connect a wallet first");
      if (amount <= 0n) throw new Error("Enter an amount above 0.");
      const key = await loadManagerKey(DELEGATION_CHAIN_ID, wallet, keys);
      if (!key) throw new Error("This browser keeps no key for your wallet");
      return (await send({ to: key.address, value: amount }, on)).hash;
    },
    [wallet, keys, send],
  );

  return { prepare, topUpKey };
}

/** A key operation's outcome as one line: its hash, or why it failed. */
export function castOutcome(
  result: RedemptionResult,
): { ok: true; hash: Hex } | { ok: false; message: string } {
  if (result.ok && result.hash) return { ok: true, hash: result.hash };
  return {
    ok: false,
    message: result.ok ? "The operation was not sent" : result.message,
  };
}
