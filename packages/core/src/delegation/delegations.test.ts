// @vitest-environment node
import {
  ANY_BENEFICIARY,
  ROOT_AUTHORITY,
  type Delegation,
} from "@metamask/smart-accounts-kit";
import { getDelegationHashOffchain } from "@metamask/smart-accounts-kit/utils";
import {
  encodePacked,
  getAddress,
  hexToBigInt,
  parseEther,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
} from "viem";
import { describe, expect, it } from "vitest";

import { deriveDelegationAccount } from "./delegation-account";
import {
  buildDelegation,
  buildRelay,
  delegationTerms,
  expiryCaveat,
  expiryOf,
  validAfterOf,
} from "./delegations";
import { FRAMEWORK } from "./framework";
import { createManagerKey, signDelegationWithKey } from "./manager-key";
import {
  buildManagerLink,
  delegateLinkOf,
  managerLinkHash,
  type DelegateLink,
} from "./manager-link";
import {
  decodeEnforcerTerms,
  encodeLinkedTerms,
  encodeQuestVoteTerms,
  LINKED_TERMS_LENGTH,
  type QuestVoteEnforcerConfig,
} from "./quest-vote-enforcer";
import { deriveVotingAccount } from "./voting-account";

const CHAIN = 13579;
// Placeholders: test ids, never the deployed ones.
const CONFIG: QuestVoteEnforcerConfig = {
  chainId: CHAIN,
  multivault: "0xF76d6976DeBFbB012ebc53e925BC4AEFCaA7C6c6",
  enforcer: "0x5555555555555555555555555555555555555555",
  collectionId: `0x${"c0".repeat(32)}`,
  bestOfId: `0x${"b0".repeat(32)}`,
  startsOnId: `0x${"51".repeat(32)}`,
  endsOnId: `0x${"e0".repeat(32)}`,
};
const QUEST: Hex = `0x${"0a".repeat(32)}`;
const OTHER_QUEST: Hex = `0x${"0b".repeat(32)}`;
const TWO = parseEther("2");
/** 2027-01-15T08:00:00Z, unix seconds. */
const SIGNED = 1_800_000_000n;

// Three wallets: A owns the voice, B carries it, C receives the relay.
const A = getAddress("0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
const B = getAddress("0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");
const C = getAddress("0xcccccccccccccccccccccccccccccccccccccccc");

const dmA = await deriveDelegationAccount(CHAIN, A);
const dmB = await deriveDelegationAccount(CHAIN, B);
const dmC = await deriveDelegationAccount(CHAIN, C);
const vaA = (await deriveVotingAccount(CHAIN, A)).address;
const linkOf = (wallet: Address, manager: typeof dmA) =>
  buildManagerLink({ config: CONFIG, wallet, capPerQuest: TWO, manager });
const linkA = await linkOf(A, dmA);
const linkB = await linkOf(B, dmB);
const linkC = await linkOf(C, dmC);

async function delegateLink(
  wallet: Address,
  link: Delegation,
): Promise<DelegateLink> {
  const result = await delegateLinkOf(CONFIG, wallet, link);
  if (!result.ok) throw new Error(result.reason);
  return result.delegateLink;
}
const linkHashB = await delegateLink(B, linkB);
const linkHashC = await delegateLink(C, linkC);

const delegation = (
  over: Partial<Parameters<typeof buildDelegation>[0]> = {},
) =>
  buildDelegation({
    config: CONFIG,
    managerLink: linkA,
    delegateManager: dmB.address,
    delegateLink: linkHashB,
    domainId: CONFIG.collectionId,
    capPerQuest: TWO,
    ...over,
  });

const relay = (
  parent: Delegation,
  over: Partial<Parameters<typeof buildRelay>[0]> = {},
) =>
  buildRelay({
    config: CONFIG,
    parent,
    carrierManager: dmB.address,
    nextManager: dmC.address,
    delegateLink: linkHashC,
    ...over,
  });

describe('buildDelegation: the owner’s delegation account to the delegate’s (spec "Chains", ADR 0039)', () => {
  it("goes from the owner’s DA to the delegate’s DA, the owner’s manager link as authority, unsigned", () => {
    const d = delegation();
    expect([d.delegator, d.delegate, d.authority, d.signature]).toEqual([
      dmA.address,
      dmB.address,
      managerLinkHash(linkA),
      "0x",
    ]);
  });

  it("signs 160-byte QuestVoteEnforcer terms: the owner’s wallet, the domain, the cap, no manager, the delegate’s link", () => {
    const d = delegation({ domainId: QUEST, capPerQuest: parseEther("1") });
    expect(d.caveats.map((c) => c.enforcer)).toEqual([CONFIG.enforcer]);
    expect(d.caveats[0].terms).toBe(
      encodeLinkedTerms({
        wallet: A,
        domainId: QUEST,
        capPerQuest: parseEther("1"),
        manager: zeroAddress,
        delegateLink: linkHashB,
      }),
    );
    expect(decodeEnforcerTerms(d.caveats[0].terms)?.kind).toBe("linked");
    expect(expiryOf(d)).toBeNull();
  });

  it("names a zero delegate link when the delegate has not onboarded: the enforcer checks nothing", () => {
    const d = delegation({ delegateLink: null });
    expect(delegationTerms(d, CONFIG)).toEqual({
      wallet: A,
      domainId: CONFIG.collectionId,
      capPerQuest: TWO,
      delegateLink: zeroHash,
    });
  });

  it("expires, when the delegator sets one, through the standard TimestampEnforcer: valid before that second, no start bound", () => {
    const d = delegation({ expiresAt: SIGNED + 60n });
    expect(d.caveats.map((c) => c.enforcer)).toEqual([
      CONFIG.enforcer,
      FRAMEWORK.enforcers.timestamp,
    ]);
    // TimestampEnforcer terms: uint128 after, uint128 before (delegation-framework v1.3.0)
    expect(d.caveats[1].terms).toBe(
      encodePacked(["uint128", "uint128"], [0n, SIGNED + 60n]),
    );
    expect(expiryOf(d)).toBe(SIGNED + 60n);
    expect(expiryOf({ ...d, caveats: [d.caveats[0]] })).toBeNull();
  });

  it("reads a TimestampEnforcer start bound when a delegation carries one", () => {
    const d = delegation();
    const bounded = {
      ...d,
      caveats: [
        d.caveats[0],
        {
          ...expiryCaveat(1n),
          terms: encodePacked(["uint128", "uint128"], [1_700_000_000n, 0n]),
        },
      ],
    };
    expect(validAfterOf(bounded)).toBe(1_700_000_000n);
    expect(expiryOf(bounded)).toBeNull();
    expect(validAfterOf(delegation({ expiresAt: 5n }))).toBeNull();
  });

  it("gives every delegation its own salt: disableDelegation blacklists a hash forever", () => {
    const salts = new Set(Array.from({ length: 10 }, () => delegation().salt));
    expect(salts.size).toBe(10);
    for (const salt of salts) expect(hexToBigInt(salt)).toBeGreaterThan(0n);
  });

  it.each<[string, Partial<Parameters<typeof buildDelegation>[0]>, string]>([
    [
      "ANY_DELEGATE",
      { delegateManager: ANY_BENEFICIARY as Address }, // the SDK types it as a plain string
      "A voice is never delegated to ANY_DELEGATE",
    ],
    [
      "the zero address",
      { delegateManager: zeroAddress },
      "A voice is never delegated to the zero address",
    ],
    [
      "the owner’s own DA",
      { delegateManager: dmA.address },
      `A voice is not delegated back to ${dmA.address}`,
    ],
    [
      "the owner’s own wallet",
      { delegateManager: A },
      `A voice is not delegated back to ${A}`,
    ],
    [
      "the owner’s own voting account",
      { delegateManager: vaA },
      `A voice is not delegated back to ${vaA}`,
    ],
    [
      "a zero cap",
      { capPerQuest: 0n },
      "A delegation’s cap per quest is above zero",
    ],
    [
      "a zero domain",
      { domainId: zeroHash },
      "A Quest delegation names a domain atom",
    ],
    [
      "an expiry at zero",
      { expiresAt: 0n },
      "Not an expiry TimestampEnforcer takes",
    ],
    [
      "an expiry past uint128",
      { expiresAt: 2n ** 128n },
      "Not an expiry TimestampEnforcer takes",
    ],
  ])("refuses %s", (_label, over, message) => {
    expect(() => delegation(over)).toThrow(message);
  });

  it("refuses an authority that is not a manager link: a delegation hangs below the owner’s manager link", () => {
    const notALink = {
      ...linkA,
      caveats: [
        {
          ...linkA.caveats[0],
          terms: encodeQuestVoteTerms({
            wallet: A,
            domainId: CONFIG.collectionId,
            capPerQuest: TWO,
          }),
        },
      ],
    };
    expect(() => delegation({ managerLink: notALink })).toThrow(/manager link/);
    expect(() =>
      delegation({ managerLink: { ...linkA, delegate: dmB.address } }),
    ).toThrow(/manager link/);
  });
});

describe("buildRelay: a carrier’s DA passes a voice on to the next DA (ADR 0004)", () => {
  it("goes from the carrier’s DA to the next DA, its parent’s hash as authority", () => {
    const parent = delegation();
    const r = relay(parent);
    expect([r.delegator, r.delegate, r.authority, r.signature]).toEqual([
      dmB.address,
      dmC.address,
      getDelegationHashOffchain(parent),
      "0x",
    ]);
  });

  it("keeps the owner’s wallet, the parent’s domain and cap by default, and names the next DA’s link", () => {
    const r = relay(delegation());
    expect(r.caveats[0].terms.length).toBe(2 + 2 * LINKED_TERMS_LENGTH);
    expect(delegationTerms(r, CONFIG)).toEqual({
      wallet: A,
      domainId: CONFIG.collectionId,
      capPerQuest: TWO,
      delegateLink: linkHashC,
    });
    expect(
      delegationTerms(relay(delegation(), { delegateLink: null }), CONFIG)
        ?.delegateLink,
    ).toBe(zeroHash);
  });

  it("may narrow the collection to one quest and lower the cap", () => {
    const r = relay(delegation(), {
      domainId: QUEST,
      capPerQuest: parseEther("0.5"),
    });
    expect(delegationTerms(r, CONFIG)).toEqual({
      wallet: A,
      domainId: QUEST,
      capPerQuest: parseEther("0.5"),
      delegateLink: linkHashC,
    });
  });

  it("may set its own expiry, with a fresh salt", () => {
    const parent = delegation();
    const r = relay(parent, { expiresAt: SIGNED + 60n });
    expect(expiryOf(r)).toBe(SIGNED + 60n);
    expect(r.salt).not.toBe(relay(parent).salt);
  });

  it("relays a relay, and a key-signed parent: authority is the parent’s hash, the signature not part of it", async () => {
    const signed = await signDelegationWithKey(
      createManagerKey(),
      delegation(),
      CHAIN,
    );
    const r1 = relay(signed);
    expect(r1.authority).toBe(signed.hash);
    const r2 = buildRelay({
      config: CONFIG,
      parent: r1,
      carrierManager: dmC.address,
      nextManager: dmB.address,
      delegateLink: linkHashB,
    });
    expect(r2.authority).toBe(getDelegationHashOffchain(r1));
    expect(delegationTerms(r2, CONFIG)?.wallet).toBe(A);
  });

  const NARROWS =
    "A relay keeps its parent’s domain or narrows the collection to one quest";
  const CAPPED = "A relay’s cap is above zero and at most its parent’s";
  it.each<[string, Partial<Parameters<typeof buildRelay>[0]>, string]>([
    [
      "a wider domain: one quest back to the collection",
      { domainId: CONFIG.collectionId },
      NARROWS,
    ],
    ["another quest", { domainId: OTHER_QUEST }, NARROWS],
    ["a higher cap", { capPerQuest: parseEther("3") }, CAPPED],
    ["a zero cap", { capPerQuest: 0n }, CAPPED],
  ])("refuses %s", (_label, over, message) => {
    const parent = delegation({ domainId: QUEST });
    expect(() => relay(parent, over)).toThrow(message);
  });

  it("refuses a carrier that is not the parent’s delegate", () => {
    expect(() =>
      relay(delegation(), {
        carrierManager: dmC.address,
        nextManager: dmB.address,
      }),
    ).toThrow(/delegate/);
  });

  it("refuses to hand the voice to ANY_DELEGATE, the zero address, the carrier or the owner’s wallet", () => {
    // ANY_BENEFICIARY is typed as a plain string by the SDK; every entry is an address
    for (const [nextManager, message] of [
      [ANY_BENEFICIARY, "A voice is never delegated to ANY_DELEGATE"],
      [zeroAddress, "A voice is never delegated to the zero address"],
      [dmB.address, `A voice is not delegated back to ${dmB.address}`],
      [A, `A voice is not delegated back to ${A}`],
    ] as [Address, string][]) {
      expect(() => relay(delegation(), { nextManager })).toThrow(message);
    }
  });

  it("never relays a manager link: the owner hands a voice on with a delegation", () => {
    expect(() =>
      buildRelay({
        config: CONFIG,
        parent: linkA,
        carrierManager: dmA.address,
        nextManager: dmC.address,
        delegateLink: null,
      }),
    ).toThrow(/QuestVoteEnforcer/);
  });

  it("refuses a parent without QuestVoteEnforcer", () => {
    expect(() => relay({ ...delegation(), caveats: [] })).toThrow(
      /QuestVoteEnforcer/,
    );
  });
});

describe("delegationTerms", () => {
  it("reads a legacy 96-byte delegation, with no delegate link", () => {
    const legacy = {
      ...delegation(),
      caveats: [
        {
          enforcer: CONFIG.enforcer,
          terms: encodeQuestVoteTerms({
            wallet: A,
            domainId: QUEST,
            capPerQuest: TWO,
          }),
          args: "0x" as Hex,
        },
      ],
    };
    expect(delegationTerms(legacy, CONFIG)).toEqual({
      wallet: A,
      domainId: QUEST,
      capPerQuest: TWO,
      delegateLink: zeroHash,
    });
  });

  it("reads no delegation terms from a manager link, or from 160-byte terms naming a delegation account", () => {
    expect(delegationTerms(linkA, CONFIG)).toBeNull();
    const terms = encodeLinkedTerms({
      wallet: A,
      domainId: QUEST,
      capPerQuest: TWO,
      manager: dmA.address,
      delegateLink: linkHashB,
    });
    expect(
      delegationTerms(
        {
          ...delegation(),
          caveats: [{ enforcer: CONFIG.enforcer, terms, args: "0x" }],
        },
        CONFIG,
      ),
    ).toBeNull();
  });

  it("reads only the caveat of this deployment", () => {
    const d = delegation();
    expect(
      delegationTerms(
        { ...d, caveats: [{ ...d.caveats[0], enforcer: zeroAddress }] },
        CONFIG,
      ),
    ).toBeNull();
  });
});

describe("the wallet-model overloads, kept until the hooks move to the delegation account", () => {
  const legacy = () =>
    buildDelegation({
      config: CONFIG,
      ownerVotingAccount: vaA,
      ownerWallet: A,
      delegateWallet: B,
      domainId: CONFIG.collectionId,
      capPerQuest: TWO,
    });

  it("builds the voting account to a wallet at the root, with 96-byte terms", () => {
    const d = legacy();
    expect([d.delegator, d.delegate, d.authority]).toEqual([
      vaA,
      B,
      ROOT_AUTHORITY,
    ]);
    expect(d.caveats[0].terms).toBe(
      encodeQuestVoteTerms({
        wallet: A,
        domainId: CONFIG.collectionId,
        capPerQuest: TWO,
      }),
    );
    expect(() =>
      buildDelegation({
        config: CONFIG,
        ownerVotingAccount: vaA,
        ownerWallet: A,
        delegateWallet: vaA,
        domainId: QUEST,
        capPerQuest: TWO,
      }),
    ).toThrow(`A voice is not delegated back to ${vaA}`);
  });

  it("relays wallet to wallet with 96-byte terms, narrowing as the DA relay does, never a self-delegation", () => {
    const r = buildRelay({
      config: CONFIG,
      parent: legacy(),
      carrierWallet: B,
      nextWallet: C,
      domainId: QUEST,
    });
    expect([r.delegator, r.delegate]).toEqual([B, C]);
    expect(r.caveats[0].terms).toBe(
      encodeQuestVoteTerms({ wallet: A, domainId: QUEST, capPerQuest: TWO }),
    );
    expect(() =>
      buildRelay({
        config: CONFIG,
        parent: r,
        carrierWallet: C,
        nextWallet: B,
        capPerQuest: parseEther("3"),
      }),
    ).toThrow("A relay’s cap is above zero and at most its parent’s");
    const self = { ...legacy(), delegate: A };
    expect(() =>
      buildRelay({
        config: CONFIG,
        parent: self,
        carrierWallet: A,
        nextWallet: C,
      }),
    ).toThrow(/self/);
  });
});
