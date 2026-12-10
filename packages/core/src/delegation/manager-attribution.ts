import { isAddressEqual, type Address } from "viem";

import { deriveDelegationManager } from "./delegation-manager";

/**
 * Which wallet stands behind a delegation manager (spec/plan/delegation-manager.md,
 * "Reading and attribution"): a redemption names a DM as its redeemer, and a
 * DM maps to its wallet by recomputing the DM addresses of candidate wallets.
 * Shared by the resolution script and the app's vote readers.
 */

/**
 * The DM versions readers recompute for each wallet (ADR 0044). A wallet moves
 * to v`n+1` only after a browser key took its DM over (ADR 0036), so a handful
 * of versions covers every wallet; a cast redeemed by a DM past this bound is
 * not dropped, it stays attributed to the DM's own address.
 */
export const MANAGER_VERSIONS = 5;

/** A delegation manager and the wallet it belongs to. */
export type ManagerOf = { wallet: Address; manager: Address };

/** The DMs v1..`versions` of each wallet. */
export async function deriveManagers(
  chainId: number,
  wallets: readonly Address[],
  versions = MANAGER_VERSIONS,
): Promise<ManagerOf[]> {
  const all = wallets.flatMap((wallet) =>
    Array.from({ length: versions }, (_, i) =>
      deriveDelegationManager(chainId, wallet, i + 1).then((dm) => ({
        wallet,
        manager: dm.address,
      })),
    ),
  );
  return Promise.all(all);
}

/** The wallet whose DM `redeemer` is, or undefined when no candidate wallet owns it. */
export function walletOfManager(
  managers: readonly ManagerOf[],
  redeemer: Address,
): Address | undefined {
  return managers.find((m) => isAddressEqual(m.manager, redeemer))?.wallet;
}

/** Whom a redemption is credited to: the wallet behind the DM, else the DM's own address (ADR 0044). */
export function creditedRedeemer(
  managers: readonly ManagerOf[],
  redeemer: Address,
): Address {
  return walletOfManager(managers, redeemer) ?? redeemer;
}
