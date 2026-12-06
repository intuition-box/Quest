import { ROOT_AUTHORITY, type Caveat, type Delegation } from '@metamask/smart-accounts-kit'
import {
  createCaveatBuilder,
  getDelegationHashOffchain,
  SIGNABLE_DELEGATION_TYPED_DATA,
  toDelegationStruct,
} from '@metamask/smart-accounts-kit/utils'
import {
  bytesToHex,
  isAddressEqual,
  toFunctionSelector,
  type Account,
  type Address,
  type Chain,
  type Hex,
  type Transport,
  type WalletClient,
} from 'viem'

import { FRAMEWORK, votingEnvironment } from './framework'
import { UNLIMITED_CAP, questVoteCaveat, type QuestVoteEnforcerConfig } from './quest-vote-enforcer'

/**
 * The self-delegation: the voting account hands its wallet the right to vote
 * with it (spec/plan/quest-delegation.md, ADR 0003).
 *
 * Two forms (ADR 0013): the step 1 form, `AllowedTargets` and
 * `AllowedMethods`, signed while `QuestVoteEnforcer` is not deployed and still
 * the one the app builds; and the Quest form, `QuestVoteEnforcer` alone with
 * the collection domain and no cap (ADR 0008), for once it is deployed. How
 * wallets holding the first move to the second is an open question.
 */

/** The only MultiVault functions a vote may call (spec/plan/quest-delegation.md). */
export const VOTE_SELECTORS: Hex[] = [
  toFunctionSelector('function deposit(address,bytes32,uint256,uint256)'),
  toFunctionSelector('function depositBatch(address,bytes32[],uint256[],uint256[],uint256[])'),
  toFunctionSelector('function redeem(address,bytes32,uint256,uint256,uint256)'),
  toFunctionSelector('function redeemBatch(address,bytes32[],uint256[],uint256[],uint256[])'),
]

export type SignedDelegation = Delegation & { hash: Hex }

/** A fresh 256-bit salt: `disableDelegation` blacklists a hash forever. */
export function freshSalt(): Hex {
  return bytesToHex(globalThis.crypto.getRandomValues(new Uint8Array(32)))
}

/**
 * The unsigned self-delegation: `AllowedTargets(MultiVault)` and
 * `AllowedMethods`. Built from the caveat builder rather than an SDK scope:
 * the `functionCall` scope adds `ValueLte(0)`, which would refuse every
 * deposit (ADR 0003).
 */
export function buildSelfDelegation({
  chainId,
  votingAccount,
  wallet,
  multivault,
}: {
  chainId: number
  votingAccount: Address
  wallet: Address
  multivault: Address
}): Delegation {
  const caveats = createCaveatBuilder(votingEnvironment(chainId))
    .addCaveat('allowedTargets', { targets: [multivault] })
    .addCaveat('allowedMethods', { selectors: VOTE_SELECTORS })
    .build()
  return {
    delegate: wallet,
    delegator: votingAccount,
    authority: ROOT_AUTHORITY,
    caveats,
    salt: freshSalt(),
    signature: '0x',
  }
}

/** Whether two caveat lists sign the same enforcers and terms, in order; args are the redeemer's. */
export function sameCaveats(actual: readonly Caveat[], expected: readonly Caveat[]): boolean {
  return (
    actual.length === expected.length &&
    actual.every(
      (c, i) =>
        isAddressEqual(c.enforcer, expected[i].enforcer) && c.terms.toLowerCase() === expected[i].terms.toLowerCase(),
    )
  )
}

/** The Quest self-delegation's one caveat: the wallet, the collection, no cap (ADR 0008). */
export function questSelfDelegationCaveats(config: QuestVoteEnforcerConfig, wallet: Address): Caveat[] {
  return [questVoteCaveat(config, { wallet, domainId: config.collectionId, capPerQuest: UNLIMITED_CAP })]
}

/**
 * The unsigned self-delegation of the Quest form (ADR 0013): every check of
 * the vote, target and methods included, is `QuestVoteEnforcer`'s (ADR 0005).
 */
export function buildQuestSelfDelegation({
  config,
  votingAccount,
  wallet,
}: {
  config: QuestVoteEnforcerConfig
  votingAccount: Address
  wallet: Address
}): Delegation {
  return {
    delegate: wallet,
    delegator: votingAccount,
    authority: ROOT_AUTHORITY,
    caveats: questSelfDelegationCaveats(config, wallet),
    salt: freshSalt(),
    signature: '0x',
  }
}

/** Whether a stored self-delegation is the Quest form for this voting account and this enforcer deployment. */
export function questSelfDelegationFits(
  delegation: Delegation,
  { votingAccount, config }: { votingAccount: Address; config: QuestVoteEnforcerConfig },
): boolean {
  return (
    isAddressEqual(delegation.delegator, votingAccount) &&
    delegation.authority.toLowerCase() === ROOT_AUTHORITY.toLowerCase() &&
    sameCaveats(delegation.caveats, questSelfDelegationCaveats(config, delegation.delegate))
  )
}

/**
 * Whether a stored self-delegation still applies: signed by this voting
 * account and scoped to this vault. One signed for another vault (the testnet
 * one changed once) is dead and must be signed again.
 */
export function selfDelegationFits(
  delegation: Delegation,
  { votingAccount, multivault }: { votingAccount: Address; multivault: Address },
): boolean {
  if (delegation.delegator.toLowerCase() !== votingAccount.toLowerCase()) return false
  const targets = delegation.caveats.find(
    (c) => c.enforcer.toLowerCase() === FRAMEWORK.enforcers.allowedTargets.toLowerCase(),
  )
  return !!targets && targets.terms.toLowerCase().includes(multivault.slice(2).toLowerCase())
}

/** The EIP-712 payload the wallet signs for a delegation on `chainId`. */
export function delegationTypedData(delegation: Delegation, chainId: number) {
  return {
    domain: {
      name: 'DelegationManager',
      version: '1',
      chainId,
      verifyingContract: FRAMEWORK.delegationManager,
    },
    types: SIGNABLE_DELEGATION_TYPED_DATA,
    primaryType: 'Delegation',
    message: toDelegationStruct({ ...delegation, signature: '0x' }),
  } as const
}

/**
 * The wallet signs a delegation's EIP-712 payload. For its voting account's
 * delegations (the self-delegation and the ones it gives) a HybridDeleGator
 * accepts its EOA owner's ECDSA signature (ERC-1271); for a relay the wallet
 * is the delegator itself. Either way the wallet popup is the only signer.
 */
export async function signDelegation(
  wallet: WalletClient<Transport, Chain | undefined, Account>,
  delegation: Delegation,
  chainId: number,
): Promise<SignedDelegation> {
  const signature = await wallet.signTypedData({
    account: wallet.account,
    ...delegationTypedData(delegation, chainId),
  })
  return { ...delegation, signature, hash: getDelegationHashOffchain(delegation) }
}

/** The wallet signs its voting account's self-delegation. */
export const signSelfDelegation = signDelegation
