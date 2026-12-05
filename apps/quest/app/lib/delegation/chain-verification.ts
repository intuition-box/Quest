import { ANY_BENEFICIARY, ROOT_AUTHORITY, type Delegation } from '@metamask/smart-accounts-kit'
import { getDelegationHashOffchain } from '@metamask/smart-accounts-kit/utils'
import {
  hashTypedData,
  isAddressEqual,
  parseAbi,
  recoverTypedDataAddress,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem'

import { FRAMEWORK } from './framework'
import { decodeQuestScopeTerms, questScopeCaveat, type QuestScopeConfig } from './quest-scope'
import { VOTE_SELECTORS, delegationTypedData, sameCaveats, vaultCaveats } from './self-delegation'
import { delegateCaveats, voiceDelegationCaveats } from './voice-delegation'
import { deriveVotingAccount } from './voting-account'

/**
 * Checks a voice's chain before the app redeems it: what the
 * DelegationManager will check (signatures, links, authority, revocation),
 * plus what only the app knows (the root is the owner's voting account, every
 * link carries the exact caveat set the app signs). A published delegation is
 * never trusted unverified (ADR 0032, ADR 0036). Verdicts are values; a failed
 * network read rejects.
 */

export type ChainFault =
  | { kind: 'empty' }
  | { kind: 'any-delegate'; index: number }
  | { kind: 'not-the-redeemer'; delegate: Address; redeemer: Address }
  | { kind: 'broken-authority'; index: number }
  | { kind: 'broken-link'; index: number }
  | { kind: 'not-rooted' }
  | { kind: 'caveats'; index: number }
  | { kind: 'root-not-voting-account'; delegator: Address; expected: Address }
  | { kind: 'bad-signature'; index: number }
  | { kind: 'disabled'; index: number; hash: Hex }

export type ChainCheck = { ok: true; owner: Address; hashes: Hex[] } | { ok: false; fault: ChainFault }

/** The framework's ANY_DELEGATE. */
const ANY_DELEGATE = ANY_BENEFICIARY
const ERC1271_MAGIC = '0x1626ba7e'

const readAbi = parseAbi([
  'function isValidSignature(bytes32 hash, bytes signature) view returns (bytes4)',
  'function disabledDelegations(bytes32 hash) view returns (bool)',
])

/** The delegation's EIP-712 struct hash, as the DelegationManager computes it; args are not part of it. */
export function delegationHash(delegation: Delegation): Hex {
  return getDelegationHashOffchain(delegation)
}

const fail = (fault: ChainFault): ChainCheck => ({ ok: false, fault })

/**
 * The chain's shape, from the delegations alone: the leaf names the redeemer,
 * each link stands on its parent (authority, delegator = parent's delegate),
 * the root on `ROOT_AUTHORITY`, and every link carries exactly the set the app
 * signs (ADR 0034, 0046): the root a voice delegation with `QuestScope` naming
 * its owner, every relay the capped deposit-only set; or, alone and delegated
 * to its owner, a self-delegation.
 */
export function checkChainShape(
  chain: Delegation[],
  { redeemer, questScope }: { redeemer: Address; questScope: QuestScopeConfig },
): ChainCheck {
  if (chain.length === 0) return fail({ kind: 'empty' })
  const anyIndex = chain.findIndex((link) => isAddressEqual(link.delegate, ANY_DELEGATE))
  if (anyIndex >= 0) return fail({ kind: 'any-delegate', index: anyIndex })
  if (!isAddressEqual(chain[0].delegate, redeemer)) {
    return fail({ kind: 'not-the-redeemer', delegate: chain[0].delegate, redeemer })
  }
  const hashes = chain.map(delegationHash)
  for (let i = 0; i < chain.length - 1; i++) {
    if (chain[i].authority.toLowerCase() !== hashes[i + 1].toLowerCase()) return fail({ kind: 'broken-authority', index: i })
    if (!isAddressEqual(chain[i].delegator, chain[i + 1].delegate)) return fail({ kind: 'broken-link', index: i })
  }
  const root = chain[chain.length - 1]
  if (root.authority.toLowerCase() !== ROOT_AUTHORITY) return fail({ kind: 'not-rooted' })

  const rootScope = root.caveats[root.caveats.length - 1]
  const owner =
    rootScope && isAddressEqual(rootScope.enforcer, questScope.questScope)
      ? decodeQuestScopeTerms(rootScope.terms)?.wallet
      : undefined
  if (!owner) return fail({ kind: 'caveats', index: chain.length - 1 })

  // a lone link delegated to its owner is the self-delegation: the four vote methods, no cap
  const isSelf = chain.length === 1 && isAddressEqual(root.delegate, owner)
  const rootExpected = isSelf
    ? [...vaultCaveats(questScope.chainId, questScope.multivault, VOTE_SELECTORS), questScopeCaveat(questScope, { wallet: owner })]
    : voiceDelegationCaveats(questScope, owner)
  const relayExpected = delegateCaveats(questScope.chainId, questScope.multivault)
  const badIndex = chain.findIndex(
    (link, i) => !sameCaveats(link.caveats, i === chain.length - 1 ? rootExpected : relayExpected),
  )
  if (badIndex >= 0) return fail({ kind: 'caveats', index: badIndex })
  return { ok: true, owner, hashes }
}

/**
 * Whether the DelegationManager will accept a link's signature: by ECDSA when
 * the delegator has no code (a wallet), by ERC-1271 `isValidSignature` over
 * the typed-data hash otherwise (a voting account). A revert is a refusal.
 */
async function checkSignature(
  client: Pick<PublicClient, 'getCode' | 'readContract'>,
  delegation: Delegation,
  chainId: number,
): Promise<boolean> {
  const typedData = delegationTypedData(delegation, chainId)
  const code = await client.getCode({ address: delegation.delegator })
  if (!code || code === '0x') {
    const signer = await recoverTypedDataAddress({ ...typedData, signature: delegation.signature }).catch(() => null)
    return !!signer && isAddressEqual(signer, delegation.delegator)
  }
  try {
    const result = await client.readContract({
      address: delegation.delegator,
      abi: readAbi,
      functionName: 'isValidSignature',
      args: [hashTypedData(typedData), delegation.signature],
    })
    return result.toLowerCase() === ERC1271_MAGIC
  } catch {
    // a voting account that reverts on the signature refuses it, as the manager would
    return false
  }
}

/**
 * The full check of a voice's chain before redeeming it: shape, the root is
 * the owner's voting account (derived from the wallet its `QuestScope`
 * names), every signature, and no link revoked on the DelegationManager.
 */
export async function verifyVoiceChain(
  client: Pick<PublicClient, 'getCode' | 'readContract'>,
  chain: Delegation[],
  { redeemer, questScope }: { redeemer: Address; questScope: QuestScopeConfig },
): Promise<ChainCheck> {
  const shape = checkChainShape(chain, { redeemer, questScope })
  if (!shape.ok) return shape

  const root = chain[chain.length - 1]
  const expected = (await deriveVotingAccount(questScope.chainId, shape.owner)).address
  if (!isAddressEqual(root.delegator, expected)) {
    return fail({ kind: 'root-not-voting-account', delegator: root.delegator, expected })
  }

  const signatures = await Promise.all(chain.map((link) => checkSignature(client, link, questScope.chainId)))
  const badSignature = signatures.indexOf(false)
  if (badSignature >= 0) return fail({ kind: 'bad-signature', index: badSignature })

  const disabled = await Promise.all(
    shape.hashes.map((hash) =>
      client.readContract({
        address: FRAMEWORK.delegationManager,
        abi: readAbi,
        functionName: 'disabledDelegations',
        args: [hash],
      }),
    ),
  )
  const disabledIndex = disabled.indexOf(true)
  if (disabledIndex >= 0) return fail({ kind: 'disabled', index: disabledIndex, hash: shape.hashes[disabledIndex] })
  return shape
}
