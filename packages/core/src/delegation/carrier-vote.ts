import {
  getAddress,
  type Address,
  type Hex,
  type LocalAccount,
  type PublicClient,
} from "viem";

import {
  planDelegateVote,
  type CarriedChain,
  type DelegateVote,
} from "./delegate-vote";
import type { DelegationManager } from "./delegation-manager";
import type { DelegationWindow } from "./delegation-window";
import {
  handleOpsGas,
  readOwnLines,
  resolveManagerAccess,
  type BlockedEntry,
  type Lines,
  type OwnLines,
  type OwnVoteContext,
  type OwnVoteEntry,
  type WalletReason,
} from "./own-vote";
import { redeemThroughManager, type RedemptionResult } from "./redemption";
import type { SignedDelegation } from "./signing";
import { floatCovers, type Submitter } from "./user-operation";
import {
  buildVotesCall,
  type DepositLine,
  type RedeemCall,
  type VoiceVote,
} from "./vote";

/**
 * A carrier's vote (ADR 0059): its own voice and the voices it carries, in
 * one `redeemDelegations` its delegation manager (DM) runs through one user
 * operation. The own lines follow `planOwnVote` (a refused line blocks the
 * own part whole, ADR 0052); the carried voices follow `planDelegateVote`,
 * repeating the own lines as their split (impossible voices skipped and
 * named). When the own part cannot go through the DM, the plan keeps both
 * parts apart, so the app can send the carried voices alone once the carrier
 * chooses to (ADR 0059, Consequences).
 *
 * Order and price: the own chain runs first, then the carried chains in
 * `planDelegateVote`'s order. The own floors are read from the vault as it
 * is; the carried floors after the own deposits (`landedBefore`), so a
 * carried line on the term of an own line is floored at the shares left
 * after it, never above.
 */

/** The carrier's own part of the vote. */
export type OwnPart =
  /** Cast first in the plan's call. */
  | (Lines & { kind: "in-call" })
  /** A line the vault would refuse: nothing of the own part is sent (ADR 0052). */
  | { kind: "blocked"; blocked: BlockedEntry[] }
  /** The VA holds less than the own lines: the wallet votes them, the call carries the others. */
  | (Lines & {
      kind: "wallet";
      reason: "budget-low";
      need: bigint;
      have: bigint;
    });

/** The carried voices as `planDelegateVote` plans them; their call is the plan's. */
export type CarriedPart = Omit<DelegateVote, "call">;

export type CarrierVotePlan =
  | {
      kind: "manager";
      /**
       * What the DM sends: the own lines when `own` is `in-call`, then every
       * carried cast; null when neither part has anything to send.
       */
      call: RedeemCall | null;
      own: OwnPart;
      carried: CarriedPart;
      manager: DelegationManager;
      link: SignedDelegation;
      /** The browser key: it signs the DM's user operation and pays its gas. */
      key: LocalAccount;
      /** The carrier's VA balance before this vote. */
      budget: bigint;
    }
  /**
   * The DM cannot run the vote: the wallet votes the own lines, and the
   * carried voices, planned for the carrier to see, wait for the DM.
   */
  | {
      kind: "wallet";
      reason: Exclude<WalletReason, "float-low" | "budget-low">;
      own: OwnLines;
      carried: CarriedPart;
    }
  | {
      kind: "wallet";
      reason: "float-low";
      need: bigint;
      have: bigint;
      own: OwnLines;
      carried: CarriedPart;
    };

export type CarrierVoteInput = {
  /** The carrier's wallet: its DM is the leaf's delegate of every carried chain. */
  wallet: Address;
  questId: Hex;
  /** The entry behind each term id (`readEntryWitness`). */
  entryOf: (termId: Hex) => Hex | undefined;
  slippageBps: bigint;
  /** The carrier's own lines; their amounts are the split each carried voice repeats. */
  ownEntries: readonly OwnVoteEntry[];
  /** The quest's delegation window: carried voices only (an own vote has none, ADR 0033). */
  window: DelegationWindow;
  /** Unix seconds, ideally the latest block's. */
  now: bigint;
  carried: readonly CarriedChain[];
};

/**
 * Plans the carrier's vote: the own lines (`readOwnLines`), the DM and its
 * key, the own budget, then the carried voices read after the own deposits
 * when those are in the call, and the float for the call's gas (ADR 0046:
 * 500,000 plus 1,000,000 per chain, the own chain counted).
 */
export async function planCarrierVote(
  ctx: OwnVoteContext,
  input: CarrierVoteInput,
): Promise<CarrierVotePlan> {
  const { config, client } = ctx;
  const wallet = getAddress(input.wallet);
  const { questId, entryOf, slippageBps, ownEntries, window, now, carried } =
    input;
  const lines = await readOwnLines(ctx, {
    wallet,
    questId,
    entryOf,
    slippageBps,
    entries: ownEntries,
  });
  const planCarried = async (
    landedBefore: DepositLine[],
  ): Promise<CarriedPart> =>
    withoutCall(
      await planDelegateVote(client, {
        config,
        wallet,
        slippageBps,
        deposits: ownEntries.map((e) => ({
          termId: e.termId,
          assets: e.amount,
        })),
        questId,
        entryOf,
        window,
        now,
        carried,
        landedBefore,
      }),
    );

  const access = await resolveManagerAccess(ctx, wallet);
  if (access.kind === "wallet") {
    return {
      kind: "wallet",
      reason: access.reason,
      own: lines,
      carried: await planCarried([]),
    };
  }
  const { manager, link, key } = access;

  const budget = await client.getBalance({ address: link.delegator });
  const own: OwnPart =
    lines.kind === "blocked"
      ? lines
      : budget < lines.total
        ? {
            ...lines,
            kind: "wallet",
            reason: "budget-low",
            need: lines.total,
            have: budget,
          }
        : { ...lines, kind: "in-call" };
  const ownDeposits = own.kind === "in-call" ? own.deposits : [];
  const rest = await planCarried(ownDeposits);

  const voices: VoiceVote[] = [
    ...(ownDeposits.length > 0
      ? [{ chain: [link], wallet, deposits: ownDeposits }]
      : []),
    ...rest.casts.map((c) => ({
      chain: c.chain,
      wallet: c.owner,
      deposits: c.deposits,
    })),
  ];
  const call =
    voices.length === 0
      ? null
      : buildVotesCall({
          multivault: config.multivault,
          curveId: rest.curveId,
          voices,
          // carried casts exist only inside a scheduled, open window; an own vote alone needs no witness (ADR 0033)
          quest:
            rest.casts.length > 0 && window.kind === "scheduled"
              ? {
                  config,
                  questId,
                  entryOf,
                  startsOn: window.startsOn,
                  endsOn: window.endsOn,
                }
              : { config, questId, entryOf },
        });
  if (call) {
    const float = await floatCovers(client, {
      key: key.address,
      gas: await handleOpsGas(client, config.chainId, call, key.address),
    });
    if (!float.ok)
      return {
        kind: "wallet",
        reason: "float-low",
        need: float.need,
        have: float.have,
        own: lines,
        carried: rest,
      };
  }
  return {
    kind: "manager",
    call,
    own,
    carried: rest,
    manager,
    link,
    key,
    budget,
  };
}

/**
 * Casts a `manager` plan's call: simulated from the DM, then the DM's user
 * operation the key signs and `submitter` sends. A refused simulation
 * returns its decoded reason and sends nothing.
 */
export function castCarrierVote(
  client: Pick<PublicClient, "call" | "readContract" | "getBalance">,
  {
    chainId,
    plan,
    submitter,
  }: {
    chainId: number;
    plan: CarrierVotePlan & { kind: "manager"; call: RedeemCall };
    submitter: Submitter;
  },
): Promise<RedemptionResult> {
  return redeemThroughManager(client, {
    chainId,
    call: plan.call,
    key: plan.key,
    submitter,
  });
}

/** The carried plan without its call: the carrier's call holds its casts. */
const withoutCall = ({
  curveId,
  casts,
  notCast,
  dropped,
}: DelegateVote): CarriedPart => ({ curveId, casts, notCast, dropped });
