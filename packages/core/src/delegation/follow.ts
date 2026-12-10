import type { Delegation } from "@metamask/smart-accounts-kit";
import { getDelegationHashOffchain } from "@metamask/smart-accounts-kit/utils";
import {
  isAddressEqual,
  zeroHash,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";

import { MANAGER_VERSIONS } from "../quests/resolution";
import {
  activeManager,
  type ActiveManager,
  type ActiveManagerContext,
} from "./active-manager";
import {
  deriveDelegationManager,
  type DelegationManager,
} from "./delegation-manager";
import {
  buildDelegation,
  buildRelay,
  delegationTerms,
  expiryOf,
  validAfterOf,
} from "./delegations";
import { FRAMEWORK } from "./framework";
import {
  keyAccount,
  signDelegationWithKey,
  type ManagerKey,
} from "./manager-key";
import { managerLinkHash, type DelegateLink } from "./manager-link";
import { DISABLE_CALL_GAS, isDisabled, revokeDelegation } from "./revocation";
import type { SignedDelegation } from "./signing";
import {
  floatCovers,
  HANDLE_OPS_OVERHEAD,
  PRE_VERIFICATION_GAS,
  VERIFICATION_GAS,
  type Submitter,
} from "./user-operation";

/**
 * The automatic follow (ADR 0038, amended by ADR 0039): when the app opens,
 * each live delegation or relay the user's DM signed is compared with the
 * active DM of its delegate's wallet (ADR 0036) and the delegate's live
 * manager link. On a mismatch the browser key, with no popup, disables the
 * old delegation, then signs the same one (same domain, cap, authority and
 * expiry, a fresh salt) to the active DM and its link. Publishing the new
 * delegation is the publisher's (ADR 0027), not this module's.
 *
 * The order is fixed: revoke first, sign only once the revoke succeeded, so
 * the old voice is never live beside its replacement. Nothing is ever
 * re-enabled.
 */

/**
 * The gas one follow sends: the revoke's `handleOps` as `revokeDelegation`
 * builds it (`buildHandleOpsCall`). The new signature is off chain.
 */
export const FOLLOW_GAS_PER_DELEGATION =
  VERIFICATION_GAS +
  DISABLE_CALL_GAS +
  PRE_VERIFICATION_GAS +
  HANDLE_OPS_OVERHEAD;

export type FollowContext = ActiveManagerContext & {
  client: Pick<
    PublicClient,
    | "readContract"
    | "verifyTypedData"
    | "call"
    | "estimateFeesPerGas"
    | "getBalance"
    | "getBlock"
  >;
  /** The user's live manager link: its DM signed the delegations, its hash is their authority. */
  managerLink: Delegation;
};

/** A delegation or relay the user's DM signed, and what the app knows of its delegate. */
export type FollowInput = {
  delegation: SignedDelegation;
  /** The wallet whose DM is the delegate (ADR 0041); null when the app does not know it. */
  delegateWallet: Address | null;
  /** For a relay, the delegation it hangs below (its hash is the relay's authority). */
  parent?: Delegation;
};

export type FollowPlanEntry =
  | {
      kind:
        | "up-to-date"
        /** Already disabled: nothing to follow. */
        | "disabled"
        /** Its expiry has passed on chain: a replacement would be dead too, nothing is revoked or signed. */
        | "expired"
        /** The delegate wallet is unknown, or the delegate DM is not one of its DMs v1..`MANAGER_VERSIONS`. */
        | "unknown-wallet"
        /** The delegate has several live manager links: no DM is picked, the app warns (step 4 plan, Q4). */
        | "ambiguous"
        /** The delegate has no live manager link and the delegation names another: wait for its new link (ADR 0039). */
        | "unlinked";
      delegation: SignedDelegation;
    }
  | {
      kind: "follow";
      delegation: SignedDelegation;
      /** The unsigned replacement to the active DM. */
      next: Delegation;
      /** The delegate's active DM. */
      manager: DelegationManager;
    };

export type FollowItem = Extract<FollowPlanEntry, { kind: "follow" }>;

export type FollowOutcome =
  /** Not a mismatch, or one the follow does not act on: the plan says why. */
  | { kind: "unchanged"; item: FollowPlanEntry }
  /** The old delegation is disabled and `signed` replaces it, ready for the publisher. */
  | {
      kind: "followed";
      item: FollowItem;
      revokeHash: Hex;
      signed: SignedDelegation;
    }
  | { kind: "warning"; item: FollowItem; reason: "follow-off" }
  /** The key's float cannot pay the revocations: the app shows ADR 0036's warning (ADR 0038, Consequences). */
  | {
      kind: "warning";
      item: FollowItem;
      reason: "no-float";
      need: bigint;
      have: bigint;
    }
  /** The revoke did not go through: nothing was signed. `hash` is the `handleOps` transaction's when one was sent. */
  | {
      kind: "revoke-failed";
      item: FollowItem;
      reason: string;
      message: string;
      hash?: Hex;
    };

/**
 * What the follow would do for each of `mine`, read from the chain and the
 * delegates' published manager links; nothing is signed or sent.
 * Throws for a delegation the user's DM did not sign below its manager link,
 * a relay handed in without its parent, or caveats the app never signs.
 */
export async function planFollow(
  ctx: FollowContext,
  mine: FollowInput[],
): Promise<FollowPlanEntry[]> {
  // the chain's clock, as `TimestampEnforcer` reads it; the browser's may drift
  const now = mine.some(({ delegation }) => expiryOf(delegation) !== null)
    ? (await ctx.client.getBlock({ blockTag: "latest" })).timestamp
    : null;
  const actives = new Map<string, Promise<ActiveManager>>();
  const activeOf = (wallet: Address) => {
    const key = wallet.toLowerCase();
    const known = actives.get(key);
    if (known) return known;
    const lookup = activeManager(ctx, wallet);
    actives.set(key, lookup);
    return lookup;
  };
  return Promise.all(mine.map((input) => planOne(ctx, input, now, activeOf)));
}

async function planOne(
  ctx: FollowContext,
  { delegation, delegateWallet, parent }: FollowInput,
  now: bigint | null,
  activeOf: (wallet: Address) => Promise<ActiveManager>,
): Promise<FollowPlanEntry> {
  const rebuild = rebuilderOf(ctx, delegation, parent);
  // the hash recomputed, never the `hash` field handed in
  if (await isDisabled(ctx.client, getDelegationHashOffchain(delegation)))
    return { kind: "disabled", delegation };
  // `TimestampEnforcer` allows a redemption while block.timestamp < expiresAt
  if (
    rebuild.expiresAt !== undefined &&
    now !== null &&
    now >= rebuild.expiresAt
  )
    return { kind: "expired", delegation };
  if (
    !delegateWallet ||
    !(await ownsManager(
      ctx.config.chainId,
      delegateWallet,
      delegation.delegate,
    ))
  ) {
    return { kind: "unknown-wallet", delegation };
  }

  const active = await activeOf(delegateWallet);
  const named = rebuild.terms.delegateLink.toLowerCase();
  if (active.kind === "ambiguous") return { kind: "ambiguous", delegation };
  if (active.kind === "default") {
    // no live link: up to date only for a delegate that never onboarded; else wait for its new link (ADR 0039)
    const same =
      isAddressEqual(delegation.delegate, active.manager.address) &&
      named === zeroHash;
    return { kind: same ? "up-to-date" : "unlinked", delegation };
  }
  if (
    isAddressEqual(delegation.delegate, active.manager.address) &&
    named === active.delegateLink.toLowerCase()
  ) {
    return { kind: "up-to-date", delegation };
  }
  return {
    kind: "follow",
    delegation,
    next: rebuild.to(active.manager.address, active.delegateLink),
    manager: active.manager,
  };
}

/** Whether `manager` is one of `wallet`'s DMs v1..`MANAGER_VERSIONS`. */
async function ownsManager(
  chainId: number,
  wallet: Address,
  manager: Address,
): Promise<boolean> {
  const managers = await Promise.all(
    Array.from({ length: MANAGER_VERSIONS }, (_, i) =>
      deriveDelegationManager(chainId, wallet, i + 1),
    ),
  );
  return managers.some((dm) => isAddressEqual(dm.address, manager));
}

/**
 * Checks `delegation` is one the follow can rebuild exactly, and returns how
 * to rebuild it to another DM: a delegation below the user's manager link, or
 * a relay below `parent`, with only `QuestVoteEnforcer` and an expiry.
 */
function rebuilderOf(
  ctx: FollowContext,
  delegation: Delegation,
  parent: Delegation | undefined,
) {
  const { config, managerLink } = ctx;
  if (!isAddressEqual(delegation.delegator, managerLink.delegate)) {
    throw new Error(
      `The delegation's delegator ${delegation.delegator} is not the user's delegation manager`,
    );
  }
  const terms = delegationTerms(delegation, config);
  if (!terms)
    throw new Error(
      "The delegation carries no QuestVoteEnforcer delegation terms of this deployment",
    );
  const known = [config.enforcer, FRAMEWORK.enforcers.timestamp];
  if (
    delegation.caveats.some(
      (c) => !known.some((e) => isAddressEqual(c.enforcer, e)),
    ) ||
    validAfterOf(delegation) !== null
  ) {
    throw new Error("The delegation carries caveats the follow cannot rebuild");
  }
  const expiresAt = expiryOf(delegation) ?? undefined;
  const { domainId, capPerQuest } = terms;
  const authority = delegation.authority.toLowerCase();

  let build: (manager: Address, delegateLink: DelegateLink) => Delegation;
  if (authority === managerLinkHash(managerLink).toLowerCase()) {
    build = (delegateManager, delegateLink) =>
      buildDelegation({
        config,
        managerLink,
        delegateManager,
        delegateLink,
        domainId,
        capPerQuest,
        expiresAt,
      });
  } else if (
    parent &&
    getDelegationHashOffchain(parent).toLowerCase() === authority
  ) {
    build = (nextManager, delegateLink) =>
      buildRelay({
        config,
        parent,
        carrierManager: delegation.delegator,
        nextManager,
        delegateLink,
        domainId,
        capPerQuest,
        expiresAt,
      });
  } else {
    throw new Error(
      "A relay is followed with its parent: the delegation is not below the user’s manager link",
    );
  }
  return { terms, expiresAt, to: build };
}

/**
 * Runs the plan: for each `follow` entry, revokes the old delegation (the
 * key's user operation), then, only when that succeeded, signs the
 * replacement with the key. With `enabled` off, or a float that cannot pay
 * every revoke, nothing is sent and each mismatch comes back as a warning.
 * Entries run one after another: each user operation reads the DM's nonce.
 */
export async function runFollow(
  ctx: FollowContext,
  plan: FollowPlanEntry[],
  {
    key,
    submitter,
    enabled,
  }: { key: ManagerKey; submitter: Submitter; enabled: boolean },
): Promise<FollowOutcome[]> {
  const follows = plan.filter(
    (entry): entry is FollowItem => entry.kind === "follow",
  );
  const unchanged = (item: FollowPlanEntry): FollowOutcome => ({
    kind: "unchanged",
    item,
  });
  if (!enabled)
    return plan.map((item) =>
      item.kind === "follow"
        ? { kind: "warning", item, reason: "follow-off" }
        : unchanged(item),
    );

  if (follows.length > 0) {
    const float = await floatCovers(ctx.client, {
      key: key.address,
      gas: FOLLOW_GAS_PER_DELEGATION * BigInt(follows.length),
    });
    if (!float.ok) {
      const { need, have } = float;
      return plan.map((item) =>
        item.kind === "follow"
          ? { kind: "warning", item, reason: "no-float", need, have }
          : unchanged(item),
      );
    }
  }

  const outcomes: FollowOutcome[] = [];
  for (const item of plan)
    outcomes.push(
      item.kind === "follow"
        ? await followOne(ctx, item, key, submitter)
        : unchanged(item),
    );
  return outcomes;
}

async function followOne(
  ctx: FollowContext,
  item: FollowItem,
  key: ManagerKey,
  submitter: Submitter,
): Promise<FollowOutcome> {
  const { chainId } = ctx.config;
  let revoked: Awaited<ReturnType<typeof revokeDelegation>>;
  try {
    revoked = await revokeDelegation(ctx.client, {
      chainId,
      manager: item.delegation.delegator,
      delegation: item.delegation,
      key: keyAccount(key),
      submitter,
    });
  } catch (error) {
    // the send failed or its receipt was lost: the old delegation may still be live, so nothing is signed
    return {
      kind: "revoke-failed",
      item,
      reason: "error",
      message: error instanceof Error ? error.message : String(error),
    };
  }
  if (!revoked.ok) {
    const { reason, message } = revoked;
    return {
      kind: "revoke-failed",
      item,
      reason,
      message,
      ...("hash" in revoked ? { hash: revoked.hash } : {}),
    };
  }
  const signed = await signDelegationWithKey(key, item.next, chainId);
  return { kind: "followed", item, revokeHash: revoked.hash, signed };
}
