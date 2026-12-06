import { ANY_BENEFICIARY, ROOT_AUTHORITY, type Caveat, type Delegation } from '@metamask/smart-accounts-kit'
import { getDelegationHashOffchain } from '@metamask/smart-accounts-kit/utils'
import { encodePacked, hexToBigInt, isAddressEqual, size, slice, zeroAddress, type Address, type Hex } from 'viem'

import { FRAMEWORK } from './framework'
import {
  decodeQuestVoteTerms,
  questVoteCaveat,
  type QuestVoteEnforcerConfig,
  type QuestVoteTerms,
} from './quest-vote-enforcer'
import { freshSalt } from './self-delegation'

/**
 * Delegations and relays (spec/plan/quest-delegation.md "Delegations", ADRs
 * 0004, 0013).
 *
 * A delegation goes from the owner's voting account to a delegate's wallet; a
 * relay from a carrier's wallet to the next wallet, its parent's hash as
 * authority. Every link carries `QuestVoteEnforcer` naming the owner's wallet,
 * with its domain and cap per quest, and the standard `TimestampEnforcer` as
 * its expiry: three months after signing for every quest, the quest's end for
 * one quest (ADR 0018). A redemption runs every caveat of every link, so a
 * relay can narrow what its parent allows, never widen it.
 */

/** The framework's ANY_DELEGATE: whoever holds the signature could redeem it. */
const ANY_DELEGATE = ANY_BENEFICIARY
/** `TimestampEnforcer` thresholds are uint128. */
const MAX_TIMESTAMP = 2n ** 128n - 1n

function assertDelegate(delegate: Address, refused: Address[]): void {
  if (isAddressEqual(delegate, ANY_DELEGATE)) throw new Error('A voice is never delegated to ANY_DELEGATE')
  if (isAddressEqual(delegate, zeroAddress)) throw new Error('A voice is never delegated to the zero address')
  if (refused.some((a) => isAddressEqual(a, delegate))) {
    throw new Error(`A voice is not delegated back to ${delegate}`)
  }
}

/**
 * The standard `TimestampEnforcer` as an expiry: the delegation is valid
 * while `block.timestamp < expiresAt` (unix seconds), with no start bound.
 */
export function expiryCaveat(expiresAt: bigint): Caveat {
  if (expiresAt <= 0n || expiresAt > MAX_TIMESTAMP) throw new Error(`Not an expiry TimestampEnforcer takes: ${expiresAt}`)
  return {
    enforcer: FRAMEWORK.enforcers.timestamp,
    terms: encodePacked(['uint128', 'uint128'], [0n, expiresAt]),
    args: '0x',
  }
}

/** The second before which `delegation` is valid, from its `TimestampEnforcer`; null without one. */
export function expiryOf(delegation: Delegation): bigint | null {
  const caveat = delegation.caveats.find((c) => isAddressEqual(c.enforcer, FRAMEWORK.enforcers.timestamp))
  if (!caveat || size(caveat.terms) !== 32) return null
  const before = hexToBigInt(slice(caveat.terms, 16, 32))
  return before === 0n ? null : before
}

/** The second after which `delegation` is valid (`TimestampEnforcer`'s first threshold); null without one. */
export function validAfterOf(delegation: Delegation): bigint | null {
  const caveat = delegation.caveats.find((c) => isAddressEqual(c.enforcer, FRAMEWORK.enforcers.timestamp))
  if (!caveat || size(caveat.terms) !== 32) return null
  const after = hexToBigInt(slice(caveat.terms, 0, 16))
  return after === 0n ? null : after
}

/** The `QuestVoteEnforcer` terms one link signs, or null when it carries none that decode. */
export function delegationTerms(delegation: Delegation, config: QuestVoteEnforcerConfig): QuestVoteTerms | null {
  const caveat = delegation.caveats.find((c) => isAddressEqual(c.enforcer, config.enforcer))
  return caveat ? decodeQuestVoteTerms(caveat.terms) : null
}

/**
 * Three calendar months after `seconds`, at the same UTC time of day: the
 * same day of the month, or the month's last day when it has fewer
 * (Nov 30 → Feb 28, or 29 in a leap year). ADR 0018.
 */
export function threeMonthsAfter(seconds: bigint): bigint {
  const from = new Date(Number(seconds) * 1000)
  const year = from.getUTCFullYear()
  const month = from.getUTCMonth() + 3
  // day 0 of the month after is the target month's last day; Date.UTC carries months past December
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  const day = Math.min(from.getUTCDate(), lastDay)
  return BigInt(Date.UTC(year, month, day, from.getUTCHours(), from.getUTCMinutes(), from.getUTCSeconds()) / 1000)
}

/** When a link is signed and, for one quest, when the quest ends; `expiresAt` replaces the default. */
export type ExpiryInput = {
  /** Unix seconds, the signing time. */
  signedAt: bigint
  /** The quest's end instant (ADR 0010, `DelegationWindow.end`); required for a one-quest domain. */
  questEnd?: bigint
  /** Unix seconds; replaces the default expiry. */
  expiresAt?: bigint
}

/** The link's expiry: explicit, else three months for the collection, else the quest's end (ADR 0018). */
function expiryFor(config: QuestVoteEnforcerConfig, domainId: Hex, { signedAt, questEnd, expiresAt }: ExpiryInput): bigint {
  if (expiresAt !== undefined) return expiresAt
  if (domainId.toLowerCase() === config.collectionId.toLowerCase()) return threeMonthsAfter(signedAt)
  if (questEnd === undefined) throw new Error('A delegation for one quest expires at the quest’s end: pass it')
  if (questEnd <= signedAt) throw new Error('This quest has ended: a delegation for it would never be usable')
  return questEnd
}

const caveatsOf = (config: QuestVoteEnforcerConfig, terms: QuestVoteTerms, expiry: ExpiryInput): Caveat[] => [
  questVoteCaveat(config, terms),
  expiryCaveat(expiryFor(config, terms.domainId, expiry)),
]

/** The unsigned delegation: the owner's voting account to the delegate's wallet. */
export function buildDelegation({
  config,
  ownerVotingAccount,
  ownerWallet,
  delegateWallet,
  domainId,
  capPerQuest,
  ...expiry
}: ExpiryInput & {
  config: QuestVoteEnforcerConfig
  ownerVotingAccount: Address
  ownerWallet: Address
  delegateWallet: Address
  /** The collection (every quest) or one quest's atom (ADR 0004). */
  domainId: Hex
  /** The most TRUST, in wei, one vote through it deposits on a quest. */
  capPerQuest: bigint
}): Delegation {
  assertDelegate(delegateWallet, [ownerWallet, ownerVotingAccount])
  if (capPerQuest <= 0n) throw new Error('A delegation’s cap per quest is above zero')
  return {
    delegate: delegateWallet,
    delegator: ownerVotingAccount,
    authority: ROOT_AUTHORITY,
    caveats: caveatsOf(config, { wallet: ownerWallet, domainId, capPerQuest }, expiry),
    salt: freshSalt(),
    signature: '0x',
  }
}

/**
 * The unsigned relay of the voice `parent` carries, from `carrierWallet` to
 * `nextWallet`. It keeps the owner's wallet; it may narrow the collection to
 * one quest and lower the cap (ADR 0004). A self-delegation is never relayed:
 * the owner hands a voice on with a delegation.
 */
export function buildRelay({
  config,
  parent,
  carrierWallet,
  nextWallet,
  domainId,
  capPerQuest,
  ...expiry
}: ExpiryInput & {
  config: QuestVoteEnforcerConfig
  /** A delegation or a relay whose delegate is `carrierWallet`. */
  parent: Delegation
  carrierWallet: Address
  nextWallet: Address
  /** Defaults to the parent's. */
  domainId?: Hex
  /** Defaults to the parent's. */
  capPerQuest?: bigint
}): Delegation {
  if (!isAddressEqual(parent.delegate, carrierWallet)) throw new Error('The carrier is not the parent delegation’s delegate')
  const terms = delegationTerms(parent, config)
  if (!terms) throw new Error('The parent carries no QuestVoteEnforcer of this deployment')
  if (isAddressEqual(parent.delegate, terms.wallet)) throw new Error('A self-delegation is never relayed')
  assertDelegate(nextWallet, [carrierWallet, terms.wallet])

  const domain = domainId ?? terms.domainId
  const narrows =
    domain.toLowerCase() === terms.domainId.toLowerCase() || terms.domainId.toLowerCase() === config.collectionId.toLowerCase()
  if (!narrows) throw new Error('A relay keeps its parent’s domain or narrows the collection to one quest')
  const cap = capPerQuest ?? terms.capPerQuest
  if (cap <= 0n || cap > terms.capPerQuest) throw new Error('A relay’s cap is above zero and at most its parent’s')

  return {
    delegate: nextWallet,
    delegator: carrierWallet,
    authority: getDelegationHashOffchain(parent),
    caveats: caveatsOf(config, { wallet: terms.wallet, domainId: domain, capPerQuest: cap }, expiry),
    salt: freshSalt(),
    signature: '0x',
  }
}
