import {
  createWalletClient,
  custom,
  getAddress,
  isAddressEqual,
  keccak256,
  parseEther,
  recoverAddress,
  stringToHex,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { expect } from "vitest";

import {
  deriveDelegationManager,
  type DelegationManager,
} from "../delegation/delegation-manager";
import { buildDelegation, buildRelay } from "../delegation/delegations";
import { FRAMEWORK } from "../delegation/framework";
import {
  signDelegationWithKey,
  type ManagerKey,
} from "../delegation/manager-key";
import {
  buildManagerLink,
  delegateLinkOf,
  signManagerLink,
  type DelegateLink,
} from "../delegation/manager-link";
import {
  encodeManagerPublication,
  type ManagerPublication,
  type PublicationKind,
} from "../delegation/publication";
import type { QuestVoteEnforcerConfig } from "../delegation/quest-vote-enforcer";
import type { SignedDelegation } from "../delegation/signing";
import { deriveVotingAccount } from "../delegation/voting-account";
import type { GraphqlRequest } from "../quests/schedule";

/**
 * Fixed fixtures of the delegation-manager model for the publication readers'
 * tests (spec/plan/delegation-manager.md "Chains", "Ontology"; ADR 0041): each
 * member has a wallet, a browser key, a voting account, a DM v1 and a signed
 * manager link; delegations and relays are signed by the browser keys. The
 * indexer and the chain are faked at the network boundary.
 */

export const CHAIN = 13579;
// Placeholders: never real ids.
export const CONFIG: QuestVoteEnforcerConfig = {
  chainId: CHAIN,
  multivault: "0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91",
  enforcer: "0x5555555555555555555555555555555555555555",
  collectionId: `0x${"c0".repeat(32)}`,
  bestOfId: `0x${"b0".repeat(32)}`,
  startsOnId: `0x${"51".repeat(32)}`,
  endsOnId: `0x${"e0".repeat(32)}`,
};
export const PREDICATE: Hex = `0x${"d7".repeat(32)}`;
/** The `has delegation manager` predicate a manager link is published under (ADR 0053). */
export const MANAGER_PREDICATE: Hex = `0x${"a2".repeat(32)}`;
/** The Quest publisher (ADR 0027): a wallet with no delegation of its own. */
export const PUBLISHER = getAddress(
  "0x0bCA5Bd498d089e4585c6e2D02dD73AAaE28A234",
);

// Throwaway keys (the public Hardhat test keys), used only to sign offline in these tests.
const KEYS: Hex[] = [
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
  "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",
  "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba",
  "0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e",
  "0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356",
  "0xdbda1821b80551c9d65939329250298aa3472ba22feea921c0cf5d620ea67b97",
];

/** A wallet set up with the delegation manager. */
export type Member = {
  wallet: Address;
  key: ManagerKey;
  votingAccount: Address;
  manager: DelegationManager;
  /** Its manager link, signed by the wallet. */
  link: SignedDelegation;
  delegateLink: DelegateLink;
};

const walletOf = (account: PrivateKeyAccount) =>
  // A wallet client whose transport is never reached: the local account signs.
  createWalletClient({
    account,
    transport: custom({
      request: async () => {
        throw new Error("no network in this test");
      },
    }),
  });

/** Member `index` (0..3): wallet key `index`, browser key `index + 4`. */
export async function member(index: number): Promise<Member> {
  const owner = privateKeyToAccount(KEYS[index]);
  const key = {
    address: privateKeyToAccount(KEYS[index + 4]).address,
    privateKey: KEYS[index + 4],
  };
  const manager = await deriveDelegationManager(CHAIN, owner.address, 1);
  const votingAccount = (await deriveVotingAccount(CHAIN, owner.address))
    .address;
  const unsigned = await buildManagerLink({
    config: CONFIG,
    wallet: owner.address,
    capPerQuest: parseEther("5"),
    manager,
  });
  const link = await signManagerLink(walletOf(owner), unsigned, CHAIN);
  const shape = await delegateLinkOf(CONFIG, owner.address, link);
  if (!shape.ok)
    throw new Error(`fixture manager link refused: ${shape.reason}`);
  return {
    wallet: owner.address,
    key,
    votingAccount,
    manager,
    link,
    delegateLink: shape.delegateLink,
  };
}

/** `from`'s DM delegates to `to`'s DM, signed by `from`'s browser key. */
export function delegate(
  from: Member,
  to: Member,
  {
    capPerQuest = parseEther("1"),
    domainId = CONFIG.collectionId,
    expiresAt,
  }: { capPerQuest?: bigint; domainId?: Hex; expiresAt?: bigint } = {},
): Promise<SignedDelegation> {
  const unsigned = buildDelegation({
    config: CONFIG,
    managerLink: from.link,
    delegateManager: to.manager.address,
    delegateLink: to.delegateLink,
    domainId,
    capPerQuest,
    expiresAt,
  });
  return signDelegationWithKey(from.key, unsigned, CHAIN);
}

/** `carrier`'s DM relays `parent` to `next`'s DM, signed by the carrier's browser key. */
export function relay(
  carrier: Member,
  parent: SignedDelegation,
  next: Member,
  { capPerQuest, domainId }: { capPerQuest?: bigint; domainId?: Hex } = {},
): Promise<SignedDelegation> {
  const unsigned = buildRelay({
    config: CONFIG,
    parent,
    carrierManager: carrier.manager.address,
    nextManager: next.manager.address,
    delegateLink: next.delegateLink,
    capPerQuest,
    domainId,
  });
  return signDelegationWithKey(carrier.key, unsigned, CHAIN);
}

/** The v2 publication of a link: `from` signs it, the triple names `to`'s wallet (ADR 0041). */
export const publication = (
  kind: PublicationKind,
  from: Member,
  to: Member,
  delegation: SignedDelegation,
): ManagerPublication => ({
  chainId: CHAIN,
  kind,
  from: from.wallet,
  to: to.wallet,
  delegation,
});

export const atomOf = (wallet: Address) =>
  keccak256(stringToHex(getAddress(wallet)));

/**
 * One published triple as the indexer holds it: `(payload, delegates to,
 * account)` for a delegation or relay, `(account, has delegation manager,
 * payload)` for a manager link (ADR 0053).
 */
export type Row = {
  tripleId: Hex;
  createdAt: string;
  creator: Address;
  predicate: Hex;
  /** The account atom's wallet, the object under `delegates to`, the subject under `has delegation manager`. */
  account: Address;
  description: string | null;
  /** Wallets holding a position on the triple. */
  holders: Address[];
};

const accountIsSubject = (r: Row) => r.predicate === MANAGER_PREDICATE;

let rowCount = 0;
export const row = (
  p: ManagerPublication,
  {
    creator = p.from,
    at = "2026-12-08T10:00:00+00:00",
    account = p.to,
    holders = [],
    predicate = p.kind === "manager-link" ? MANAGER_PREDICATE : PREDICATE,
  }: {
    creator?: Address;
    at?: string;
    account?: Address;
    holders?: Address[];
    predicate?: Hex;
  } = {},
): Row => ({
  // a leading f keeps these ids apart from the zero-padded ones of the wallet-model tests
  tripleId: `0xf${(++rowCount).toString(16).padStart(63, "0")}`,
  createdAt: at,
  creator,
  predicate,
  account,
  holders,
  description: encodeManagerPublication(p).description,
});

/** The documents' only filters: predicate, subject, object, creator, a description pattern, and `_or` of them. */
type Where = {
  predicate_id?: { _eq: string };
  subject_id?: { _eq: string };
  object_id?: { _eq: string };
  creator_id?: { _eq: string };
  subject?: { value: { thing: { description: { _ilike: string } } } };
  _or?: Where[];
};

const matches = (r: Row, where: Where): boolean => {
  if (where.predicate_id && r.predicate !== where.predicate_id._eq)
    return false;
  if (
    where.object_id &&
    (accountIsSubject(r) || atomOf(r.account) !== where.object_id._eq)
  )
    return false;
  if (
    where.subject_id &&
    (!accountIsSubject(r) || atomOf(r.account) !== where.subject_id._eq)
  )
    return false;
  if (where.creator_id && r.creator !== where.creator_id._eq) return false;
  if (where.subject) {
    if (accountIsSubject(r)) return false;
    const text = where.subject.value.thing.description._ilike
      .replaceAll("%", "")
      .toLowerCase();
    if (!r.description?.toLowerCase().includes(text)) return false;
  }
  return !where._or || where._or.some((w) => matches(r, w));
};

/** The indexer: the published triples, filtered as asked, newest first, with the Quest publisher's position if any. */
export const indexer =
  (rows: Row[]): GraphqlRequest =>
  async (_query, variables) => {
    const where = variables.where as Where; // the documents' variables, typed above
    expect([PREDICATE, MANAGER_PREDICATE]).toContain(where.predicate_id?._eq);
    const publisher = variables.publisher as Address; // the documents' variables
    const triples = rows
      .filter((r) => matches(r, where))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((r) => {
        const payload = {
          data: null,
          value: {
            thing:
              r.description === null ? null : { description: r.description },
          },
        };
        const account = { data: r.account, value: null };
        return {
          term_id: r.tripleId,
          created_at: r.createdAt,
          creator_id: r.creator,
          positions: r.holders.includes(publisher) ? [{ shares: "1" }] : [],
          subject: accountIsSubject(r) ? account : payload,
          object: accountIsSubject(r) ? payload : account,
        };
      });
    // the indexer pages: `offset` rows skipped, at most `limit` returned
    const offset = Number(variables.offset ?? 0);
    return { triples: triples.slice(offset, offset + Number(variables.limit)) };
  };

const ERC1271_MAGIC = "0x1626ba7e";

/**
 * The chain: voting accounts answer ERC-1271 for their owner, DMs for any of
 * their signers (the wallet and its browser key); the DelegationManager knows
 * the disabled hashes; voting accounts hold `balances`.
 */
export function chainReads(
  members: Member[],
  {
    disabled = [],
    balances = {},
  }: { disabled?: Hex[]; balances?: Record<Address, bigint> } = {},
) {
  const signersOf = (account: Address): Address[] | null => {
    const va = members.find((m) => isAddressEqual(m.votingAccount, account));
    if (va) return [va.wallet];
    const dm = members.find((m) => isAddressEqual(m.manager.address, account));
    return dm ? [dm.wallet, dm.key.address] : null;
  };
  const reads: string[] = [];
  const client = {
    getCode: async ({ address }: { address: Address }) =>
      signersOf(address) ? "0x60806040" : undefined,
    getBalance: async ({ address }: { address: Address }) =>
      balances[getAddress(address)] ?? 0n,
    readContract: async ({
      address,
      functionName,
      args = [],
    }: {
      address: Address;
      functionName: string;
      args?: readonly unknown[];
    }) => {
      reads.push(functionName);
      if (functionName === "calculateAtomId") return keccak256(args[0] as Hex); // the atom data
      if (functionName === "isValidSignature") {
        const [hash, signature] = args as [Hex, Hex]; // the ERC-1271 call's two arguments
        const signers = signersOf(address);
        if (!signers) throw new Error("execution reverted: no code");
        const signer = await recoverAddress({ hash, signature }).catch(
          () => null,
        );
        return signer && signers.some((s) => isAddressEqual(s, signer))
          ? ERC1271_MAGIC
          : "0xffffffff";
      }
      if (functionName === "isSigner") {
        const signers = signersOf(address);
        if (!signers) throw new Error("execution reverted: no code");
        return signers.some((s) => isAddressEqual(s, args[0] as Address)); // the address asked about
      }
      if (functionName === "disabledDelegations") {
        expect(isAddressEqual(address, FRAMEWORK.delegationManager)).toBe(true);
        return disabled.some(
          (h) => h.toLowerCase() === (args[0] as Hex).toLowerCase(),
        ); // the hash argument
      }
      throw new Error(`unexpected read ${functionName}`);
    },
  };
  // only `getCode`, `getBalance` and `readContract` are reached
  return { client: client as unknown as PublicClient, reads };
}
