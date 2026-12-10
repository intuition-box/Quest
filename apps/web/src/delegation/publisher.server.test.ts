import {
  encodeManagerPublication,
  encodePublication,
  type ManagerPublication,
} from "@intuition-box/core/delegation/publication";
import type { AccountPredicates } from "@intuition-box/core/delegation/quest-vote-enforcer";
import type { SignedDelegation } from "@intuition-box/core/delegation/signing";
import { multivaultV2Abi } from "@intuition-box/core/intuition/abi";
import * as world from "@intuition-box/core/test/manager-world";
// @vitest-environment node
import {
  concat,
  decodeFunctionData,
  getAddress,
  keccak256,
  parseEther,
  parseTransaction,
  stringToHex,
  type Address,
  type Hex,
  type PublicClient,
  type ReadContractParameters,
} from "viem";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

/*
 * The Quest publisher's version-2 path (ADRs 0027, 0041, 0050, 0053). Mocked
 * at the network boundary only: the RPC (`./viem`), the indexer
 * (`gqlRequest`), the pin API (`./pin`) and the OWS vault (`node:module`'s
 * `createRequire`, which loads it). The manifest is a fixture: the world's
 * placeholder deployment, never real ids. No key or RPC is real.
 */

const HAS_VA: Hex = `0x${"a1".repeat(32)}`;
const DELEGATES_TO = world.PREDICATE;
const URI = "ipfs://bafkreiquestlink";
const ATOM_COST = 100n;
const TRIPLE_COST = 200n;
const MIN_DEPOSIT = 10n;
const CURVE = 1n;

// the hoisted state's initial values are typed with `as`: null and [] have no type of their own
const state = vi.hoisted(() => ({
  predicates: { hasVotingAccountId: null, hasDelegationManagerId: null } as {
    hasVotingAccountId: `0x${string}` | null;
    hasDelegationManagerId: `0x${string}` | null;
  },
  client: null as unknown,
  gql: null as unknown,
  sent: [] as string[],
  pinned: [] as string[],
  owsAddress: "0x0bCA5Bd498d089e4585c6e2D02dD73AAaE28A234",
  /** The publisher's shares per triple id (lowercase). */
  shares: {} as Record<string, bigint>,
}));

vi.mock("@intuition-box/core/delegation/deployments", async () => {
  const w = await import("@intuition-box/core/test/manager-world");
  return {
    loadQuestVoteEnforcer: () => ({
      kind: "deployed",
      config: w.CONFIG,
      deployBlock: 0n,
      publisher: w.PUBLISHER,
      predicates: state.predicates,
    }),
  };
});
vi.mock("@/intuition/viem.server", () => ({
  get publicClient() {
    return state.client;
  },
}));
vi.mock("@/intuition/pin.server", () => ({
  pinThing: async (thing: { description: string }) => {
    state.pinned.push(thing.description);
    return "ipfs://bafkreiquestlink";
  },
}));
vi.mock("@intuition-box/core/intuition/graphql", () => ({
  gqlRequest: (query: string, variables: Record<string, unknown>) =>
    (state.gql as (q: string, v: Record<string, unknown>) => Promise<unknown>)(
      query,
      variables,
    ), // the test sets state.gql to this signature before each case
}));
vi.mock("node:module", () => ({
  createRequire: () => () => ({
    getWallet: () => ({
      id: "w",
      name: "publisher",
      accounts: [{ chainId: "eip155:13579", address: state.owsAddress }],
    }),
    signAndSend: (_wallet: string, _chain: string, txHex: string) => {
      state.sent.push(txHex);
      return { txHash: keccak256(txHex as Hex) }; // the serialized transaction is hex
    },
  }),
}));

const { publishThroughManager, PublisherError, withdrawRevoked } =
  await import("./publisher.server");

const atomId = (data: Hex) => keccak256(data);
const accountAtom = (wallet: Address) =>
  atomId(stringToHex(getAddress(wallet)));

/**
 * The chain: the world's accounts and DMs, plus the MultiVault's costs, ids
 * and existence, and the publisher's balance and transactions.
 */
function chain(
  members: world.Member[],
  {
    existing = [] as Hex[],
    balance = parseEther("1"),
    disabled = [] as Hex[],
  } = {},
) {
  // typed defaults for empty arrays
  const base = world.chainReads(members, { disabled }).client;
  const client = {
    getCode: base.getCode,
    getBalance: async () => balance,
    getTransactionCount: async () => 0,
    estimateGas: async () => 100_000n,
    estimateFeesPerGas: async () => ({
      maxFeePerGas: 1n,
      maxPriorityFeePerGas: 1n,
    }),
    waitForTransactionReceipt: async () => ({ status: "success" }),
    readContract: async (call: ReadContractParameters) => {
      const args = call.args ?? [];
      switch (call.functionName) {
        case "getAtomCost":
          return ATOM_COST;
        case "getTripleCost":
          return TRIPLE_COST;
        case "getGeneralConfig":
          return { minDeposit: MIN_DEPOSIT };
        case "getBondingCurveConfig":
          return { defaultCurveId: CURVE };
        case "calculateTripleId":
          return keccak256(concat(args as Hex[])); // subject, predicate, object
        case "isTermCreated":
          return existing.includes(args[0] as Hex); // the term id
        case "previewAtomCreate":
        case "previewTripleCreate":
          return [0n, 0n, 0n];
        case "getShares":
          return state.shares[(args[1] as Hex).toLowerCase()] ?? 0n; // the term id
        default:
          return base.readContract({ ...call, args });
      }
    },
  };
  return client as unknown as PublicClient; // only the calls above are reached
}

/** The indexer: `delegates to` resolves to the world's predicate; published triples are `rows`. */
function indexer(rows: world.Row[], { delegatesTo = true } = {}) {
  const triples = world.indexer(rows);
  return async (_query: string, variables: Record<string, unknown>) => {
    if ("label" in variables)
      return {
        atoms: delegatesTo ? [{ term_id: DELEGATES_TO, type: "Thing" }] : [],
      };
    if ("id" in variables) {
      // one triple by term id, with the payload on the side the predicate puts it
      const r = rows.find((x) => x.tripleId.toLowerCase() === variables.id);
      if (!r) return { triple: null };
      const thing = { value: { thing: { description: r.description } } };
      const isLink = r.predicate === world.MANAGER_PREDICATE;
      return {
        triple: {
          predicate_id: r.predicate,
          subject: isLink ? { value: null } : thing,
          object: isLink ? thing : { value: null },
        },
      };
    }
    return triples(_query, variables);
  };
}

/** The calls the publisher's wallet sent, decoded. */
const sentCalls = () =>
  state.sent.map((hex) => {
    const tx = parseTransaction(hex as Hex); // signed by OWS from this serialization
    return {
      to: tx.to && getAddress(tx.to),
      value: tx.value ?? 0n,
      call: decodeFunctionData({ abi: multivaultV2Abi, data: tx.data! }),
    };
  });

let a: world.Member;
let b: world.Member;
let c: world.Member;
let aToB: SignedDelegation;

beforeAll(async () => {
  [a, b, c] = await Promise.all([
    world.member(0),
    world.member(1),
    world.member(2),
  ]);
  aToB = await world.delegate(a, b);
});

const payload = (p: ManagerPublication) =>
  encodeManagerPublication(p).description;
const linkOf = (m: world.Member) =>
  world.publication("manager-link", m, m, m.link);
const linkRow = (m: world.Member) =>
  world.row(linkOf(m), {
    creator: world.PUBLISHER,
    holders: [world.PUBLISHER],
  });

const setup = ({
  predicates = {
    hasVotingAccountId: null,
    hasDelegationManagerId: world.MANAGER_PREDICATE,
  } as AccountPredicates, // a typed default: the literal widens otherwise
  rows = [] as world.Row[], // typed default for an empty array
  existing = [] as Hex[], // typed defaults for empty arrays
  balance,
  disabled,
}: {
  predicates?: AccountPredicates;
  rows?: world.Row[];
  existing?: Hex[];
  balance?: bigint;
  disabled?: Hex[];
} = {}) => {
  state.predicates = predicates;
  state.client = chain([a, b, c], { existing, balance, disabled });
  state.gql = indexer(rows);
};

beforeEach(() => {
  vi.stubEnv("QUEST_PUBLISHER_WALLET", "publisher");
  state.sent = [];
  state.pinned = [];
  state.owsAddress = world.PUBLISHER;
  state.shares = {};
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("publishThroughManager: a manager link (ADR 0053)", () => {
  it("writes (wallet, has delegation manager, L), L the pinned v2 payload, with the publisher’s position", async () => {
    setup();
    const outcome = await publishThroughManager(payload(linkOf(a)), a.wallet);
    if (!outcome.ok) throw new Error(outcome.message);
    const linkAtom = atomId(stringToHex(URI));
    const tripleId = keccak256(
      concat([accountAtom(a.wallet), world.MANAGER_PREDICATE, linkAtom]),
    );
    expect(outcome.result).toMatchObject({
      publisher: world.PUBLISHER,
      tripleId,
      atoms: ["delegation", "account"],
      triple: true,
      accountLinks: [],
    });
    expect(state.pinned).toEqual([payload(linkOf(a))]);
    const [atoms, triple] = sentCalls();
    expect(atoms.call).toEqual({
      functionName: "createAtoms",
      args: [
        [stringToHex(URI), stringToHex(a.wallet)],
        [ATOM_COST, ATOM_COST],
      ],
    });
    expect(triple.call).toEqual({
      functionName: "createTriples",
      args: [
        [accountAtom(a.wallet)],
        [world.MANAGER_PREDICATE],
        [linkAtom],
        [TRIPLE_COST + MIN_DEPOSIT],
      ],
    });
    expect(triple.value).toBe(TRIPLE_COST + MIN_DEPOSIT);
  });

  it("writes (wallet, has voting account, VA) at setup when the manifest names the predicate", async () => {
    setup({
      predicates: {
        hasVotingAccountId: HAS_VA,
        hasDelegationManagerId: world.MANAGER_PREDICATE,
      },
    });
    const outcome = await publishThroughManager(payload(linkOf(a)), a.wallet);
    if (!outcome.ok) throw new Error(outcome.message);
    expect(outcome.result.accountLinks.map((t) => t.part)).toEqual([
      "account-links",
      "account-links",
    ]);
    const [, , atoms, triple] = sentCalls();
    expect(atoms.call).toEqual({
      functionName: "createAtoms",
      args: [
        [stringToHex(a.wallet), stringToHex(a.votingAccount)],
        [ATOM_COST, ATOM_COST],
      ],
    });
    expect(triple.call).toEqual({
      functionName: "createTriples",
      args: [
        [accountAtom(a.wallet)],
        [HAS_VA],
        [accountAtom(a.votingAccount)],
        [TRIPLE_COST + MIN_DEPOSIT],
      ],
    });
  });

  it("takes a position on an existing triple it holds nothing on, and creates nothing", async () => {
    const linkAtom = atomId(stringToHex(URI));
    const tripleId = keccak256(
      concat([accountAtom(a.wallet), world.MANAGER_PREDICATE, linkAtom]),
    );
    setup({ existing: [linkAtom, accountAtom(a.wallet), tripleId] });
    const outcome = await publishThroughManager(payload(linkOf(a)), a.wallet);
    if (!outcome.ok) throw new Error(outcome.message);
    expect(outcome.result).toMatchObject({ atoms: null, triple: false });
    expect(sentCalls()).toEqual([
      {
        to: world.CONFIG.multivault,
        value: MIN_DEPOSIT,
        call: {
          functionName: "deposit",
          args: [world.PUBLISHER, tripleId, CURVE, 0n],
        },
      },
    ]);
  });

  it("refuses with predicate-missing where the manifest names no has delegation manager", async () => {
    setup({
      predicates: { hasVotingAccountId: HAS_VA, hasDelegationManagerId: null },
    });
    expect(
      await publishThroughManager(payload(linkOf(a)), a.wallet),
    ).toMatchObject({
      ok: false,
      refusal: { kind: "predicate-missing", label: "has delegation manager" },
      status: 422,
    });
    expect(state.sent).toEqual([]);
  });

  it("refuses a manager link asked for by another account, even a browser key of the wallet", async () => {
    setup();
    expect(
      await publishThroughManager(payload(linkOf(a)), a.key.address),
    ).toMatchObject({
      ok: false,
      refusal: { kind: "not-a-signer", account: a.key.address },
      status: 403,
    });
  });

  it("refuses a disabled manager link with the chain fault", async () => {
    setup({ disabled: [a.link.hash] });
    expect(
      await publishThroughManager(payload(linkOf(a)), a.wallet),
    ).toMatchObject({
      ok: false,
      refusal: { kind: "chain", fault: { kind: "disabled", index: 0 } },
      status: 422,
    });
  });
});

describe("publishThroughManager: a delegation or relay", () => {
  it("writes (L, delegates to, delegate’s wallet), asked for by the owner’s wallet or its browser key", async () => {
    for (const requester of [a.wallet, a.key.address]) {
      setup({ rows: [linkRow(a)] });
      state.sent = [];
      const outcome = await publishThroughManager(
        payload(world.publication("delegation", a, b, aToB)),
        requester,
      );
      if (!outcome.ok) throw new Error(outcome.message);
      const linkAtom = atomId(stringToHex(URI));
      const [, triple] = sentCalls();
      expect(triple.call).toEqual({
        functionName: "createTriples",
        args: [
          [linkAtom],
          [DELEGATES_TO],
          [accountAtom(b.wallet)],
          [TRIPLE_COST + MIN_DEPOSIT],
        ],
      });
      expect(outcome.result.accountLinks).toEqual([]);
    }
  });

  it("refuses a version-1 payload as unreadable (ADR 0047), and anything else that is not a v2 payload", async () => {
    setup({ rows: [linkRow(a)] });
    const v1 = encodePublication({
      chainId: world.CHAIN,
      delegation: aToB,
    }).description;
    for (const p of [v1, "not json", "{}"]) {
      expect(await publishThroughManager(p, a.wallet)).toMatchObject({
        ok: false,
        refusal: { kind: "unreadable" },
        status: 400,
      });
    }
  });

  it("refuses an account that does not sign for the delegator DM", async () => {
    setup({ rows: [linkRow(a)] });
    expect(
      await publishThroughManager(
        payload(world.publication("delegation", a, b, aToB)),
        b.wallet,
      ),
    ).toMatchObject({
      ok: false,
      refusal: { kind: "not-a-signer", account: b.wallet },
      status: 403,
    });
  });

  it("refuses a payload whose delegate is not a DM of the wallet it names", async () => {
    setup({ rows: [linkRow(a)] });
    expect(
      await publishThroughManager(
        payload(world.publication("delegation", a, c, aToB)),
        a.wallet,
      ),
    ).toMatchObject({
      ok: false,
      refusal: {
        kind: "publication",
        fault: {
          kind: "delegate-not-a-manager",
          delegate: b.manager.address,
          wallet: c.wallet,
        },
      },
      status: 422,
    });
  });

  it("refuses a delegation whose owner’s manager link is not published", async () => {
    setup();
    expect(
      await publishThroughManager(
        payload(world.publication("delegation", a, b, aToB)),
        a.wallet,
      ),
    ).toMatchObject({
      ok: false,
      refusal: { kind: "parent-missing" },
      status: 422,
    });
  });

  it("refuses a revoked delegation with the chain fault", async () => {
    setup({ rows: [linkRow(a)], disabled: [aToB.hash] });
    expect(
      await publishThroughManager(
        payload(world.publication("delegation", a, b, aToB)),
        a.wallet,
      ),
    ).toMatchObject({
      ok: false,
      refusal: { kind: "chain", fault: { kind: "disabled", index: 0 } },
      status: 422,
    });
  });

  it("refuses past 40 publications per signing wallet and hour", async () => {
    setup({ rows: [linkRow(c)] });
    const cToB = await world.delegate(c, b);
    const p = payload(world.publication("delegation", c, b, cToB));
    for (let i = 0; i < 40; i++)
      expect((await publishThroughManager(p, c.wallet)).ok).toBe(true);
    expect(await publishThroughManager(p, c.wallet)).toMatchObject({
      ok: false,
      refusal: { kind: "rate-limited" },
      status: 429,
    });
  });
});

describe("publishThroughManager: unavailable is not a refusal (ADR 0027)", () => {
  it("throws a 503 PublisherError when out of funds, and sends nothing", async () => {
    setup({ rows: [linkRow(a)], balance: parseEther("0.01") });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const attempt = publishThroughManager(
      payload(world.publication("delegation", a, b, aToB)),
      a.wallet,
    );
    await expect(attempt).rejects.toBeInstanceOf(PublisherError);
    await expect(attempt).rejects.toMatchObject({ status: 503 });
    expect(state.sent).toEqual([]);
  });

  it("throws a 503 PublisherError when the OWS wallet is not the manifest’s publisher", async () => {
    setup({ rows: [linkRow(a)] });
    state.owsAddress = b.wallet;
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(
      publishThroughManager(payload(linkOf(a)), a.wallet),
    ).rejects.toMatchObject({ status: 503 });
  });
});

describe("withdrawRevoked: version-2 claims (ADRs 0027, 0039, 0053, 0054)", () => {
  const held = (...rows: world.Row[]) => {
    for (const r of rows) state.shares[r.tripleId.toLowerCase()] = 5n;
  };
  const redeemed = () =>
    sentCalls().map(({ call }) => {
      expect(call.functionName).toBe("redeem");
      return call.args[1]; // the term id
    });

  it("withdraws from a delegation whose hash is disabled, and leaves a live one", async () => {
    const aToC = await world.delegate(a, c);
    const revoked = world.row(world.publication("delegation", a, b, aToB), {
      creator: world.PUBLISHER,
    });
    const live = world.row(world.publication("delegation", a, c, aToC), {
      creator: world.PUBLISHER,
    });
    setup({ rows: [revoked, live], disabled: [aToB.hash] });
    held(revoked, live);
    expect(
      await withdrawRevoked([revoked.tripleId, live.tripleId]),
    ).toMatchObject([
      { tripleId: revoked.tripleId, reason: "withdrawn" },
      { tripleId: live.tripleId, reason: "still-active", hash: null },
    ]);
    expect(redeemed()).toEqual([revoked.tripleId]);
    expect(sentCalls()[0].call.args).toEqual([
      world.PUBLISHER,
      revoked.tripleId,
      CURVE,
      5n,
      0n,
    ]);
  });

  it("withdraws from a delegation or relay whose delegate link is disabled (ADR 0039)", async () => {
    const bToC = await world.relay(b, aToB, c);
    const delegation = world.row(world.publication("delegation", a, b, aToB), {
      creator: world.PUBLISHER,
    });
    const relayed = world.row(world.publication("relay", b, c, bToC), {
      creator: world.PUBLISHER,
    });
    setup({ rows: [delegation, relayed], disabled: [c.link.hash] });
    held(delegation, relayed);
    expect(
      (await withdrawRevoked([delegation.tripleId, relayed.tripleId])).map(
        (w) => w.reason,
      ),
    ).toEqual(["still-active", "withdrawn"]);
    expect(redeemed()).toEqual([relayed.tripleId]);
  });

  it("withdraws from a manager link published under has delegation manager once it is disabled", async () => {
    const link = linkRow(a);
    setup({ rows: [link], disabled: [a.link.hash] });
    held(link);
    expect(await withdrawRevoked([link.tripleId])).toMatchObject([
      { reason: "withdrawn" },
    ]);
    expect(redeemed()).toEqual([link.tripleId]);
  });

  it("does not withdraw a row whose signature is void but whose hash is live: a re-signed delegation keeps its hash (ADR 0054)", async () => {
    const void_ = {
      ...aToB,
      signature: (await world.delegate(c, b)).signature,
    };
    const stale = world.row(world.publication("delegation", a, b, void_), {
      creator: world.PUBLISHER,
    });
    setup({ rows: [stale] });
    held(stale);
    expect(await withdrawRevoked([stale.tripleId])).toMatchObject([
      { reason: "still-active" },
    ]);
    expect(state.sent).toEqual([]);
  });

  it("reports no-position, and not-a-delegation for a payload on the wrong side or under another predicate", async () => {
    const revoked = world.row(world.publication("delegation", a, b, aToB), {
      creator: world.PUBLISHER,
    });
    const linkUnderDelegatesTo = world.row(linkOf(a), {
      predicate: DELEGATES_TO,
    });
    const delegationUnderManager = world.row(
      world.publication("delegation", a, b, aToB),
      { predicate: world.MANAGER_PREDICATE },
    );
    setup({
      rows: [revoked, linkUnderDelegatesTo, delegationUnderManager],
      disabled: [aToB.hash, a.link.hash],
    });
    held(linkUnderDelegatesTo, delegationUnderManager);
    expect(
      (
        await withdrawRevoked([
          revoked.tripleId,
          linkUnderDelegatesTo.tripleId,
          delegationUnderManager.tripleId,
        ])
      ).map((w) => w.reason),
    ).toEqual(["no-position", "not-a-delegation", "not-a-delegation"]);
    expect(state.sent).toEqual([]);
  });
});
