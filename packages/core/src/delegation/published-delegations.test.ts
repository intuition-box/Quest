// @vitest-environment node
import {
  createWalletClient,
  custom,
  getAddress,
  isAddressEqual,
  keccak256,
  recoverAddress,
  stringToHex,
  type Address,
  type Hex,
  type PublicClient,
  verifyTypedData,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";

import type { GraphqlRequest } from "../quests/schedule";
import * as world from "../test/manager-world";
import { activeManager } from "./active-manager";
import { findCycle } from "./cycles";
import { buildDelegation, buildRelay } from "./delegations";
import { FRAMEWORK } from "./framework";
import { encodePublication } from "./publication";
import {
  delegationEdges,
  delegationEdgesThroughManager,
  delegationLinksThroughManager,
  findCarried,
  findCarriedThroughManager,
  listPublishedBy,
  listPublishedThroughManager,
  managerLinkReader,
  type PublishedContext,
} from "./published-delegations";
import type { QuestVoteEnforcerConfig } from "./quest-vote-enforcer";
import { signDelegation, type SignedDelegation } from "./signing";
import { deriveVotingAccount } from "./voting-account";

const CHAIN = 13579;
// Placeholders: QuestVoteEnforcer is deployed nowhere yet; never real ids.
const CONFIG: QuestVoteEnforcerConfig = {
  chainId: CHAIN,
  multivault: "0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91",
  enforcer: "0x5555555555555555555555555555555555555555",
  collectionId: `0x${"c0".repeat(32)}`,
  bestOfId: `0x${"b0".repeat(32)}`,
  startsOnId: `0x${"51".repeat(32)}`,
  endsOnId: `0x${"e0".repeat(32)}`,
};
const PREDICATE: Hex = `0x${"d7".repeat(32)}`;
// Throwaway keys, used only to sign typed data offline in this test.
const A = privateKeyToAccount(
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
);
const B = privateKeyToAccount(
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
);
const C = privateKeyToAccount(
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
);
const D = privateKeyToAccount(
  "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",
);

const walletOf = (account: typeof A) =>
  // A wallet client whose transport is never reached: the local account signs.
  createWalletClient({
    account,
    transport: custom({
      request: async () => {
        throw new Error("no network in this test");
      },
    }),
  });

const atomOf = (wallet: Address) => keccak256(stringToHex(getAddress(wallet)));

/** One triple `(delegation, delegates to, account)` as the indexer holds it. */
type Row = {
  tripleId: Hex;
  createdAt: string;
  creator: Address;
  account: Address;
  description: string | null;
  /** Wallets holding a position on the triple. */
  holders: Address[];
};

let rowCount = 0;
const row = (
  delegation: SignedDelegation,
  {
    creator,
    at,
    account = delegation.delegate,
    chainId = CHAIN,
    holders = [],
  }: {
    creator: Address;
    at: string;
    account?: Address;
    chainId?: number;
    holders?: Address[];
  },
): Row => ({
  holders,
  tripleId: `0x${(++rowCount).toString(16).padStart(64, "0")}`,
  createdAt: at,
  creator,
  account,
  description: encodePublication({ chainId, delegation }).description,
});

/** The documents' only filters: predicate, object, creator, a description pattern, and `_or` of them. */
type Where = {
  predicate_id?: { _eq: string };
  object_id?: { _eq: string };
  creator_id?: { _eq: string };
  subject?: { value: { thing: { description: { _ilike: string } } } };
  _or?: Where[];
};

const matches = (r: Row, where: Where): boolean => {
  if (where.object_id && atomOf(r.account) !== where.object_id._eq)
    return false;
  if (where.creator_id && r.creator !== where.creator_id._eq) return false;
  if (where.subject) {
    // `%text%`, in any case
    const text = where.subject.value.thing.description._ilike
      .replaceAll("%", "")
      .toLowerCase();
    if (!r.description?.toLowerCase().includes(text)) return false;
  }
  return !where._or || where._or.some((w) => matches(r, w));
};

/**
 * The indexer at the network boundary: the published triples, filtered as
 * the query asks, newest first, with the Quest publisher's position if any.
 */
const indexer = (rows: Row[]) => {
  const gql: GraphqlRequest = async (_query, variables) => {
    const where = variables.where as Where;
    expect(where.predicate_id?._eq).toBe(PREDICATE);
    const publisher = variables.publisher as Address;
    const triples = rows
      .filter((r) => matches(r, where))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((r) => ({
        term_id: r.tripleId,
        created_at: r.createdAt,
        creator_id: r.creator,
        positions: r.holders.includes(publisher)
          ? [{ shares: "1000000000000000" }]
          : [],
        subject: {
          value: {
            thing:
              r.description === null ? null : { description: r.description },
          },
        },
        object: { data: r.account },
      }));
    // the indexer pages: `offset` rows skipped, at most `limit` returned
    const offset = Number(variables.offset ?? 0);
    return { triples: triples.slice(offset, offset + Number(variables.limit)) };
  };
  return gql;
};

const ERC1271_MAGIC = "0x1626ba7e";

/** Chain reads at the network boundary: voting accounts answer ERC-1271, the delegation account knows disabled hashes. */
const chainReads = ({
  owners,
  disabled = [],
}: {
  owners: Record<Address, Address>;
  disabled?: Hex[];
}) => {
  const ownerOf = (account: Address) =>
    Object.entries(owners).find(([va]) =>
      isAddressEqual(va as Address, account),
    )?.[1]; // keys are addresses
  return {
    getCode: async ({ address }: { address: Address }) =>
      ownerOf(address) ? "0x60806040" : undefined,
    readContract: async ({
      address,
      functionName,
      args,
    }: {
      address: Address;
      functionName: string;
      args: readonly unknown[];
    }) => {
      if (functionName === "calculateAtomId") {
        expect(address).toBe(CONFIG.multivault);
        return keccak256(args[0] as Hex); // the atom data
      }
      if (functionName === "isValidSignature") {
        const [hash, signature] = args as [Hex, Hex]; // the ERC-1271 call's two arguments
        const signer = await recoverAddress({ hash, signature }).catch(
          () => null,
        );
        const owner = ownerOf(address);
        return owner && signer && isAddressEqual(owner, signer)
          ? ERC1271_MAGIC
          : "0xffffffff";
      }
      if (functionName === "disabledDelegations") {
        expect(isAddressEqual(address, FRAMEWORK.delegationManager)).toBe(true);
        return disabled.includes(args[0] as Hex); // the hash argument
      }
      throw new Error(`unexpected read ${functionName}`);
    },
  } as unknown as PublicClient; // only `getCode` and `readContract` are reached
};

let owners: Record<Address, Address>;
let aToB: SignedDelegation;
let aToD: SignedDelegation;
let aToC: SignedDelegation;
let bToC: SignedDelegation;
let cToD: SignedDelegation;

beforeAll(async () => {
  const vaA = (await deriveVotingAccount(CHAIN, A.address)).address;
  const vaC = (await deriveVotingAccount(CHAIN, C.address)).address;
  owners = { [vaA]: A.address, [vaC]: C.address };
  const voice = (owner: typeof A, va: Address, to: Address) =>
    signDelegation(
      walletOf(owner),
      buildDelegation({
        config: CONFIG,
        ownerVotingAccount: va,
        ownerWallet: owner.address,
        delegateWallet: to,
        domainId: CONFIG.collectionId,
        capPerQuest: 10n ** 18n,
      }),
      CHAIN,
    );
  aToB = await voice(A, vaA, B.address);
  aToD = await voice(A, vaA, D.address);
  aToC = await voice(A, vaA, C.address);
  cToD = await voice(C, vaC, D.address);
  bToC = await signDelegation(
    walletOf(B),
    buildRelay({
      config: CONFIG,
      parent: aToB,
      carrierWallet: B.address,
      nextWallet: C.address,
    }),
    CHAIN,
  );
});

const T1 = "2026-12-05T10:00:00+00:00";
const T2 = "2026-12-05T11:00:00+00:00";
const T3 = "2026-12-05T12:00:00+00:00";

const ctx = (
  rows: Row[],
  disabled: Hex[] = [],
  publisher: Address | null = null,
) => ({
  gql: indexer(rows),
  client: chainReads({ owners, disabled }),
  config: CONFIG,
  predicateId: PREDICATE,
  publisher,
});

// The Quest publisher (ADR 0027): a wallet with no delegation of its own.
const PUBLISHER = getAddress("0x0bCA5Bd498d089e4585c6e2D02dD73AAaE28A234");

describe("findCarried", () => {
  it("finds a delegation given to the wallet, verified, with its owner and chain", async () => {
    const r = row(aToC, { creator: A.address, at: T1 });
    expect(await findCarried(ctx([r]), C.address)).toEqual([
      {
        usable: true,
        tripleId: r.tripleId,
        publishedAt: T1,
        delegate: C.address,
        owner: A.address,
        chain: [aToC],
      },
    ]);
  });

  it("rebuilds a relayed voice’s chain from its parent’s publication", async () => {
    const parent = row(aToB, { creator: A.address, at: T1 });
    const relay = row(bToC, { creator: B.address, at: T2 });
    expect(await findCarried(ctx([parent, relay]), C.address)).toEqual([
      {
        usable: true,
        tripleId: relay.tripleId,
        publishedAt: T2,
        delegate: C.address,
        owner: A.address,
        chain: [bToC, aToB],
      },
    ]);
  });

  it("returns each unusable publication with its fault", async () => {
    const rows = [
      { ...row(aToC, { creator: A.address, at: T1 }), description: null },
      {
        ...row(aToC, { creator: A.address, at: T1 }),
        description: '{"type":"other"}',
      },
      row(aToC, { creator: A.address, at: T1, chainId: 1155 }),
      row(aToB, { creator: A.address, at: T1, account: C.address }),
      row(aToC, { creator: B.address, at: T1 }),
      row(bToC, { creator: B.address, at: T1 }),
    ];
    const faults = (await findCarried(ctx(rows), C.address)).map((v) =>
      v.usable ? null : v.fault,
    );
    expect(faults).toEqual([
      { kind: "unreadable" },
      { kind: "unreadable" },
      { kind: "other-chain", chainId: 1155 },
      { kind: "delegate-mismatch", delegate: B.address },
      {
        kind: "not-published-by-signer",
        publisher: B.address,
        signer: A.address,
      },
      { kind: "parent-missing" },
    ]);
  });

  it("returns a revoked delegation with the chain fault", async () => {
    const r = row(aToC, { creator: A.address, at: T1 });
    expect(await findCarried(ctx([r], [aToC.hash]), C.address)).toMatchObject([
      {
        usable: false,
        fault: {
          kind: "chain",
          fault: { kind: "disabled", index: 0, hash: aToC.hash },
        },
      },
    ]);
  });

  it("reads past 250 newer junk publications: open publishing cannot push a real one out (PR #21 review, finding 3)", async () => {
    const real = row(aToC, { creator: A.address, at: T1 });
    const junk = Array.from({ length: 300 }, () => ({
      ...row(aToC, { creator: B.address, at: T2 }),
      description: null,
    }));
    const found = await findCarried(ctx([real, ...junk]), C.address);
    expect(found).toHaveLength(301);
    expect(found.filter((v) => v.usable)).toMatchObject([
      { tripleId: real.tripleId, owner: A.address },
    ]);
  });

  it("rejects an indexer response that is not the triples list", async () => {
    const bad = {
      ...ctx([]),
      gql: async () => ({ triples: [{ term_id: "x" }] }),
    };
    await expect(findCarried(bad, C.address)).rejects.toThrow(ZodError);
  });
});

describe("listPublishedBy", () => {
  it("lists what a wallet published, newest first: a wallet may delegate to several people (ADR 0004)", async () => {
    const first = row(aToB, { creator: A.address, at: T1 });
    const second = row(aToD, { creator: A.address, at: T2 });
    const relay = row(bToC, { creator: B.address, at: T3 });
    expect(
      await listPublishedBy(ctx([first, second, relay]), A.address),
    ).toMatchObject([
      {
        usable: true,
        tripleId: second.tripleId,
        delegate: D.address,
        owner: A.address,
      },
      {
        usable: true,
        tripleId: first.tripleId,
        delegate: B.address,
        owner: A.address,
      },
    ]);
  });
});

describe("delegationEdges", () => {
  it("builds the live wallet-to-wallet edges findCycle needs", async () => {
    const rows = [
      row(aToC, { creator: A.address, at: T2 }),
      row(bToC, { creator: B.address, at: T2 }),
      row(cToD, { creator: C.address, at: T2 }), // revoked
      row(aToD, { creator: B.address, at: T3 }), // not published by its signer
      { ...row(aToD, { creator: A.address, at: T3 }), description: "garbage" },
    ];
    const edges = await delegationEdges(ctx(rows, [cToD.hash]));
    expect(edges).toEqual([
      { from: A.address, to: C.address },
      { from: B.address, to: C.address },
    ]);
    expect(findCycle(edges, { from: C.address, to: A.address })).toEqual({
      cycle: true,
      path: [C.address, A.address, C.address],
    });
  });
});

describe("the Quest publisher (ADR 0027)", () => {
  it("counts what it published like the signer’s own, while it holds a position", async () => {
    const r = row(aToC, { creator: PUBLISHER, at: T1, holders: [PUBLISHER] });
    expect(await findCarried(ctx([r], [], PUBLISHER), C.address)).toEqual([
      {
        usable: true,
        tripleId: r.tripleId,
        publishedAt: T1,
        delegate: C.address,
        owner: A.address,
        chain: [aToC],
      },
    ]);
  });

  it("stops counting it once the publisher withdrew its position", async () => {
    const r = row(aToC, { creator: PUBLISHER, at: T1 });
    expect(await findCarried(ctx([r], [], PUBLISHER), C.address)).toEqual([
      {
        usable: false,
        tripleId: r.tripleId,
        publishedAt: T1,
        delegate: C.address,
        fault: { kind: "withdrawn" },
      },
    ]);
  });

  it("is a third party like any other where the deployment names no publisher", async () => {
    const r = row(aToC, { creator: PUBLISHER, at: T1, holders: [PUBLISHER] });
    const [found] = await findCarried(ctx([r]), C.address);
    expect(found).toMatchObject({
      usable: false,
      fault: {
        kind: "not-published-by-signer",
        publisher: PUBLISHER,
        signer: A.address,
      },
    });
  });

  it("rebuilds a relay’s chain from a parent the publisher published", async () => {
    const parent = row(aToB, {
      creator: PUBLISHER,
      at: T1,
      holders: [PUBLISHER],
    });
    const relay = row(bToC, {
      creator: PUBLISHER,
      at: T2,
      holders: [PUBLISHER],
    });
    expect(
      await findCarried(ctx([parent, relay], [], PUBLISHER), C.address),
    ).toEqual([
      {
        usable: true,
        tripleId: relay.tripleId,
        publishedAt: T2,
        delegate: C.address,
        owner: A.address,
        chain: [bToC, aToB],
      },
    ]);
  });

  it("lists under the signer what the publisher published for it, and nothing another wallet signed", async () => {
    const mine = row(aToB, {
      creator: PUBLISHER,
      at: T1,
      holders: [PUBLISHER],
    });
    const own = row(aToD, { creator: A.address, at: T2 });
    const theirs = row(cToD, {
      creator: PUBLISHER,
      at: T3,
      holders: [PUBLISHER],
    });
    const listed = await listPublishedBy(
      ctx([mine, own, theirs], [], PUBLISHER),
      A.address,
    );
    expect(listed.map((p) => p.tripleId)).toEqual([
      own.tripleId,
      mine.tripleId,
    ]);
    expect(listed.every((p) => p.usable)).toBe(true);
    // the relay B signed, which names A's wallet in its terms, is B's
    const relay = row(bToC, {
      creator: PUBLISHER,
      at: T3,
      holders: [PUBLISHER],
    });
    expect(
      (await listPublishedBy(ctx([mine, relay], [], PUBLISHER), B.address)).map(
        (p) => p.tripleId,
      ),
    ).toEqual([relay.tripleId]);
  });

  it("draws the cycle graph’s edges from the signer, never from the publisher", async () => {
    const rows = [
      row(aToB, { creator: PUBLISHER, at: T1, holders: [PUBLISHER] }),
      row(bToC, { creator: PUBLISHER, at: T2, holders: [PUBLISHER] }),
    ];
    expect(await delegationEdges(ctx(rows, [], PUBLISHER))).toEqual(
      expect.arrayContaining([
        { from: A.address, to: B.address },
        { from: B.address, to: C.address },
      ]),
    );
  });
});

describe("readers of chains through the delegation account (ADRs 0041, 0047)", () => {
  let a: world.Member;
  let b: world.Member;
  let c: world.Member;
  let d: world.Member;
  let aToB: SignedDelegation;
  let bToC: SignedDelegation;
  let cToD: SignedDelegation;

  beforeAll(async () => {
    [a, b, c, d] = await Promise.all([
      world.member(0),
      world.member(1),
      world.member(2),
      world.member(3),
    ]);
    aToB = await world.delegate(a, b);
    bToC = await world.relay(b, aToB, c);
    cToD = await world.delegate(c, d);
  });

  const links = () => [
    world.row(world.publication("manager-link", a, a, a.link), { at: T1 }),
    world.row(world.publication("manager-link", c, c, c.link), { at: T1 }),
  ];
  const managerCtx = (
    rows: world.Row[],
    { disabled = [] as Hex[], publisher = null as Address | null } = {},
  ): PublishedContext => ({
    // typed defaults for the options
    gql: world.indexer(rows),
    client: world.chainReads([a, b, c, d], { disabled }).client,
    config: world.CONFIG,
    predicateId: world.PREDICATE,
    managerPredicateId: world.MANAGER_PREDICATE,
    publisher,
  });

  describe("findCarriedThroughManager", () => {
    it("finds a delegation to the wallet, its chain rooted in the owner’s published manager link, keyed by wallet", async () => {
      const r = world.row(world.publication("delegation", a, b, aToB), {
        at: T2,
      });
      expect(
        await findCarriedThroughManager(managerCtx([...links(), r]), b.wallet),
      ).toEqual([
        {
          usable: true,
          kind: "delegation",
          tripleId: r.tripleId,
          publishedAt: T2,
          from: a.wallet,
          delegate: b.wallet,
          delegateManager: b.manager.address,
          owner: a.wallet,
          chain: [aToB, a.link],
          wallets: [a.wallet, b.wallet],
        },
      ]);
    });

    it("rebuilds a relay’s chain through its parent and maps each delegate DA back to its wallet", async () => {
      const parent = world.row(world.publication("delegation", a, b, aToB), {
        at: T2,
      });
      const r = world.row(world.publication("relay", b, c, bToC), {
        creator: world.PUBLISHER,
        holders: [world.PUBLISHER],
        at: T3,
      });
      const [found] = await findCarriedThroughManager(
        managerCtx([...links(), parent, r], { publisher: world.PUBLISHER }),
        c.wallet,
      );
      expect(found).toMatchObject({
        usable: true,
        kind: "relay",
        from: b.wallet,
        delegate: c.wallet,
        owner: a.wallet,
      });
      if (!found.usable) throw new Error("expected a usable relay");
      expect(found.chain).toEqual([bToC, aToB, a.link]);
      expect(found.wallets).toEqual([a.wallet, b.wallet, c.wallet]);
    });

    it("reads past 250 newer junk publications, and past 250 junk manager links: open publishing cannot push a real voice out (PR #21 review, finding 3)", async () => {
      const r = world.row(world.publication("delegation", a, b, aToB), {
        at: T1,
      });
      const junk = Array.from({ length: 300 }, () => ({
        ...world.row(world.publication("delegation", a, b, aToB), {
          creator: c.wallet,
          at: T2,
        }),
        description: null,
      }));
      // `(a, has delegation manager, junk)`: anyone can create it, newer than a's real manager link
      const junkLinks = Array.from({ length: 300 }, () => ({
        ...world.row(world.publication("manager-link", a, a, a.link), {
          creator: c.wallet,
          at: T3,
        }),
        description: null,
      }));
      const found = await findCarriedThroughManager(
        managerCtx([...links(), ...junkLinks, r, ...junk]),
        b.wallet,
      );
      expect(found).toHaveLength(301);
      expect(found.filter((p) => p.usable)).toMatchObject([
        { tripleId: r.tripleId, owner: a.wallet, chain: [aToB, a.link] },
      ]);
    });

    it("leaves the wallet’s own manager links out of its carried voices", async () => {
      expect(
        await findCarriedThroughManager(managerCtx(links()), a.wallet),
      ).toEqual([]);
    });

    it("returns each unusable publication with its fault", async () => {
      const v1 = {
        ...world.row(world.publication("delegation", a, b, aToB)),
        description: encodePublication({
          chainId: world.CHAIN,
          delegation: aToB,
        }).description,
      };
      const rows = [
        ...links(),
        v1,
        world.row(world.publication("delegation", a, b, aToB), {
          account: b.wallet,
          creator: c.wallet,
        }),
        world.row(
          world.publication("delegation", a, b, await world.delegate(a, c)),
        ),
        world.row(
          world.publication("delegation", a, b, {
            ...aToB,
            signature: (await world.delegate(c, b)).signature,
          }),
        ),
        world.row(world.publication("relay", a, b, await world.delegate(c, b))),
        world.row(
          world.publication("delegation", c, b, await world.delegate(c, b)),
        ),
      ];
      // the last: C's manager link is published but disabled
      const ctx = managerCtx(rows, { disabled: [c.link.hash] });
      const faults = (await findCarriedThroughManager(ctx, b.wallet)).map(
        (p) => (p.usable ? null : p.fault),
      );
      expect(faults).toEqual([
        { kind: "unreadable" },
        {
          kind: "not-published-by-signer",
          publisher: c.wallet,
          signer: a.wallet,
        },
        {
          kind: "publication",
          fault: {
            kind: "delegate-not-a-manager",
            delegate: c.manager.address,
            wallet: b.wallet,
          },
        },
        { kind: "publication", fault: { kind: "bad-signature" } },
        {
          kind: "publication",
          fault: {
            kind: "delegator-not-a-manager",
            delegator: c.manager.address,
            wallet: a.wallet,
          },
        },
        {
          kind: "chain",
          fault: { kind: "disabled", index: 1, hash: c.link.hash },
        },
      ]);
    });

    it("is parent-missing when the owner’s manager link is published under delegates to (ADR 0053)", async () => {
      const old = world.row(world.publication("manager-link", a, a, a.link), {
        predicate: world.PREDICATE,
      });
      const r = world.row(world.publication("delegation", a, b, aToB));
      expect(
        await findCarriedThroughManager(managerCtx([old, r]), b.wallet),
      ).toMatchObject([{ usable: false, fault: { kind: "parent-missing" } }]);
    });

    it("is parent-missing without the owner’s published manager link", async () => {
      const r = world.row(world.publication("delegation", a, b, aToB));
      expect(
        await findCarriedThroughManager(managerCtx([r]), b.wallet),
      ).toMatchObject([{ usable: false, fault: { kind: "parent-missing" } }]);
    });
  });

  describe("listPublishedThroughManager", () => {
    it("lists the delegations and relays a wallet signed, by wallet, not its manager link nor another’s", async () => {
      const mine = world.row(world.publication("delegation", a, b, aToB), {
        creator: world.PUBLISHER,
        holders: [world.PUBLISHER],
        at: T2,
      });
      const relayed = world.row(world.publication("relay", b, c, bToC), {
        creator: world.PUBLISHER,
        holders: [world.PUBLISHER],
        at: T3,
      });
      const ctx = managerCtx([...links(), mine, relayed], {
        publisher: world.PUBLISHER,
      });
      expect(
        (await listPublishedThroughManager(ctx, a.wallet)).map(
          (p) => p.tripleId,
        ),
      ).toEqual([mine.tripleId]);
      expect(await listPublishedThroughManager(ctx, b.wallet)).toMatchObject([
        {
          usable: true,
          tripleId: relayed.tripleId,
          kind: "relay",
          from: b.wallet,
          delegate: c.wallet,
        },
      ]);
    });
  });

  describe("delegationLinksThroughManager / delegationEdgesThroughManager", () => {
    it("draws live edges wallet to wallet, never to a DA; a revoked link or a bad signature draws none", async () => {
      const rows = [
        ...links(),
        world.row(world.publication("delegation", a, b, aToB), { at: T1 }),
        world.row(world.publication("relay", b, c, bToC), { at: T2 }),
        world.row(world.publication("delegation", c, d, cToD), { at: T3 }), // revoked
        world.row(
          world.publication("delegation", a, d, {
            ...(await world.delegate(a, d)),
            signature: cToD.signature,
          }),
        ),
      ];
      const ctx = managerCtx(rows, { disabled: [cToD.hash] });
      expect(await delegationLinksThroughManager(ctx)).toEqual([
        {
          from: b.wallet,
          to: c.wallet,
          kind: "relay",
          owner: a.wallet,
          domainId: world.CONFIG.collectionId,
          capPerQuest: 10n ** 18n,
          expiresAt: null,
          publishedAt: T2,
        },
        {
          from: a.wallet,
          to: b.wallet,
          kind: "delegation",
          owner: a.wallet,
          domainId: world.CONFIG.collectionId,
          capPerQuest: 10n ** 18n,
          expiresAt: null,
          publishedAt: T1,
        },
      ]);
      expect(await delegationEdgesThroughManager(ctx)).toEqual([
        { from: b.wallet, to: c.wallet },
        { from: a.wallet, to: b.wallet },
      ]);
    });
  });

  describe("managerLinkReader: the ManagerLinkReader active-manager.ts takes", () => {
    it("returns the manager links published for the wallet by itself or the publisher, nothing else", async () => {
      const own = world.row(world.publication("manager-link", a, a, a.link));
      const byPublisher = world.row(
        world.publication("manager-link", c, c, c.link),
        { creator: world.PUBLISHER, holders: [world.PUBLISHER] },
      );
      const delegationToA = world.row(
        world.publication("delegation", c, a, await world.delegate(c, a)),
      );
      const strangers = world.row(
        world.publication("manager-link", a, a, a.link),
        { creator: b.wallet },
      );
      const reader = managerLinkReader(
        managerCtx([own, byPublisher, delegationToA, strangers], {
          publisher: world.PUBLISHER,
        }),
      );
      expect(await reader.managerLinksOf(a.wallet)).toEqual([a.link]);
      expect(await reader.managerLinksOf(c.wallet)).toEqual([c.link]);
      expect(await reader.managerLinksOf(b.wallet)).toEqual([]);
    });

    it("reads only (wallet, has delegation manager, L) of the wallet itself: not delegates to, not another subject (ADR 0053)", async () => {
      const underDelegatesTo = world.row(
        world.publication("manager-link", a, a, a.link),
        { predicate: world.PREDICATE },
      );
      const onAnotherWallet = world.row(
        world.publication("manager-link", a, a, a.link),
        { account: b.wallet },
      );
      const reader = managerLinkReader(
        managerCtx([underDelegatesTo, onAnotherWallet]),
      );
      expect(await reader.managerLinksOf(a.wallet)).toEqual([]);
      expect(await reader.managerLinksOf(b.wallet)).toEqual([]);
    });

    it("reads no manager link where the manifest names no has delegation manager predicate", async () => {
      const ctx = { ...managerCtx(links()), managerPredicateId: null };
      expect(await managerLinkReader(ctx).managerLinksOf(a.wallet)).toEqual([]);
      const r = world.row(world.publication("delegation", a, b, aToB));
      expect(
        await findCarriedThroughManager(
          { ...managerCtx([...links(), r]), managerPredicateId: null },
          b.wallet,
        ),
      ).toMatchObject([{ usable: false, fault: { kind: "parent-missing" } }]);
    });

    it("feeds activeManager, which picks the wallet’s linked DA", async () => {
      const ctx = managerCtx([
        world.row(world.publication("manager-link", a, a, a.link)),
      ]);
      const client = { ...ctx.client, verifyTypedData };
      const active = await activeManager(
        { config: world.CONFIG, client, links: managerLinkReader(ctx) },
        a.wallet,
      );
      expect(active).toMatchObject({
        kind: "linked",
        manager: { address: a.manager.address },
        link: a.link,
      });
    });
  });
});
