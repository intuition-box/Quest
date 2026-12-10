import { toEventSelector, type Address, type Hex } from "viem";
import { describe, expect, it } from "vitest";

import { FRAMEWORK } from "./framework";
import { deriveManagers } from "./manager-attribution";
import {
  historySignalFilter,
  readRedeemedTxHashes,
  REDEEMED_DELEGATION,
} from "./redeemed-votes";

// Read on 13579: the delegate who redeemed tx 0x0bc4…c5189, and that transaction's hash.
const DELEGATE: Address = "0xE596096F4176b682E300d73963e7B04B383C1AA1";
const TX: Hex =
  "0x0bc44698cfc2a62f8192e70b2ead6960f86946e130daaa64f217d598c3de5189";
const TX2: Hex = `0x${"ab".repeat(32)}`;

type GetLogsArgs = {
  address: Address;
  args: Record<string, unknown>;
  fromBlock: bigint;
  toBlock: string;
  event: { name: string };
};

/** The chain boundary: answers `eth_getLogs` with `logs` and keeps the request. */
function fakeClient(logs: Array<{ transactionHash: Hex | null }>) {
  const calls: GetLogsArgs[] = [];
  return {
    calls,
    client: {
      getLogs: async (args: GetLogsArgs) => {
        calls.push(args);
        return logs;
      },
    },
  };
}

describe("REDEEMED_DELEGATION: the framework v1.3.0 event (ADR 0023)", () => {
  it("has the topic the DelegationManager emitted in tx 0x0bc4…c5189 on 13579", () => {
    expect(toEventSelector(REDEEMED_DELEGATION)).toBe(
      "0x40dadaa36c6c2e3d7317e24757451ffb2d603d875f0ad5e92c5dd156573b1873",
    );
  });
});

describe("readRedeemedTxHashes: the transactions a wallet redeemed (ADR 0023)", () => {
  it("reads the DelegationManager logs whose redeemer is the wallet, from the deployment block", async () => {
    const { client, calls } = fakeClient([]);
    await readRedeemedTxHashes(
      client as never /* the fake answers the one call the service makes */,
      {
        redeemer: DELEGATE,
        fromBlock: 9_564_199n,
      },
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      address: FRAMEWORK.delegationManager,
      args: { redeemer: DELEGATE },
      fromBlock: 9_564_199n,
      toBlock: "latest",
      event: { name: "RedeemedDelegation" },
    });
  });

  it("returns each transaction once, lowercase as the indexer stores it", async () => {
    // one transaction that redeemed two chains emits two logs
    const { client } = fakeClient([
      { transactionHash: TX },
      {
        transactionHash: TX.toUpperCase().replace(
          "0X",
          "0x",
        ) as Hex /* the same hash, other case */,
      },
      { transactionHash: TX2 },
      { transactionHash: null },
    ]);
    const hashes = await readRedeemedTxHashes(client as never /* as above */, {
      redeemer: DELEGATE,
      fromBlock: 0n,
    });
    expect(hashes).toEqual([TX, TX2]);
  });
});

describe('readRedeemedTxHashes through the delegation manager (plan "Reading and attribution")', () => {
  it("asks for the logs whose redeemer is any of the wallet’s DMs, never its wallet or browser key", async () => {
    const WALLET: Address = "0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74";
    const managers = await deriveManagers(13579, [WALLET]);
    const { client, calls } = fakeClient([{ transactionHash: TX }]);
    const hashes = await readRedeemedTxHashes(client as never /* as above */, {
      redeemer: managers.map((m) => m.manager),
      fromBlock: 9_564_199n,
    });
    expect(hashes).toEqual([TX]);
    expect(calls[0].args).toEqual({ redeemer: managers.map((m) => m.manager) });
    expect(calls[0].args.redeemer).toContain(
      "0x9FC89E5804E90d7441150485919A6001657fA9d4",
    ); // its DM v1 on 13579
  });
});

describe("historySignalFilter: whose signals the History lists (ADRs 0020, 0023)", () => {
  const WALLET: Address = "0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74";

  it("keeps the wallet’s own signals and the deposits it received", () => {
    expect(historySignalFilter(WALLET, [])).toEqual({
      _or: [
        { account_id: { _eq: WALLET } },
        { deposit: { receiver_id: { _eq: WALLET } } },
      ],
    });
  });

  it("adds the deposits of the transactions it redeemed for others", () => {
    expect(historySignalFilter(WALLET, [TX, TX2])).toEqual({
      _or: [
        { account_id: { _eq: WALLET } },
        { deposit: { receiver_id: { _eq: WALLET } } },
        { deposit: { transaction_hash: { _in: [TX, TX2] } } },
      ],
    });
  });
});
