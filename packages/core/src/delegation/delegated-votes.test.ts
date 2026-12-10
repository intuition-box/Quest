// @vitest-environment node
import {
  encodeAbiParameters,
  encodeEventTopics,
  getAddress,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { describe, expect, it } from "vitest";

import {
  castByOf,
  delegatedTxHashes,
  isDelegated,
  isDelegatedVote,
  ownerWallets,
  readRedeemers,
  readRedemptions,
  signalAccount,
  signalCast,
  votingAccountTxHashes,
  type DelegatedSignal,
} from "./delegated-votes";
import { FRAMEWORK } from "./framework";
import { deriveManagers } from "./manager-attribution";
import { REDEEMED_DELEGATION } from "./redeemed-votes";

// the shape of the indexer rows of tx 0x0bc4…c5189 on 13579 (ADR 0020)
const VOTING_ACCOUNT = "0x2c2fD7d0292f0f51138621dF21C2B0ED02743197";
const OWNER = "0xCd62c554bdEF0501158Bd6513e0654cd3cc8ae88";
const DELEGATE = "0xE596096F4176b682E300d73963e7B04B383C1AA1";
const TX: Hex =
  "0x0bc44698cfc2a62f8192e70b2ead6960f86946e130daaa64f217d598c3de5189";
const TX2: Hex = `0x${"0A".repeat(32)}`;

const delegated: DelegatedSignal = {
  transaction_hash: TX,
  account: { id: VOTING_ACCOUNT, label: "0x2c2f...3197", image: null },
  deposit: {
    sender_id: VOTING_ACCOUNT,
    receiver_id: OWNER,
    receiver: { id: OWNER, label: "alice", image: "a.png" },
  },
};
const own: DelegatedSignal = {
  transaction_hash: TX2,
  account: { id: OWNER, label: "alice", image: "a.png" },
  deposit: {
    sender_id: OWNER,
    receiver_id: OWNER,
    receiver: { id: OWNER, label: "alice", image: "a.png" },
  },
};
const withdrawal: DelegatedSignal = {
  transaction_hash: TX2,
  account: { id: OWNER, label: "alice", image: null },
  deposit: null,
};

describe("delegated votes in the feed (ADR 0020)", () => {
  it("a deposit whose sender is not its receiver is delegated; an own deposit and a withdrawal are not", () => {
    expect(isDelegated(delegated)).toBe(true);
    expect(
      isDelegated({
        ...delegated,
        deposit: { ...delegated.deposit!, sender_id: OWNER.toLowerCase() },
      }),
    ).toBe(false);
    expect(isDelegated(own)).toBe(false);
    expect(isDelegated(withdrawal)).toBe(false);
  });

  it("attributes a delegated signal to the owner wallet, any other to its own account", () => {
    expect(signalAccount(delegated)).toEqual({
      id: OWNER,
      label: "alice",
      image: "a.png",
    });
    expect(signalAccount(own)).toEqual(own.account);
    expect(signalAccount(withdrawal)).toEqual(withdrawal.account);
    expect(
      signalAccount({
        ...delegated,
        deposit: { ...delegated.deposit!, receiver: null },
      }),
    ).toEqual({ id: OWNER, label: "", image: null });
  });

  it("lists each delegated transaction once, lowercase", () => {
    const event = (txHash: string, delegated: boolean) => ({
      txHash,
      delegated,
    });
    expect(
      delegatedTxHashes([
        event(TX.toUpperCase().replace("0X", "0x"), true),
        event(TX, true),
        event(TX2, false),
      ]),
    ).toEqual([TX]);
  });

  it("reads the sender of each transaction in one pass, and leaves out one that fails", async () => {
    const asked: Hex[] = [];
    const client = {
      getTransaction: async ({ hash }: { hash: Hex }) => {
        asked.push(hash);
        if (hash === TX2) throw new Error("boom");
        return { from: DELEGATE.toLowerCase() };
      },
    } as unknown as Pick<PublicClient, "getTransaction">; // only getTransaction is reached
    expect(await readRedeemers(client, [TX, TX2])).toEqual({ [TX]: DELEGATE });
    expect(asked).toEqual([TX, TX2]);
  });
});

// ------------------------------------------------------------------ through the delegation manager

// DMs deployed on 13579, pinned by delegation-manager.test.ts (ADR 0036)
const W1: Address = "0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74";
const W1_DM_V1: Address = "0x9FC89E5804E90d7441150485919A6001657fA9d4";
const W2: Address = "0x0b1754E829c428aA90b29a6aAf1f5E1E444Cd827";
const W2_DM_V2: Address = "0x46235a2Fe2c8c3E4414aDBDe0d5Cf161c624f76f";
// fixture addresses: W1's voting account, another owner and its voting account, an unknown DM, the browser key
const W1_VA = getAddress(`0x${"1a".repeat(20)}`);
const OTHER = getAddress(`0x${"2b".repeat(20)}`);
const OTHER_VA = getAddress(`0x${"3c".repeat(20)}`);
const STRANGER_DM = getAddress(`0x${"5e".repeat(20)}`);
const KEY = getAddress(`0x${"6f".repeat(20)}`);
const TX_V1: Hex = `0x${"c1".repeat(32)}`;
const TX_V2: Hex = `0x${"c2".repeat(32)}`;
const TX_OWN: Hex = `0x${"c3".repeat(32)}`;
const TX_UNKNOWN: Hex = `0x${"c4".repeat(32)}`;
const TX_FAIL: Hex = `0x${"c5".repeat(32)}`;

/** A `RedeemedDelegation` log as the DelegationManager emits it (framework v1.3.0). */
function redeemedLog(
  rootDelegator: Address,
  redeemer: Address,
  address: Address = FRAMEWORK.delegationManager,
) {
  const topics = encodeEventTopics({
    abi: [REDEEMED_DELEGATION],
    eventName: "RedeemedDelegation",
    args: { rootDelegator, redeemer },
  });
  const data = encodeAbiParameters(REDEEMED_DELEGATION.inputs.slice(2), [
    {
      delegate: redeemer,
      delegator: rootDelegator,
      authority: `0x${"ff".repeat(32)}`,
      caveats: [],
      salt: 1n,
      signature: "0x",
    },
  ]);
  return { address, topics, data };
}

/** The chain boundary: each hash's receipt, sent by the browser key (ADR 0032), with its logs. */
function receiptClient(
  logsByTx: Record<string, ReturnType<typeof redeemedLog>[]>,
) {
  const asked: Hex[] = [];
  const client = {
    getTransactionReceipt: async ({ hash }: { hash: Hex }) => {
      asked.push(hash);
      const logs = logsByTx[hash];
      if (!logs) throw new Error("boom");
      return { transactionHash: hash, from: KEY, logs };
    },
  } as unknown as Pick<PublicClient, "getTransactionReceipt">; // only getTransactionReceipt is reached
  return { client, asked };
}

const fixture = {
  // W2 casts for W1 through its DM v2; W1 casts for OTHER through its DM v1
  [TX_V2]: [redeemedLog(W1_VA, W2_DM_V2)],
  [TX_V1]: [
    redeemedLog(OTHER_VA, W1_DM_V1),
    redeemedLog(OTHER_VA, STRANGER_DM, KEY) /* not the canonical manager */,
  ],
  // W1 votes its own through its DM v1
  [TX_OWN]: [redeemedLog(W1_VA, W1_DM_V1)],
  // a DM no candidate wallet owns
  [TX_UNKNOWN]: [redeemedLog(OTHER_VA, STRANGER_DM)],
};

const vaSignal = (tx: Hex, va: Address, owner: Address): DelegatedSignal => ({
  transaction_hash: tx,
  account: { id: va, label: "", image: null },
  deposit: {
    sender_id: va,
    receiver_id: owner,
    receiver: { id: owner, label: "owner", image: null },
  },
});

describe("readRedemptions: who redeemed, from the RedeemedDelegation logs", () => {
  it("reads each receipt once, keyed lowercase, and leaves out one that fails", async () => {
    const { client, asked } = receiptClient(fixture);
    const read = await readRedemptions(client, [TX_V2, TX_FAIL]);
    expect(asked).toEqual([TX_V2, TX_FAIL]);
    expect(read).toEqual({
      [TX_V2]: [{ txHash: TX_V2, rootDelegator: W1_VA, redeemer: W2_DM_V2 }],
    });
  });

  it("takes the redeemer from the log, never the transaction sender (the browser key), and only the canonical manager’s logs", async () => {
    const { client } = receiptClient(fixture);
    const read = await readRedemptions(client, [TX_V1]);
    expect(read[TX_V1]).toEqual([
      { txHash: TX_V1, rootDelegator: OTHER_VA, redeemer: W1_DM_V1 },
    ]);
    expect(JSON.stringify(read)).not.toContain(KEY.slice(2).toLowerCase());
  });
});

describe('signalCast: own vote, delegated vote, direct vote (plan "Reading and attribution")', () => {
  const read = async () => {
    const { client } = receiptClient(fixture);
    return {
      redemptions: await readRedemptions(client, [
        TX_V1,
        TX_V2,
        TX_OWN,
        TX_UNKNOWN,
      ]),
      managers: await deriveManagers(13579, [W1, W2]),
    };
  };

  it("credits a cast redeemed by a delegate’s DM v2 to the delegate’s wallet", async () => {
    const { redemptions, managers } = await read();
    const signal = vaSignal(TX_V2, W1_VA, W1);
    expect(signalCast(signal, redemptions[TX_V2], managers)).toEqual({
      kind: "delegated",
      delegate: W2,
    });
    expect(isDelegatedVote(signal, redemptions[TX_V2], managers)).toBe(true);
  });

  it("credits a cast redeemed by a delegate’s DM v1 to the delegate’s wallet", async () => {
    const { redemptions, managers } = await read();
    expect(
      signalCast(
        vaSignal(TX_V1, OTHER_VA, OTHER),
        redemptions[TX_V1],
        managers,
      ),
    ).toEqual({ kind: "delegated", delegate: W1 });
  });

  it("reads a deposit redeemed by the owner’s own DM as the owner’s own vote, credited to the owner", async () => {
    const { redemptions, managers } = await read();
    const signal = vaSignal(TX_OWN, W1_VA, W1);
    expect(signalCast(signal, redemptions[TX_OWN], managers)).toEqual({
      kind: "own",
    });
    expect(isDelegatedVote(signal, redemptions[TX_OWN], managers)).toBe(false);
    expect(signalAccount(signal)).toEqual({
      id: W1,
      label: "owner",
      image: null,
    });
  });

  it("keeps an unknown redeemer DM as its own address", async () => {
    const { redemptions, managers } = await read();
    expect(
      signalCast(
        vaSignal(TX_UNKNOWN, OTHER_VA, OTHER),
        redemptions[TX_UNKNOWN],
        managers,
      ),
    ).toEqual({
      kind: "delegated",
      delegate: STRANGER_DM,
    });
  });

  it("names no delegate while the redemptions are unread, or when none is rooted at the paying account", async () => {
    const { redemptions, managers } = await read();
    expect(
      signalCast(vaSignal(TX_FAIL, W1_VA, W1), undefined, managers),
    ).toEqual({ kind: "delegated", delegate: null });
    expect(
      signalCast(
        vaSignal(TX_OWN, OTHER_VA, OTHER),
        redemptions[TX_OWN],
        managers,
      ),
    ).toEqual({ kind: "delegated", delegate: null });
  });

  it("reads a wallet deposit and a withdrawal as direct", async () => {
    const { managers } = await read();
    expect(signalCast(own, undefined, managers)).toEqual({ kind: "direct" });
    expect(signalCast(withdrawal, undefined, managers)).toEqual({
      kind: "direct",
    });
    expect(isDelegatedVote(own, undefined, managers)).toBe(false);
  });

  it("lists the transactions to read and the owners to derive, each once, from the voting-account deposits only", () => {
    const signals = [
      vaSignal(TX_V2, W1_VA, W1),
      vaSignal(TX_V2, W1_VA, W1),
      vaSignal(TX_V1, OTHER_VA, OTHER),
      own,
      withdrawal,
    ];
    expect(votingAccountTxHashes(signals)).toEqual([TX_V2, TX_V1]);
    expect(ownerWallets(signals)).toEqual([W1, OTHER]);
  });

  it("maps each delegated transaction to its delegate, and leaves own votes out", async () => {
    const { redemptions, managers } = await read();
    const signals = [
      vaSignal(TX_V2, W1_VA, W1),
      vaSignal(TX_OWN, W1_VA, W1),
      vaSignal(TX_UNKNOWN, OTHER_VA, OTHER),
      own,
    ];
    expect(castByOf(signals, redemptions, managers)).toEqual({
      [TX_V2]: W2,
      [TX_UNKNOWN]: STRANGER_DM,
    });
  });
});
