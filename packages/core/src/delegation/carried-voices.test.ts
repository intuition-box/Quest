import { getAddress, parseEther, type Hex } from "viem";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { INTUITION } from "../intuition/network";
import {
  CHAIN,
  DELEGATE,
  fakeClient,
  fakeGql,
  net,
  OTHER,
  OWNER,
  PREDICATE,
  publishWalletDelegation,
  publishWalletRelay,
  resetNet,
} from "../test/fake-network";
import * as world from "../test/manager-world";
import {
  liveRelaysOf,
  liveRelaysThroughManager,
  readCarriedVoices,
  readCarriedVoicesThroughManager,
} from "./carried-voices";
import { loadQuestVoteEnforcer } from "./deployments";
import {
  listPublishedBy,
  listPublishedThroughManager,
  type PublishedContext,
} from "./published-delegations";
import { deriveVotingAccount } from "./voting-account";

const deployment = loadQuestVoteEnforcer(CHAIN, INTUITION.multivault);
if (deployment.kind !== "deployed")
  throw new Error("the testnet manifest ships with the app");
const config = deployment.config;
const ctx: PublishedContext = {
  gql: fakeGql,
  client: fakeClient,
  config,
  predicateId: PREDICATE,
};
const QUEST: Hex = `0x${"0a".repeat(32)}`;
const NOW = 1_800_000_000n;

beforeEach(() => resetNet(DELEGATE.address));

describe('readCarriedVoices: the voices a wallet carries (spec/plan/profile.md "Decided" 6, ADR 0017)', () => {
  it("gives each voice its owner, domain, cap, budget, the carried delegation and every wallet of its chain", async () => {
    const aToB = await publishWalletDelegation(
      config,
      OWNER,
      DELEGATE.address,
      { cap: parseEther("2"), domainId: QUEST },
    );
    net.balances[(await deriveVotingAccount(CHAIN, OWNER.address)).address] =
      parseEther("7");
    const [voice] = await readCarriedVoices(
      ctx,
      fakeClient,
      DELEGATE.address,
      NOW,
    );
    expect(voice).toMatchObject({
      hash: aToB.hash,
      owner: OWNER.address,
      domainId: QUEST,
      cap: parseEther("2"),
      budget: parseEther("7"),
      chain: [OWNER.address, DELEGATE.address],
    });
    expect(voice.leaf.hash).toBe(aToB.hash);
  });

  it("names the carrier of a relayed voice in its chain", async () => {
    const aToB = await publishWalletDelegation(config, OWNER, OTHER.address);
    await publishWalletRelay(config, OTHER, aToB, DELEGATE.address, {
      cap: parseEther("0.5"),
    });
    const [voice] = await readCarriedVoices(
      ctx,
      fakeClient,
      DELEGATE.address,
      NOW,
    );
    expect(voice).toMatchObject({ cap: parseEther("0.5") });
    expect(voice.chain).toEqual([
      OWNER.address,
      OTHER.address,
      DELEGATE.address,
    ]);
  });

  it("leaves out a revoked or an expired voice", async () => {
    const revoked = await publishWalletDelegation(
      config,
      OWNER,
      DELEGATE.address,
    );
    net.disabled.add(revoked.hash.toLowerCase());
    await publishWalletDelegation(config, OTHER, DELEGATE.address, {
      expiresAt: 1n,
    });
    expect(
      await readCarriedVoices(ctx, fakeClient, DELEGATE.address, NOW),
    ).toEqual([]);
  });
});

describe("liveRelaysOf: the relays a wallet signed, live (ADR 0017)", () => {
  it("lists each relay with its parent, delegate, domain and cap; not the wallet’s own delegations", async () => {
    const aToB = await publishWalletDelegation(
      config,
      OWNER,
      DELEGATE.address,
      { cap: parseEther("4") },
    );
    const relay = await publishWalletRelay(
      config,
      DELEGATE,
      aToB,
      OTHER.address,
      { cap: parseEther("1"), domainId: QUEST },
    );
    await publishWalletDelegation(config, DELEGATE, OTHER.address);
    const relays = liveRelaysOf(
      await listPublishedBy(ctx, DELEGATE.address),
      DELEGATE.address,
      config,
    );
    expect(relays).toEqual([
      {
        hash: relay.hash,
        parent: aToB.hash,
        delegate: getAddress(OTHER.address),
        domainId: QUEST,
        cap: parseEther("1"),
        relay: expect.objectContaining({ hash: relay.hash }),
        tripleId: expect.any(String),
      },
    ]);
  });

  it("leaves out a relay whose parent was revoked", async () => {
    const aToB = await publishWalletDelegation(config, OWNER, DELEGATE.address);
    await publishWalletRelay(config, DELEGATE, aToB, OTHER.address);
    net.disabled.add(aToB.hash.toLowerCase());
    expect(
      liveRelaysOf(
        await listPublishedBy(ctx, DELEGATE.address),
        DELEGATE.address,
        config,
      ),
    ).toEqual([]);
  });
});

describe("voices carried through the delegation account, keyed by wallet (ADRs 0041, 0047)", () => {
  let a: world.Member;
  let b: world.Member;
  let c: world.Member;

  beforeAll(async () => {
    [a, b, c] = await Promise.all([
      world.member(0),
      world.member(1),
      world.member(2),
    ]);
  });

  const managerCtx = (rows: world.Row[], disabled: Hex[] = []) => {
    const { client } = world.chainReads([a, b, c], {
      disabled,
      balances: { [a.votingAccount]: parseEther("7") },
    });
    const ctx: PublishedContext = {
      gql: world.indexer(rows),
      client,
      config: world.CONFIG,
      predicateId: world.PREDICATE,
      managerPredicateId: world.MANAGER_PREDICATE,
    };
    return { ctx, client };
  };
  const linkRow = (m: world.Member) =>
    world.row(world.publication("manager-link", m, m, m.link), {
      at: "2026-12-01T00:00:00+00:00",
    });

  it("gives a delegated voice its owner, the chain’s wallets (not DAs), the lowest cap and the owner’s budget", async () => {
    const aToB = await world.delegate(a, b, {
      capPerQuest: parseEther("2"),
      domainId: QUEST,
    });
    const { ctx, client } = managerCtx([
      linkRow(a),
      world.row(world.publication("delegation", a, b, aToB)),
    ]);
    const [voice] = await readCarriedVoicesThroughManager(
      ctx,
      client,
      b.wallet,
      NOW,
    );
    expect(voice).toMatchObject({
      hash: aToB.hash,
      owner: a.wallet,
      domainId: QUEST,
      cap: parseEther("2"),
      budget: parseEther("7"),
      chain: [a.wallet, b.wallet],
    });
    expect(voice.leaf.hash).toBe(aToB.hash);
  });

  it("maps a relayed voice’s carriers to their wallets, and the manager link’s cap bounds the chain", async () => {
    const aToB = await world.delegate(a, b, { capPerQuest: parseEther("9") });
    const bToC = await world.relay(b, aToB, c);
    const rows = [
      linkRow(a),
      world.row(world.publication("delegation", a, b, aToB)),
      world.row(world.publication("relay", b, c, bToC)),
    ];
    const { ctx, client } = managerCtx(rows);
    const [voice] = await readCarriedVoicesThroughManager(
      ctx,
      client,
      c.wallet,
      NOW,
    );
    // the manager link's cap is 5 TRUST, below the delegation's 9
    expect(voice).toMatchObject({
      owner: a.wallet,
      cap: parseEther("5"),
      chain: [a.wallet, b.wallet, c.wallet],
    });
  });

  it("leaves out a revoked or an expired voice", async () => {
    const revoked = await world.delegate(a, b);
    const expired = await world.delegate(c, b, { expiresAt: 1n });
    const rows = [
      linkRow(a),
      linkRow(c),
      world.row(world.publication("delegation", a, b, revoked)),
      world.row(world.publication("delegation", c, b, expired)),
    ];
    const { ctx, client } = managerCtx(rows, [revoked.hash]);
    expect(
      await readCarriedVoicesThroughManager(ctx, client, b.wallet, NOW),
    ).toEqual([]);
  });

  it("liveRelaysThroughManager lists the relays a wallet signed, delegate as a wallet, not its delegations", async () => {
    const aToB = await world.delegate(a, b, { capPerQuest: parseEther("4") });
    const bToC = await world.relay(b, aToB, c, {
      capPerQuest: parseEther("1"),
      domainId: QUEST,
    });
    const bToC2 = await world.delegate(b, c);
    const rows = [
      linkRow(a),
      linkRow(b),
      world.row(world.publication("delegation", a, b, aToB)),
      world.row(world.publication("relay", b, c, bToC)),
      world.row(world.publication("delegation", b, c, bToC2)),
    ];
    const { ctx } = managerCtx(rows);
    const relays = liveRelaysThroughManager(
      await listPublishedThroughManager(ctx, b.wallet),
      b.wallet,
      world.CONFIG,
    );
    expect(relays).toEqual([
      {
        hash: bToC.hash,
        parent: aToB.hash,
        delegate: c.wallet,
        domainId: QUEST,
        cap: parseEther("1"),
        relay: expect.objectContaining({ hash: bToC.hash }),
        tripleId: expect.any(String),
      },
    ]);
  });
});
