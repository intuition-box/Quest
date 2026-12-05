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
import { questScopeCaveat, type QuestScopeConfig } from './quest-scope'

/**
 * The self-delegation: the voting account hands its wallet the right to vote
 * with it (spec ch. 5.2, ADR 0002, ADR 0012).
 *
 * Its caveats are the self-delegation row of spec ch. 5.3 (ADR 0046): the
 * four vote methods, no spending cap (the owner votes any amount, ADR 0021),
 * and `QuestScope` once the chain has a deployment; the wallet re-signs then
 * (ADR 0033).
 */

/** The MultiVault functions the owner's vote may call (spec ch. 5.3). */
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
 * `AllowedTargets(MultiVault)` then `AllowedMethods(selectors)`: the first two
 * caveats of every delegation (spec ch. 5.3). Built from the caveat builder
 * rather than an SDK scope: the `functionCall` scope adds `ValueLte(0)`, which
 * would refuse every deposit (ADR 0012).
 */
export function vaultCaveats(chainId: number, multivault: Address, selectors: readonly Hex[]): Caveat[] {
  return createCaveatBuilder(votingEnvironment(chainId))
    .addCaveat('allowedTargets', { targets: [multivault] })
    .addCaveat('allowedMethods', { selectors: [...selectors] })
    .build()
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

/**
 * The self-delegation's caveats: the vault and the four vote methods, then,
 * once the chain has a `QuestScope` deployment, `QuestScope` naming the wallet
 * (spec ch. 5.2, ADR 0046).
 */
function selfDelegationCaveats({
  chainId,
  wallet,
  multivault,
  questScope,
}: {
  chainId: number
  wallet: Address
  multivault: Address
  questScope?: QuestScopeConfig
}): Caveat[] {
  const base = vaultCaveats(chainId, multivault, VOTE_SELECTORS)
  if (!questScope) return base
  if (questScope.chainId !== chainId) throw new Error(`QuestScope config is for chain ${questScope.chainId}, not ${chainId}`)
  if (!isAddressEqual(questScope.multivault, multivault)) {
    throw new Error(`QuestScope was deployed against vault ${questScope.multivault}, not ${multivault}`)
  }
  return [...base, questScopeCaveat(questScope, { wallet })]
}

/**
 * The unsigned self-delegation. Without a `QuestScope` deployment on the chain
 * (ADR 0033) it carries the step 1 set (ADR 0012); with one, `QuestScope` is
 * added and the wallet signs again.
 */
export function buildSelfDelegation({
  chainId,
  votingAccount,
  wallet,
  multivault,
  questScope,
}: {
  chainId: number
  votingAccount: Address
  wallet: Address
  multivault: Address
  /** The chain's `QuestScope` config; omitted while it is not deployed. */
  questScope?: QuestScopeConfig
}): Delegation {
  return {
    delegate: wallet,
    delegator: votingAccount,
    authority: ROOT_AUTHORITY,
    caveats: selfDelegationCaveats({ chainId, wallet, multivault, questScope }),
    salt: freshSalt(),
    signature: '0x',
  }
}

/**
 * Whether a stored self-delegation still applies: signed by this voting
 * account and scoped to this vault. One signed for another vault (the testnet
 * one changed, ADR 0009) is dead and must be signed again. Once the chain has
 * a `QuestScope` deployment, only the exact set built for it fits: a stored
 * one without it, or signed for another deployment, is stale (ADR 0012).
 */
export function selfDelegationFits(
  delegation: Delegation,
  {
    votingAccount,
    multivault,
    questScope,
  }: { votingAccount: Address; multivault: Address; questScope?: QuestScopeConfig },
): boolean {
  if (!isAddressEqual(delegation.delegator, votingAccount)) return false
  if (questScope) {
    if (!isAddressEqual(questScope.multivault, multivault)) return false
    const expected = selfDelegationCaveats({
      chainId: questScope.chainId,
      wallet: delegation.delegate,
      multivault,
      questScope,
    })
    return sameCaveats(delegation.caveats, expected)
  }
  const targets = delegation.caveats.find((c) => isAddressEqual(c.enforcer, FRAMEWORK.enforcers.allowedTargets))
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
 * delegations (self and voice) a HybridDeleGator accepts its EOA owner's
 * ECDSA signature (ERC-1271); for a relay the wallet is the delegator itself
 * and the DelegationManager checks it by ECDSA. Either way the wallet popup is
 * the only signer.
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
