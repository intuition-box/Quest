import { ANY_BENEFICIARY, ROOT_AUTHORITY, type Caveat, type Delegation } from '@metamask/smart-accounts-kit'
import { createCaveatBuilder, getDelegationHashOffchain } from '@metamask/smart-accounts-kit/utils'
import { isAddressEqual, parseEther, zeroAddress, type Address, type Hex } from 'viem'

import { votingEnvironment } from './framework'
import { questScopeCaveat, type QuestScopeConfig } from './quest-scope'
import { VOTE_SELECTORS, freshSalt, sameCaveats, vaultCaveats } from './self-delegation'

/**
 * Voice delegations and relays (spec ch. 5.3, ADR 0030, ADR 0034).
 *
 * A voice delegation goes from the owner's voting account to the delegate's
 * wallet; a relay from a carrier's wallet to the next wallet, its parent's
 * hash as authority. Both let the delegate deposit only (ADR 0041), at most
 * 1 TRUST per cast (`ValueLte`, ADR 0046). Only the voice delegation, the
 * root of every delegated chain, carries `QuestScope`, last, naming the
 * owner's wallet: every caveat of every link runs on a redemption, so the
 * root's copy checks every cast of the voice (ADR 0046).
 */

/** `deposit` and `depositBatch`: all a delegate may call (ADR 0041). */
export const DEPOSIT_SELECTORS: Hex[] = VOTE_SELECTORS.slice(0, 2)

/** The native value one delegated cast may carry (`ValueLte`, ADR 0046). */
export const DELEGATED_CAST_CAP = parseEther('1')

/** The framework's ANY_DELEGATE: whoever holds the signature could redeem it. */
const ANY_DELEGATE = ANY_BENEFICIARY

/** A delegate must be one named wallet, never ANY_DELEGATE. */
function assertDelegate(delegate: Address, from: Address): void {
  if (isAddressEqual(delegate, ANY_DELEGATE)) throw new Error('A voice is never delegated to ANY_DELEGATE')
  if (isAddressEqual(delegate, zeroAddress)) throw new Error('A voice is never delegated to the zero address')
  if (isAddressEqual(delegate, from)) throw new Error('A voice is not delegated to its own wallet')
}

function assertChain(chainId: number, questScope: QuestScopeConfig): void {
  if (questScope.chainId !== chainId) {
    throw new Error(`QuestScope config is for chain ${questScope.chainId}, not ${chainId}`)
  }
}

/** `AllowedTargets(MultiVault)`, `AllowedMethods(deposit, depositBatch)`, `ValueLte(1 TRUST)`: every delegate link. */
export function delegateCaveats(chainId: number, multivault: Address): Caveat[] {
  return [
    ...vaultCaveats(chainId, multivault, DEPOSIT_SELECTORS),
    ...createCaveatBuilder(votingEnvironment(chainId))
      .addCaveat('valueLte', { maxValue: DELEGATED_CAST_CAP })
      .build(),
  ]
}

/** The caveats of a voice delegation owned by `ownerWallet`: the delegate set, then `QuestScope`. */
export function voiceDelegationCaveats(config: QuestScopeConfig, ownerWallet: Address): Caveat[] {
  return [...delegateCaveats(config.chainId, config.multivault), questScopeCaveat(config, { wallet: ownerWallet })]
}

/** The unsigned voice delegation: owner's voting account to the delegate's wallet. */
export function buildVoiceDelegation({
  chainId,
  ownerVotingAccount,
  ownerWallet,
  delegateWallet,
  questScope,
}: {
  chainId: number
  ownerVotingAccount: Address
  ownerWallet: Address
  delegateWallet: Address
  questScope: QuestScopeConfig
}): Delegation {
  assertChain(chainId, questScope)
  assertDelegate(delegateWallet, ownerWallet)
  return {
    delegate: delegateWallet,
    delegator: ownerVotingAccount,
    authority: ROOT_AUTHORITY,
    caveats: voiceDelegationCaveats(questScope, ownerWallet),
    salt: freshSalt(),
    signature: '0x',
  }
}

/** Whether `delegation` lets its delegate deposit only, capped: a voice delegation or a relay, never a self-delegation. */
function handsOnAVoice(delegation: Delegation, { chainId, multivault }: QuestScopeConfig): boolean {
  const capped = delegateCaveats(chainId, multivault)
  return sameCaveats(delegation.caveats.slice(0, capped.length), capped)
}

/**
 * The unsigned relay of the voice `parent` carries to `nextWallet`: the
 * delegate set without `QuestScope`, which the chain's root already carries
 * (ADR 0046). `parent` is a voice delegation or a relay; a self-delegation is
 * never relayed (the owner hands their voice on with a voice delegation).
 */
export function buildRelay({
  chainId,
  carrierWallet,
  nextWallet,
  parent,
  questScope,
}: {
  chainId: number
  carrierWallet: Address
  nextWallet: Address
  parent: Delegation
  questScope: QuestScopeConfig
}): Delegation {
  assertChain(chainId, questScope)
  if (!isAddressEqual(parent.delegate, carrierWallet)) {
    throw new Error('The carrier is not the parent delegation’s delegate')
  }
  assertDelegate(nextWallet, carrierWallet)
  if (!handsOnAVoice(parent, questScope)) {
    throw new Error('A relay hands on a voice delegation or a relay, deposit-only and capped')
  }
  return {
    delegate: nextWallet,
    delegator: carrierWallet,
    authority: getDelegationHashOffchain(parent),
    caveats: delegateCaveats(chainId, questScope.multivault),
    salt: freshSalt(),
    signature: '0x',
  }
}
