import { ROOT_AUTHORITY, type Delegation } from "@metamask/smart-accounts-kit";
import { getDelegationHashOffchain } from "@metamask/smart-accounts-kit/utils";
import {
  isAddressEqual,
  parseAbi,
  type Account,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type Transport,
  type WalletClient,
} from "viem";

import type { DelegationManager } from "./delegation-manager";
import { FRAMEWORK } from "./framework";
import {
  decodeEnforcerTerms,
  encodeManagerLinkTerms,
  type QuestVoteEnforcerConfig,
} from "./quest-vote-enforcer";
import { freshSalt, signDelegation, type SignedDelegation } from "./signing";
import { deriveVotingAccount } from "./voting-account";

/**
 * The manager link (spec/plan/delegation-manager.md "Chains", ADR 0033): the
 * wallet's voting account to its delegation manager, signed once by the wallet
 * through the voting account (ERC-1271). Its one caveat is `QuestVoteEnforcer`
 * with 128-byte terms naming the wallet, the domain, the owner's total per
 * quest and the DM, which is also the link's delegate. This module is the only
 * place a manager link is built; its hash is the `authority` of the owner's
 * delegations and the `delegateLink` of delegations to this owner (ADR 0039).
 */

/** The hash of a delegate's full manager link, as `delegateLink` names it (ADR 0039). Made only by `delegateLinkOf`. */
export type DelegateLink = Hex & { readonly __brand: "DelegateLink" };

export type DelegateLinkResult =
  | { ok: true; delegateLink: DelegateLink }
  | {
      ok: false;
      reason:
        /** Not a root link with exactly one `QuestVoteEnforcer` caveat in the manager-link layout. */
        | "not-a-manager-link"
        /** Its terms name another wallet than the delegate's. */
        | "wrong-wallet"
        /** Its delegator is not the wallet's voting account: the enforcer reverts `ManagerLinkNotFromVotingAccount`. */
        | "not-from-voting-account"
        /** Its delegate is not the DM its terms name. */
        | "delegate-not-manager";
    };

const delegationManagerAbi = parseAbi([
  "function disabledDelegations(bytes32 hash) view returns (bool)",
]);

/** The unsigned manager link of `wallet` to its DM `manager` (any version, ADR 0036); its domain is the collection (spec "Chains"). */
export async function buildManagerLink({
  config,
  wallet,
  capPerQuest,
  manager,
  salt = freshSalt(),
}: {
  config: QuestVoteEnforcerConfig;
  wallet: Address;
  /** The owner's total per quest, in wei: it bounds each delegated execution through the link (ADR 0033). */
  capPerQuest: bigint;
  /** The wallet's DM, derived by `deriveDelegationManager`. */
  manager: DelegationManager;
  /** Fresh by default: `disableDelegation` blacklists a hash forever. */
  salt?: Hex;
}): Promise<Delegation> {
  if (!isAddressEqual(manager.wallet, wallet))
    throw new Error(
      `The delegation manager ${manager.address} is not ${wallet}'s`,
    );
  if (capPerQuest <= 0n)
    throw new Error("A manager link’s cap per quest is above zero");
  const votingAccount = await deriveVotingAccount(config.chainId, wallet);
  return {
    delegate: manager.address,
    delegator: votingAccount.address,
    authority: ROOT_AUTHORITY,
    caveats: [
      {
        enforcer: config.enforcer,
        terms: encodeManagerLinkTerms({
          wallet,
          domainId: config.collectionId,
          capPerQuest,
          manager: manager.address,
        }),
        args: "0x",
      },
    ],
    salt,
    signature: "0x",
  };
}

/** The link's EIP-712 hash on the DelegationManager; the signature is not part of it. */
export function managerLinkHash(link: Delegation): Hex {
  return getDelegationHashOffchain(link);
}

/**
 * The wallet signs its manager link: the voting account, a HybridDeleGator,
 * accepts its owner's ECDSA signature of the payload (ERC-1271).
 */
export async function signManagerLink(
  wallet: WalletClient<Transport, Chain | undefined, Account>,
  link: Delegation,
  chainId: number,
): Promise<SignedDelegation> {
  const terms =
    link.caveats.length === 1
      ? decodeEnforcerTerms(link.caveats[0].terms)
      : null;
  if (terms?.kind !== "manager-link")
    throw new Error("Only a manager link is signed here");
  if (!isAddressEqual(terms.wallet, wallet.account.address)) {
    throw new Error(
      `The manager link of ${terms.wallet} is signed by that wallet, not ${wallet.account.address}`,
    );
  }
  return signDelegation(wallet, link, chainId);
}

/**
 * The `delegateLink` for delegations to `wallet` (ADR 0039): the hash of its
 * manager link, once the link is checked to be one the enforcer accepts.
 * Whether the link is still live is the caller's read (`isManagerLinkLive`).
 */
export async function delegateLinkOf(
  config: QuestVoteEnforcerConfig,
  wallet: Address,
  link: Delegation,
): Promise<DelegateLinkResult> {
  const [caveat, ...extra] = link.caveats;
  const terms =
    caveat &&
    extra.length === 0 &&
    isAddressEqual(caveat.enforcer, config.enforcer)
      ? decodeEnforcerTerms(caveat.terms)
      : null;
  if (
    terms?.kind !== "manager-link" ||
    link.authority.toLowerCase() !== ROOT_AUTHORITY.toLowerCase()
  ) {
    return { ok: false, reason: "not-a-manager-link" };
  }
  if (!isAddressEqual(terms.wallet, wallet))
    return { ok: false, reason: "wrong-wallet" };
  const votingAccount = await deriveVotingAccount(config.chainId, wallet);
  if (!isAddressEqual(link.delegator, votingAccount.address))
    return { ok: false, reason: "not-from-voting-account" };
  if (!isAddressEqual(link.delegate, terms.manager))
    return { ok: false, reason: "delegate-not-manager" };
  return { ok: true, delegateLink: managerLinkHash(link) as DelegateLink }; // checked above: the hash of a full manager link
}

/** Whether the DelegationManager has not disabled the manager link `hash` (ADR 0036: the live link names the active DM). */
export async function isManagerLinkLive(
  client: Pick<PublicClient, "readContract">,
  hash: Hex,
): Promise<boolean> {
  const disabled = await client.readContract({
    address: FRAMEWORK.delegationManager,
    abi: delegationManagerAbi,
    functionName: "disabledDelegations",
    args: [hash],
  });
  return !disabled;
}
