// @vitest-environment node
import {
  concat,
  createWalletClient,
  custom,
  decodeFunctionData,
  getAddress,
  keccak256,
  stringToHex,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";

import { multivaultV2Abi } from "../intuition/abi";
import { MANAGER_VERSIONS } from "../quests/resolution";
import type { GraphqlRequest } from "../quests/schedule";
import * as world from "../test/manager-world";
import { deriveDelegationManager } from "./delegation-manager";
import { buildDelegation, buildRelay } from "./delegations";
import { signDelegationWithKey } from "./manager-key";
import {
  accountLinkTriples,
  checkManagerPublication,
  DELEGATES_TO_LABEL,
  decodeManagerPublication,
  decodePublication,
  encodeManagerPublication,
  encodePublication,
  prepareAccountLinks,
  prepareManagerLinkPublication,
  prepareManagerPublication,
  preparePublication,
  resolveDelegatesTo,
  signsForDelegator,
  type ManagerPublication,
  type PinThing,
} from "./publication";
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

let aToB: SignedDelegation;
let bToC: SignedDelegation;

beforeAll(async () => {
  const vaA = (await deriveVotingAccount(CHAIN, A.address)).address;
  aToB = await signDelegation(
    walletOf(A),
    buildDelegation({
      config: CONFIG,
      ownerVotingAccount: vaA,
      ownerWallet: A.address,
      delegateWallet: B.address,
      domainId: CONFIG.collectionId,
      capPerQuest: 10n ** 18n,
      expiresAt: 1_900_000_000n,
    }),
    CHAIN,
  );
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

describe("encodePublication / decodePublication", () => {
  it("round-trips a signed delegation, hash recomputed", () => {
    const thing = encodePublication({ chainId: CHAIN, delegation: aToB });
    expect(thing.name).toBe(`Quest delegation ${aToB.hash}`);
    expect(thing.image).toBe("");
    expect(thing.url).toBe("");
    expect(decodePublication(thing.description)).toEqual({
      chainId: CHAIN,
      delegation: aToB,
    });
  });

  it("names a relay as a relay and keeps it under the pin route’s 5000 characters", () => {
    const thing = encodePublication({ chainId: CHAIN, delegation: bToC });
    expect(thing.name).toBe(`Quest relay ${bToC.hash}`);
    expect(thing.description.length).toBeLessThanOrEqual(5000);
    expect(decodePublication(thing.description)).toEqual({
      chainId: CHAIN,
      delegation: bToC,
    });
  });

  it("leaves the redeemer’s args and the stored hash out of the payload", () => {
    const withArgs = {
      ...aToB,
      caveats: aToB.caveats.map((c) => ({ ...c, args: "0x1234" as Hex })),
    };
    const { description } = encodePublication({
      chainId: CHAIN,
      delegation: withArgs,
    });
    // read the payload's fields, not its text: a random salt or signature may hold any digits
    const payload = JSON.parse(description) as {
      delegation: Record<string, unknown> & {
        caveats: Array<Record<string, unknown>>;
      };
    }; // encodePublication's JSON
    expect(payload.delegation).not.toHaveProperty("hash");
    for (const caveat of payload.delegation.caveats)
      expect(caveat).not.toHaveProperty("args");
    expect(
      decodePublication(description)?.delegation.caveats.every(
        (c) => c.args === "0x",
      ),
    ).toBe(true);
  });

  it("refuses to publish an unsigned delegation", () => {
    expect(() =>
      encodePublication({
        chainId: CHAIN,
        delegation: { ...aToB, signature: "0x" },
      }),
    ).toThrow("Only a signed delegation is published");
  });

  it("reads anything else as unreadable (null)", () => {
    const good = JSON.parse(
      encodePublication({ chainId: CHAIN, delegation: aToB }).description,
    );
    const bad: unknown[] = [
      null,
      undefined,
      "",
      "not json",
      "[]",
      JSON.stringify({ ...good, type: "something-else" }),
      JSON.stringify({ ...good, version: 2 }),
      JSON.stringify({ ...good, chainId: -1 }),
      JSON.stringify({
        ...good,
        delegation: { ...good.delegation, delegate: "B" },
      }),
      JSON.stringify({
        ...good,
        delegation: { ...good.delegation, signature: "0x" },
      }),
      JSON.stringify({
        ...good,
        delegation: {
          ...good.delegation,
          caveats: [{ enforcer: CONFIG.enforcer }],
        },
      }),
    ];
    for (const description of bad) {
      expect(
        decodePublication(description as string | null | undefined),
      ).toBeNull();
    }
  });
});

/** The indexer at the network boundary: atoms by label. */
const graphWithAtoms =
  (atoms: Array<{ term_id: string; type: string }>): GraphqlRequest =>
  async (_query, variables) => {
    expect(variables).toMatchObject({ label: DELEGATES_TO_LABEL });
    return {
      atoms: atoms.map((a) => ({
        ...a,
        label: DELEGATES_TO_LABEL,
        image: null,
        data: "ipfs://x",
        created_at: "now",
        creator_id: A.address,
      })),
    };
  };

describe("resolveDelegatesTo", () => {
  it("resolves the predicate’s term_id at runtime, a structured atom before a plain string", async () => {
    const gql = graphWithAtoms([
      { term_id: `0x${"01".repeat(32)}`, type: "TextObject" },
      { term_id: PREDICATE, type: "Thing" },
    ]);
    expect(await resolveDelegatesTo(gql)).toEqual({
      kind: "found",
      predicateId: PREDICATE,
    });
  });

  it("is predicate-missing when no structured atom carries the label (plan, open point 1)", async () => {
    expect(await resolveDelegatesTo(graphWithAtoms([]))).toEqual({
      kind: "predicate-missing",
      label: DELEGATES_TO_LABEL,
    });
    expect(
      await resolveDelegatesTo(
        graphWithAtoms([{ term_id: PREDICATE, type: "TextObject" }]),
      ),
    ).toEqual({
      kind: "predicate-missing",
      label: DELEGATES_TO_LABEL,
    });
  });

  it("rejects a response that is not the atoms list", async () => {
    await expect(
      resolveDelegatesTo(async () => ({ atoms: [{ term_id: "nope" }] })),
    ).rejects.toThrow(ZodError);
  });
});

const ATOM_COST = 1_000_000_001_000_000n;
const TRIPLE_COST = 1_000_000_002_000_000n;
const atomIdOf = (data: Hex) => keccak256(data);

/** MultiVault reads at the network boundary; `existing` are the term ids already created. */
const vaultReads = (existing: Hex[] = []) => {
  const previews: Array<{ functionName: string; args: readonly unknown[] }> =
    [];
  const client = {
    readContract: async ({
      address,
      functionName,
      args = [],
    }: {
      address: Address;
      functionName: string;
      args?: readonly unknown[];
    }) => {
      expect(address).toBe(CONFIG.multivault);
      switch (functionName) {
        case "getAtomCost":
          return ATOM_COST;
        case "getTripleCost":
          return TRIPLE_COST;
        case "calculateAtomId":
          return atomIdOf(args[0] as Hex); // the atom data
        case "calculateTripleId":
          return keccak256(concat(args as Hex[])); // subject, predicate, object
        case "isTermCreated":
          return existing.includes(args[0] as Hex); // the term id
        case "previewAtomCreate":
        case "previewTripleCreate":
          previews.push({ functionName, args });
          return [0n, 0n, 0n];
        default:
          throw new Error(`unexpected read ${functionName}`);
      }
    },
  } as unknown as PublicClient; // only `readContract` is reached
  return { client, previews };
};

const URI = "ipfs://bafkreidelegation";

describe("preparePublication", () => {
  const prepare = (client: PublicClient, pin: PinThing = async () => URI) =>
    preparePublication({
      client,
      pin,
      multivault: CONFIG.multivault,
      predicateId: PREDICATE,
      publication: { chainId: CHAIN, delegation: aToB },
    });

  const delegationAtom = atomIdOf(stringToHex(URI));
  const accountAtom = atomIdOf(stringToHex(getAddress(B.address)));
  const tripleId = keccak256(concat([delegationAtom, PREDICATE, accountAtom]));

  it("pins the payload as a Thing, then creates the atoms and the triple at the costs read on chain", async () => {
    const pinned: unknown[] = [];
    const { client, previews } = vaultReads();
    const plan = await prepare(client, async (thing) => {
      pinned.push(thing);
      return URI;
    });
    expect(pinned).toEqual([
      encodePublication({ chainId: CHAIN, delegation: aToB }),
    ]);
    expect(plan).toMatchObject({
      kind: "ready",
      delegationAtomId: delegationAtom,
      tripleId,
    });
    if (plan.kind !== "ready") return;

    const [atoms, triple] = plan.calls;
    expect(plan.calls).toHaveLength(2);
    expect(atoms.to).toBe(CONFIG.multivault);
    expect(atoms.value).toBe(2n * ATOM_COST);
    expect(
      decodeFunctionData({ abi: multivaultV2Abi, data: atoms.data! }),
    ).toEqual({
      functionName: "createAtoms",
      args: [
        [stringToHex(URI), stringToHex(getAddress(B.address))],
        [ATOM_COST, ATOM_COST],
      ],
    });
    expect(triple.value).toBe(TRIPLE_COST);
    expect(
      decodeFunctionData({ abi: multivaultV2Abi, data: triple.data! }),
    ).toEqual({
      functionName: "createTriples",
      args: [[delegationAtom], [PREDICATE], [accountAtom], [TRIPLE_COST]],
    });
    // every creation is previewed at the exact assets it sends (intuition skill)
    expect(previews).toEqual([
      { functionName: "previewAtomCreate", args: [delegationAtom, ATOM_COST] },
      { functionName: "previewAtomCreate", args: [accountAtom, ATOM_COST] },
      { functionName: "previewTripleCreate", args: [tripleId, TRIPLE_COST] },
    ]);
  });

  it("skips the delegate’s account atom when it exists", async () => {
    const plan = await prepare(vaultReads([accountAtom]).client);
    if (plan.kind !== "ready") throw new Error("expected a plan");
    expect(plan.calls[0].value).toBe(ATOM_COST);
    expect(
      decodeFunctionData({ abi: multivaultV2Abi, data: plan.calls[0].data! })
        .args,
    ).toEqual([[stringToHex(URI)], [ATOM_COST]]);
  });

  it("sends only the triple when both atoms exist, nothing when the triple exists too", async () => {
    const onlyTriple = await prepare(
      vaultReads([accountAtom, delegationAtom]).client,
    );
    if (onlyTriple.kind !== "ready") throw new Error("expected a plan");
    expect(
      onlyTriple.calls.map(
        (c) =>
          decodeFunctionData({ abi: multivaultV2Abi, data: c.data! })
            .functionName,
      ),
    ).toEqual(["createTriples"]);
    const nothing = await prepare(
      vaultReads([accountAtom, delegationAtom, tripleId]).client,
    );
    expect(nothing).toMatchObject({ kind: "ready", calls: [] });
  });

  it("is pin-failed when the pin route fails or returns no ipfs:// URI, with no transaction", async () => {
    const { client } = vaultReads();
    expect(
      await prepare(client, async () => {
        throw new Error("Could not save: HTTP 401");
      }),
    ).toEqual({ kind: "pin-failed", reason: "Could not save: HTTP 401" });
    expect(await prepare(client, async () => "https://example.com/x")).toEqual({
      kind: "pin-failed",
      reason: "The pin returned no ipfs:// URI",
    });
  });
});

describe("payload version 2: chains through the delegation manager (ADRs 0041, 0047)", () => {
  let a: world.Member;
  let b: world.Member;
  let c: world.Member;
  let aToB: SignedDelegation;
  let bToC: SignedDelegation;

  beforeAll(async () => {
    [a, b, c] = await Promise.all([
      world.member(0),
      world.member(1),
      world.member(2),
    ]);
    aToB = await world.delegate(a, b);
    bToC = await world.relay(b, aToB, c);
  });

  const check = (p: ManagerPublication, members = [a, b, c]) =>
    checkManagerPublication(world.chainReads(members).client, world.CONFIG, p);

  describe("encodeManagerPublication / decodeManagerPublication", () => {
    it("round-trips a delegation, a relay and a manager link with their kind and both wallets", () => {
      for (const p of [
        world.publication("delegation", a, b, aToB),
        world.publication("relay", b, c, bToC),
        world.publication("manager-link", a, a, a.link),
      ]) {
        const thing = encodeManagerPublication(p);
        expect(thing.description.length).toBeLessThanOrEqual(5000);
        expect(JSON.parse(thing.description)).toMatchObject({
          type: "quest-delegation",
          version: 2,
          kind: p.kind,
        });
        expect(decodeManagerPublication(thing.description)).toEqual(p);
      }
      expect(
        encodeManagerPublication(
          world.publication("manager-link", a, a, a.link),
        ).name,
      ).toBe(`Quest manager link ${a.link.hash}`);
      expect(
        encodeManagerPublication(world.publication("relay", b, c, bToC)).name,
      ).toBe(`Quest relay ${bToC.hash}`);
    });

    it("reads a version-1 payload as unreadable (ADR 0047)", () => {
      const v1 = encodePublication({
        chainId: CHAIN,
        delegation: aToB,
      }).description;
      expect(decodeManagerPublication(v1)).toBeNull();
    });

    it("reads a kind its authority contradicts, or a malformed payload, as unreadable", () => {
      const good = JSON.parse(
        encodeManagerPublication(world.publication("delegation", a, b, aToB))
          .description,
      );
      const bad = [
        JSON.stringify({ ...good, kind: "manager-link" }),
        JSON.stringify({ ...good, kind: "other" }),
        JSON.stringify({ ...good, from: "A" }),
        JSON.stringify({ ...good, to: undefined }),
        JSON.stringify({ ...good, version: 3 }),
        JSON.stringify({
          ...good,
          delegation: { ...good.delegation, signature: "0x" },
        }),
      ];
      for (const description of bad)
        expect(decodeManagerPublication(description)).toBeNull();
      const link = JSON.parse(
        encodeManagerPublication(
          world.publication("manager-link", a, a, a.link),
        ).description,
      );
      expect(
        decodeManagerPublication(
          JSON.stringify({ ...link, kind: "delegation" }),
        ),
      ).toBeNull();
    });

    it("refuses to encode an unsigned link or a kind its authority contradicts", () => {
      expect(() =>
        encodeManagerPublication(
          world.publication("delegation", a, b, { ...aToB, signature: "0x" }),
        ),
      ).toThrow("Only a signed delegation is published");
      expect(() =>
        encodeManagerPublication(world.publication("manager-link", a, a, aToB)),
      ).toThrow("A manager link does not have this authority");
      expect(() =>
        encodeManagerPublication(world.publication("relay", a, a, a.link)),
      ).toThrow("A relay does not have this authority");
    });
  });

  describe("checkManagerPublication", () => {
    it("accepts a delegation, a relay and a manager link that name the delegate’s wallet", async () => {
      expect(await check(world.publication("delegation", a, b, aToB))).toEqual({
        ok: true,
      });
      expect(await check(world.publication("relay", b, c, bToC))).toEqual({
        ok: true,
      });
      expect(
        await check(world.publication("manager-link", a, a, a.link)),
      ).toEqual({ ok: true });
    });

    it("accepts a delegate named by a DM of a later version (v1..MANAGER_VERSIONS)", async () => {
      const v3 = await deriveDelegationManager(CHAIN, b.wallet, 3);
      const moved = { ...b, manager: v3 };
      const toV3 = await world.delegate(a, moved);
      expect(await check(world.publication("delegation", a, b, toV3))).toEqual({
        ok: true,
      });
      const v6 = await deriveDelegationManager(
        CHAIN,
        b.wallet,
        MANAGER_VERSIONS + 1,
      );
      const tooFar = await world.delegate(a, { ...b, manager: v6 });
      expect(
        await check(world.publication("delegation", a, b, tooFar)),
      ).toEqual({
        ok: false,
        fault: {
          kind: "delegate-not-a-manager",
          delegate: v6.address,
          wallet: b.wallet,
        },
      });
    });

    it("refuses a delegate that is not a DM of the wallet the triple names", async () => {
      expect(await check(world.publication("delegation", a, c, aToB))).toEqual({
        ok: false,
        fault: {
          kind: "delegate-not-a-manager",
          delegate: b.manager.address,
          wallet: c.wallet,
        },
      });
    });

    it("refuses a delegator that is not a DM of the signing wallet, or a delegation whose terms name another owner", async () => {
      expect(await check(world.publication("relay", c, c, bToC))).toEqual({
        ok: false,
        fault: {
          kind: "delegator-not-a-manager",
          delegator: b.manager.address,
          wallet: c.wallet,
        },
      });
      expect(
        await check({
          ...world.publication("delegation", a, b, aToB),
          from: b.wallet,
        }),
      ).toMatchObject({
        ok: false,
        fault: { kind: "not-the-owner" },
      });
    });

    it("refuses a bad signature: not by a signer of the delegator DM", async () => {
      const forged = await signDelegationWithKey(c.key, aToB, CHAIN);
      expect(
        await check(world.publication("delegation", a, b, forged)),
      ).toEqual({ ok: false, fault: { kind: "bad-signature" } });
      // an undeployed delegator DM answers nothing: a refusal
      expect(
        await check(world.publication("delegation", a, b, aToB), [b, c]),
      ).toEqual({ ok: false, fault: { kind: "bad-signature" } });
    });

    it("refuses a manager link that is not the wallet’s own, or that names another wallet as object", async () => {
      expect(
        await check(world.publication("manager-link", a, b, a.link)),
      ).toMatchObject({ ok: false, fault: { kind: "not-the-owner" } });
      expect(
        await check({ ...world.publication("manager-link", b, b, a.link) }),
      ).toEqual({
        ok: false,
        fault: { kind: "manager-link", reason: "wrong-wallet" },
      });
    });

    it("refuses a publication for another chain", async () => {
      expect(
        await check({
          ...world.publication("delegation", a, b, aToB),
          chainId: 1155,
        }),
      ).toEqual({
        ok: false,
        fault: { kind: "other-chain", chainId: 1155 },
      });
    });
  });

  describe("signsForDelegator: what the publisher asks of the account that asks to publish", () => {
    it("is true for a signer of the delegator DM (the wallet or its browser key), false for anyone else", async () => {
      const { client } = world.chainReads([a, b, c]);
      const p = world.publication("delegation", a, b, aToB);
      expect(await signsForDelegator(client, p, a.key.address)).toBe(true);
      expect(await signsForDelegator(client, p, a.wallet)).toBe(true);
      expect(await signsForDelegator(client, p, b.key.address)).toBe(false);
    });

    it("is the wallet itself for a manager link, and false where the DM does not exist", async () => {
      const { client } = world.chainReads([b, c]);
      const link = world.publication("manager-link", a, a, a.link);
      expect(await signsForDelegator(client, link, a.wallet)).toBe(true);
      expect(await signsForDelegator(client, link, a.key.address)).toBe(false);
      expect(
        await signsForDelegator(
          client,
          world.publication("delegation", a, b, aToB),
          a.key.address,
        ),
      ).toBe(false);
    });
  });

  describe("prepareManagerPublication", () => {
    it("names the delegate’s wallet as the triple’s object, not its DM (ADR 0041)", async () => {
      const { client } = vaultReads();
      const p = world.publication("delegation", a, b, aToB);
      const plan = await prepareManagerPublication({
        client,
        pin: async () => URI,
        multivault: CONFIG.multivault,
        predicateId: PREDICATE,
        publication: p,
      });
      if (plan.kind !== "ready") throw new Error("expected a plan");
      const walletAtom = atomIdOf(stringToHex(getAddress(b.wallet)));
      expect(
        decodeFunctionData({ abi: multivaultV2Abi, data: plan.calls[0].data! })
          .args[0],
      ).toEqual([stringToHex(URI), stringToHex(getAddress(b.wallet))]);
      expect(
        decodeFunctionData({ abi: multivaultV2Abi, data: plan.calls[1].data! })
          .args,
      ).toEqual([
        [atomIdOf(stringToHex(URI))],
        [PREDICATE],
        [walletAtom],
        [TRIPLE_COST],
      ]);
    });

    it("refuses a manager link: it goes under has delegation manager (ADR 0053)", async () => {
      const { client } = vaultReads();
      const link = world.publication("manager-link", a, a, a.link);
      expect(() =>
        prepareManagerPublication({
          client,
          pin: async () => URI,
          multivault: CONFIG.multivault,
          predicateId: PREDICATE,
          publication: link,
        }),
      ).toThrow(/has delegation manager/);
    });
  });

  describe("prepareManagerLinkPublication: (wallet, has delegation manager, L) (ADR 0053)", () => {
    const HAS_DM: Hex = `0x${"a2".repeat(32)}`;

    it("pins the v2 payload and writes the wallet as subject, the payload atom as object", async () => {
      const { client, previews } = vaultReads();
      const pinned: string[] = [];
      const link = world.publication("manager-link", a, a, a.link);
      const plan = await prepareManagerLinkPublication({
        client,
        pin: async (thing) => {
          pinned.push(thing.description);
          return URI;
        },
        multivault: CONFIG.multivault,
        predicateId: HAS_DM,
        publication: link,
        stake: 7n,
      });
      if (plan.kind !== "ready") throw new Error("expected a plan");
      expect(pinned).toEqual([encodeManagerPublication(link).description]);
      const walletAtom = atomIdOf(stringToHex(getAddress(a.wallet)));
      const linkAtom = atomIdOf(stringToHex(URI));
      expect(plan.parts).toEqual([
        { kind: "atoms", atoms: ["delegation", "account"] },
        { kind: "triple" },
      ]);
      expect(plan.tripleId).toBe(
        keccak256(concat([walletAtom, HAS_DM, linkAtom])),
      );
      expect(
        decodeFunctionData({ abi: multivaultV2Abi, data: plan.calls[1].data! })
          .args,
      ).toEqual([[walletAtom], [HAS_DM], [linkAtom], [TRIPLE_COST + 7n]]);
      expect(plan.calls[1].value).toBe(TRIPLE_COST + 7n);
      expect(previews.map((p) => p.functionName)).toEqual([
        "previewAtomCreate",
        "previewAtomCreate",
        "previewTripleCreate",
      ]);
    });

    it("refuses a delegation or relay: they go under delegates to", async () => {
      const { client } = vaultReads();
      const p = world.publication("delegation", a, b, aToB);
      expect(() =>
        prepareManagerLinkPublication({
          client,
          pin: async () => URI,
          multivault: CONFIG.multivault,
          predicateId: HAS_DM,
          publication: p,
        }),
      ).toThrow(/Only a manager link/);
    });
  });

  describe("account links: (wallet, has voting account, VA); the DM is named by the manager link (ADR 0053)", () => {
    const HAS_VA: Hex = `0x${"a1".repeat(32)}`;
    const HAS_DM: Hex = `0x${"a2".repeat(32)}`;

    it("builds the voting-account triple when the manifest names its predicate, never a DM triple", () => {
      expect(
        accountLinkTriples({
          predicates: {
            hasVotingAccountId: HAS_VA,
            hasDelegationManagerId: HAS_DM,
          },
          wallet: a.wallet,
          votingAccount: a.votingAccount,
        }),
      ).toEqual([
        {
          kind: "voting-account",
          subject: a.wallet,
          predicateId: HAS_VA,
          object: a.votingAccount,
        },
      ]);
    });

    it("builds nothing when the manifest does not name has voting account", () => {
      const args = { wallet: a.wallet, votingAccount: a.votingAccount };
      expect(
        accountLinkTriples({
          ...args,
          predicates: {
            hasVotingAccountId: null,
            hasDelegationManagerId: null,
          },
        }),
      ).toEqual([]);
      expect(
        accountLinkTriples({
          ...args,
          predicates: {
            hasVotingAccountId: null,
            hasDelegationManagerId: HAS_DM,
          },
        }),
      ).toEqual([]);
    });

    it("creates the missing account atoms, then the missing triple, previewed at the costs read on chain", async () => {
      const triples = accountLinkTriples({
        predicates: {
          hasVotingAccountId: HAS_VA,
          hasDelegationManagerId: HAS_DM,
        },
        wallet: a.wallet,
        votingAccount: a.votingAccount,
      });
      const data = (x: Address) => stringToHex(getAddress(x));
      const walletAtom = atomIdOf(data(a.wallet));
      const vaAtom = atomIdOf(data(a.votingAccount));
      const { client, previews } = vaultReads([walletAtom]);
      const calls = await prepareAccountLinks({
        client,
        multivault: CONFIG.multivault,
        triples,
        stake: 3n,
      });
      expect(calls).toHaveLength(2);
      expect(calls[0]).toMatchObject({
        to: CONFIG.multivault,
        value: ATOM_COST,
      });
      expect(
        decodeFunctionData({ abi: multivaultV2Abi, data: calls[0].data! }),
      ).toEqual({
        functionName: "createAtoms",
        args: [[data(a.votingAccount)], [ATOM_COST]],
      });
      expect(calls[1].value).toBe(TRIPLE_COST + 3n);
      expect(
        decodeFunctionData({ abi: multivaultV2Abi, data: calls[1].data! }),
      ).toEqual({
        functionName: "createTriples",
        args: [[walletAtom], [HAS_VA], [vaAtom], [TRIPLE_COST + 3n]],
      });
      expect(previews.map((p) => p.functionName)).toEqual([
        "previewAtomCreate",
        "previewTripleCreate",
      ]);
      const vaTriple = keccak256(concat([walletAtom, HAS_VA, vaAtom]));
      expect(
        await prepareAccountLinks({
          client: vaultReads([walletAtom, vaAtom, vaTriple]).client,
          multivault: CONFIG.multivault,
          triples,
        }),
      ).toEqual([]);
      expect(
        await prepareAccountLinks({
          client,
          multivault: CONFIG.multivault,
          triples: [],
        }),
      ).toEqual([]);
    });
  });
});
