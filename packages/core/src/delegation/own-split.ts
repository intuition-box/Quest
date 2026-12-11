import type { Address, Hex, PublicClient } from "viem";

import { multivaultV2Abi } from "../intuition/abi";
import type { SplitLine } from "./delegate-vote";

/**
 * The delegate's own split on a quest (spec/plan/delegate-phase.md "Flow" 3,
 * ADR 0013): every position its wallet holds on the quest's terms, FOR or
 * AGAINST, valued at the vault's current price on the default curve. The
 * carried voices repeat it, scaled to each cap and balance.
 */
export async function readOwnSplit(
  client: Pick<PublicClient, "readContract">,
  {
    multivault,
    wallet,
    curveId,
    terms,
  }: {
    multivault: Address;
    wallet: Address;
    curveId: bigint;
    terms: readonly Hex[];
  },
): Promise<SplitLine[]> {
  const vault = { address: multivault, abi: multivaultV2Abi } as const;
  const lines = await Promise.all(
    terms.map(async (termId) => {
      const shares = await client.readContract({
        ...vault,
        functionName: "getShares",
        args: [wallet, termId, curveId],
      });
      if (shares === 0n) return null;
      const assets = await client.readContract({
        ...vault,
        functionName: "convertToAssets",
        args: [termId, curveId, shares],
      });
      return assets > 0n ? { termId, assets } : null;
    }),
  );
  return lines.filter((line): line is SplitLine => line !== null);
}
