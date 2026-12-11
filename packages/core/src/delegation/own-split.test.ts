// @vitest-environment node
import type { Address, Hex, PublicClient } from "viem";
import { describe, expect, it } from "vitest";

import { readOwnSplit } from "./own-split";

const VAULT: Address = "0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91";
const WALLET: Address = "0x1111111111111111111111111111111111111111";
const FOR_A: Hex = `0x${"0a".repeat(32)}`;
const AGAINST_B: Hex = `0x${"0b".repeat(32)}`;
const UNTOUCHED: Hex = `0x${"0c".repeat(32)}`;

/** The vault at the network boundary: shares per term, each share worth 2 wei. */
function vault(shares: Record<string, bigint>) {
  const calls: string[] = [];
  const client = {
    readContract: async ({
      address,
      functionName,
      args,
    }: {
      address: Address;
      functionName: string;
      args: unknown[];
    }) => {
      expect(address).toBe(VAULT);
      calls.push(functionName);
      // getShares(wallet, term, curve): only the wallet's, on the default curve
      if (functionName === "getShares" && args[0] === WALLET && args[2] === 1n)
        return shares[args[1] as string] ?? 0n; // args[1] is the term id
      if (functionName === "convertToAssets") return (args[2] as bigint) * 2n; // args[2] is the share count
      throw new Error(`unexpected read ${functionName}`);
    },
  } as unknown as Pick<PublicClient, "readContract">; // only readContract is reached
  return { client, calls };
}

describe("readOwnSplit: the delegate’s own vote on the quest, reused for its carried voices (ADR 0013)", () => {
  it("values each position the wallet holds, FOR or AGAINST, on the default curve", async () => {
    const { client } = vault({ [FOR_A]: 3n, [AGAINST_B]: 5n });
    const split = await readOwnSplit(client, {
      multivault: VAULT,
      wallet: WALLET,
      curveId: 1n,
      terms: [FOR_A, AGAINST_B, UNTOUCHED],
    });
    expect(split).toEqual([
      { termId: FOR_A, assets: 6n },
      { termId: AGAINST_B, assets: 10n },
    ]);
  });

  it("is empty when the wallet has not voted", async () => {
    const { client, calls } = vault({});
    expect(
      await readOwnSplit(client, {
        multivault: VAULT,
        wallet: WALLET,
        curveId: 1n,
        terms: [FOR_A],
      }),
    ).toEqual([]);
    expect(calls).toEqual(["getShares"]);
  });
});
