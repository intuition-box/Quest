import {
  getAddress,
  type Address,
  type Hex,
  type LocalAccount,
  type PublicClient,
} from "viem";

import { multivaultV2Abi } from "../intuition/abi";
import { activeManager, type ManagerLinkReader } from "./active-manager";
import {
  readCounterStakes,
  readSides,
  type CounterStake,
} from "./counter-stake";
import { readManagerState, type DelegationAccount } from "./delegation-account";
import { keyAccount } from "./manager-key";
import { loadManagerKey, type KeyStorage } from "./manager-key-store";
import { delegateLinkOf, isManagerLinkLive } from "./manager-link";
import type { QuestVoteEnforcerConfig } from "./quest-vote-enforcer";
import { redeemThroughManager, type RedemptionResult } from "./redemption";
import type { SignedDelegation } from "./signing";
import {
  buildHandleOpsCall,
  buildUserOp,
  floatCovers,
  type Submitter,
} from "./user-operation";
import {
  buildVotesCall,
  stakeOf,
  type DepositLine,
  type RedeemCall,
} from "./vote";

/**
 * The owner's own vote (spec/plan/delegation-account.md "Vote", ADR 0033):
 * the browser key has the owner's delegation account (DA) redeem the delegation account
 * link alone, and the voting account (VA) deposits for the wallet. No popup,
 * paid from the budget, no window and no cap. With no usable key the plan
 * says why and the app votes from the wallet directly, as before (spec
 * "Fallback").
 */

/** One line the owner votes: `amount` wei on `termId`, the `side` of its entry that term is. */
export type OwnVoteEntry = {
  termId: Hex;
  side: "for" | "against";
  amount: bigint;
};

/** Why the DA cannot cast this vote, so the wallet casts it. */
export type WalletReason =
  /** The wallet has never signed a manager link (not onboarded). */
  | "no-manager-link"
  /** Its manager link was disabled ("revoke everything") and no new one signed. */
  | "link-disabled"
  /** Two live manager links: no DA is picked until the tie rule is settled (step 4 plan, Q4). */
  | "ambiguous-manager-link"
  /** This browser keeps no key for the wallet (new device, cleared storage). */
  | "no-key"
  /** The key this browser keeps does not sign for the DA (removed, replaced, or the DA is not deployed). */
  | "key-not-signer"
  /** The key holds too little TRUST to pay the user operation's gas. */
  | "float-low"
  /** The VA holds less than the vote stakes. */
  | "budget-low";

/** A line neither path can cast: the MultiVault would refuse the whole batch. */
export type BlockedEntry =
  /** The wallet holds the other side of the entry (`MultiVault_HasCounterStake`, ADR 0013). */
  | { termId: Hex; reason: "holds-other-side"; stake: CounterStake }
  /** The amount is under the vault's minimum deposit, read live. */
  | { termId: Hex; reason: "below-minimum"; minDeposit: bigint };

/** What both paths share: the lines with their slippage floor, on the vault's default curve. */
export type Lines = { curveId: bigint; deposits: DepositLine[]; total: bigint };

/** The lines of an own vote ready to cast, or the lines the vault would refuse (ADR 0052). */
export type OwnLines =
  | (Lines & { kind: "lines" })
  | { kind: "blocked"; blocked: BlockedEntry[] };

/** The owner's DA, its manager link and the browser key that signs for it, or why the wallet votes instead. */
export type ManagerAccess =
  | {
      kind: "manager";
      manager: DelegationAccount;
      link: SignedDelegation;
      key: LocalAccount;
    }
  | {
      kind: "wallet";
      reason: Exclude<WalletReason, "float-low" | "budget-low">;
    };

export type OwnVotePlan =
  | (Lines & {
      kind: "manager";
      call: RedeemCall;
      manager: DelegationAccount;
      link: SignedDelegation;
      /** The browser key: it signs the DA's user operation and pays its gas. */
      key: LocalAccount;
      /** The VA's balance before this vote. */
      budget: bigint;
    })
  | (Lines & {
      kind: "wallet";
      reason: Exclude<WalletReason, "float-low" | "budget-low">;
    })
  | (Lines & {
      kind: "wallet";
      reason: "float-low" | "budget-low";
      need: bigint;
      have: bigint;
    })
  | { kind: "blocked"; blocked: BlockedEntry[] };

export type OwnVoteContext = {
  config: QuestVoteEnforcerConfig;
  client: Pick<
    PublicClient,
    | "readContract"
    | "verifyTypedData"
    | "getBalance"
    | "getCode"
    | "estimateFeesPerGas"
  >;
  links: ManagerLinkReader;
  /** Where this browser keeps its key; IndexedDB when left out. */
  storage?: KeyStorage;
};

export type OwnVoteInput = {
  wallet: Address;
  questId: Hex;
  /** The entry behind each term id (`readEntryWitness`). */
  entryOf: (termId: Hex) => Hex | undefined;
  slippageBps: bigint;
  entries: readonly OwnVoteEntry[];
};

/**
 * Plans the owner's vote: `blocked` when a line cannot be cast on any path,
 * else `manager` when the DA can cast it, else `wallet` with the first reason
 * it cannot. Every outcome but `blocked` carries the deposits, so the
 * fallback votes the same lines from the wallet.
 */
export async function planOwnVote(
  ctx: OwnVoteContext,
  input: OwnVoteInput,
): Promise<OwnVotePlan> {
  const { config, client } = ctx;
  const wallet = getAddress(input.wallet);
  const lines = await readOwnLines(ctx, { ...input, wallet });
  if (lines.kind === "blocked") return lines;

  const access = await resolveManagerAccess(ctx, wallet);
  if (access.kind === "wallet")
    return { ...lines, kind: "wallet", reason: access.reason };
  const { manager, link, key } = access;

  const budget = await client.getBalance({ address: link.delegator });
  if (budget < lines.total)
    return {
      ...lines,
      kind: "wallet",
      reason: "budget-low",
      need: lines.total,
      have: budget,
    };

  const call = buildVotesCall({
    multivault: config.multivault,
    curveId: lines.curveId,
    voices: [{ chain: [link], wallet, deposits: lines.deposits }],
    // an own vote: the enforcer checks no window, so no schedule witness is given (ADR 0033)
    quest: { config, questId: input.questId, entryOf: input.entryOf },
  });
  const float = await floatCovers(client, {
    key: key.address,
    gas: await handleOpsGas(client, config.chainId, call, key.address),
  });
  if (!float.ok)
    return {
      ...lines,
      kind: "wallet",
      reason: "float-low",
      need: float.need,
      have: float.have,
    };

  return { ...lines, kind: "manager", call, manager, link, key, budget };
}

/**
 * The wallet's active DA, its manager link and this browser's key for it, or
 * the first reason the DA cannot cast: the manager link (missing, disabled,
 * ambiguous), then the key (none kept, or not a signer of the DA).
 */
export async function resolveManagerAccess(
  ctx: OwnVoteContext,
  wallet: Address,
): Promise<ManagerAccess> {
  const active = await activeManager(ctx, wallet);
  if (active.kind === "ambiguous")
    return { kind: "wallet", reason: "ambiguous-manager-link" };
  if (active.kind === "default") {
    return {
      kind: "wallet",
      reason: (await hasDisabledLink(ctx, wallet))
        ? "link-disabled"
        : "no-manager-link",
    };
  }
  const stored = await loadManagerKey(ctx.config.chainId, wallet, ctx.storage);
  if (!stored) return { kind: "wallet", reason: "no-key" };
  const { keyIsSigner } = await readManagerState(ctx.client, {
    dm: active.manager.address,
    wallet,
    key: stored.address,
  });
  if (!keyIsSigner) return { kind: "wallet", reason: "key-not-signer" };
  return {
    kind: "manager",
    manager: active.manager,
    link: active.link,
    key: keyAccount(stored),
  };
}

/**
 * Casts a `manager` plan: simulated from the DA, then the DA's user operation
 * the key signs and `submitter` (the key, `keySubmitter`) sends. A refused
 * simulation returns its decoded reason and sends nothing.
 */
export function castOwnVote(
  client: Pick<PublicClient, "call" | "readContract" | "getBalance">,
  {
    chainId,
    plan,
    submitter,
  }: {
    chainId: number;
    plan: OwnVotePlan & { kind: "manager" };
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

/**
 * The lines with their floor, read as the first deposits of their call, or
 * the lines the vault would refuse.
 */
export async function readOwnLines(
  { config, client }: OwnVoteContext,
  { wallet, questId, entryOf, slippageBps, entries }: OwnVoteInput,
): Promise<OwnLines> {
  if (entries.length === 0) throw new Error("Nothing to vote");
  const terms = entries.map((e) => e.termId.toLowerCase());
  if (new Set(terms).size !== terms.length)
    throw new Error(
      "One line per term: each preview reads the vault before the batch",
    );
  if (entries.some((e) => e.amount <= 0n))
    throw new Error("Every line stakes more than zero");

  const vault = { address: config.multivault, abi: multivaultV2Abi } as const;
  const [{ defaultCurveId: curveId }, { minDeposit }] = await Promise.all([
    client.readContract({ ...vault, functionName: "getBondingCurveConfig" }),
    client.readContract({ ...vault, functionName: "getGeneralConfig" }),
  ]);
  const termIds = entries.map((e) => e.termId);
  const sides = await readSides(client, { config, questId, entryOf, termIds });
  for (const entry of entries) {
    const side = sides.get(entry.termId.toLowerCase());
    // `holds` is the side that would block this term: the opposite of the term's own side
    if (side && side.holds === entry.side)
      throw new Error(
        `Term ${entry.termId} is the ${side.holds === "for" ? "against" : "for"} side of its entry`,
      );
  }
  const stakes = await readCounterStakes(client, {
    multivault: config.multivault,
    curveId,
    sides,
    owner: wallet,
    terms: termIds,
  });

  const blocked: BlockedEntry[] = entries.flatMap((entry): BlockedEntry[] => {
    const stake = stakes.find(
      (s) => s.termId.toLowerCase() === entry.termId.toLowerCase(),
    );
    if (stake)
      return [{ termId: entry.termId, reason: "holds-other-side", stake }];
    return entry.amount < minDeposit
      ? [{ termId: entry.termId, reason: "below-minimum", minDeposit }]
      : [];
  });
  if (blocked.length > 0) return { kind: "blocked", blocked };

  const floor = (shares: bigint) =>
    (shares * (10_000n - slippageBps)) / 10_000n;
  const deposits = await Promise.all(
    entries.map(async ({ termId, amount }) => {
      const [shares] = await client.readContract({
        ...vault,
        functionName: "previewDeposit",
        args: [termId, curveId, amount],
      });
      return { termId, assets: amount, minShares: floor(shares) };
    }),
  );
  return { kind: "lines", curveId, deposits, total: stakeOf(deposits) };
}

/**
 * Whether one of the wallet's manager links was disabled. Only its voting
 * account can disable it (`disableDelegation` from the delegator), so a
 * disabled link of the right shape is the wallet's revocation, signed or not.
 */
async function hasDisabledLink(
  { config, client, links }: OwnVoteContext,
  wallet: Address,
): Promise<boolean> {
  const candidates = await links.managerLinksOf(wallet);
  const checked = await Promise.all(
    candidates.map(async (link) => {
      const shape = await delegateLinkOf(config, wallet, link);
      return shape.ok && !(await isManagerLinkLive(client, shape.delegateLink));
    }),
  );
  return checked.some(Boolean);
}

/** A 65-byte stand-in: the `handleOps` gas depends on the operation's limits, not on its signature. */
const UNSIGNED: Hex = `0x${"00".repeat(65)}`;

/** The gas of the `handleOps` transaction the key will send for `call`, as `runUserOp` sends it. */
export async function handleOpsGas(
  client: Pick<PublicClient, "readContract">,
  chainId: number,
  call: RedeemCall,
  key: Address,
): Promise<bigint> {
  const op = await buildUserOp(client, {
    chainId,
    sender: call.redeemer,
    callData: call.data,
    callGasLimit: call.callGasLimit,
  });
  return buildHandleOpsCall({ ...op, signature: UNSIGNED }, key).gas;
}
