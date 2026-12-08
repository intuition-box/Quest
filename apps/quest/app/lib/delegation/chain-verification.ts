import { ANY_BENEFICIARY, ROOT_AUTHORITY, type Delegation } from '@metamask/smart-accounts-kit'
import { getDelegationHashOffchain } from '@metamask/smart-accounts-kit/utils'
import {
  getAddress,
  hashTypedData,
  isAddressEqual,
  parseAbi,
  recoverTypedDataAddress,
  size,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem'

import { isManagerLink, managerOf } from './delegation-manager'
import { FRAMEWORK } from './framework'
import { decodeQuestVoteTerms, type QuestVoteEnforcerConfig } from './quest-vote-enforcer'
import { delegationTypedData } from './signing'
import { deriveVotingAccount } from './voting-account'

/**
 * Checks a chain before the app redeems it: what the DelegationManager will
 * check (signatures, links, authority, revocation), plus what only the app
 * knows (the root is the owner's voting account, every link carries the
 * caveat set the app signs, ADR 0012). A published delegation is never
 * trusted unverified (spec/plan/quest-delegation.md "Delegations").
 * Verdicts are values; a failed network read rejects.
 */

export type ChainFault =
  | { kind: 'empty' }
  | { kind: 'any-delegate'; index: number }
  | { kind: 'not-the-redeemer'; delegate: Address; redeemer: Address }
  | { kind: 'broken-authority'; index: number }
  | { kind: 'broken-link'; index: number }
  | { kind: 'not-rooted' }
  /** The chain's root is not the owner's voting account handing its voice to the owner's delegation manager. */
  | { kind: 'no-manager-link' }
  | { kind: 'root-not-manager'; delegate: Address; expected: Address }
  | { kind: 'caveats'; index: number }
  /** A link names another owner's wallet than the root's. */
  | { kind: 'mixed-owners'; index: number }
  /** A chain that hands the owner's voice back to the owner's own manager: not a delegation (ADR 0012). */
  | { kind: 'self-delegation' }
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

/** The owner a link's caveats name, when they are `[QuestVoteEnforcer]` or `[QuestVoteEnforcer, TimestampEnforcer]`. */
function linkOwner(link: Delegation, config: QuestVoteEnforcerConfig): Address | null {
  const [enforcer, expiry, ...rest] = link.caveats
  if (!enforcer || rest.length > 0 || !isAddressEqual(enforcer.enforcer, config.enforcer)) return null
  if (expiry && (!isAddressEqual(expiry.enforcer, FRAMEWORK.enforcers.timestamp) || size(expiry.terms) !== 32)) return null
  const terms = decodeQuestVoteTerms(enforcer.terms)
  return terms ? getAddress(terms.wallet) : null
}

/**
 * The chain's shape, from the delegations alone: the leaf names the redeemer,
 * each link stands on its parent (authority, delegator = parent's delegate),
 * the root on `ROOT_AUTHORITY`. The root is the owner's link to its delegation
 * manager, with the caveats the app signs for it (`delegation-manager.ts`);
 * every link above it carries the Quest caveat set naming that one owner.
 */
export function checkChainShape(
  chain: Delegation[],
  { redeemer, config }: { redeemer: Address; config: QuestVoteEnforcerConfig },
): ChainCheck {
  if (chain.length === 0) return fail({ kind: 'empty' })
  const anyIndex = chain.findIndex((link) => isAddressEqual(link.delegate, ANY_DELEGATE))
  if (anyIndex >= 0) return fail({ kind: 'any-delegate', index: anyIndex })
  if (!isAddressEqual(chain[0].delegate, redeemer)) return fail({ kind: 'not-the-redeemer', delegate: chain[0].delegate, redeemer })
  const hashes = chain.map(delegationHash)
  for (let i = 0; i < chain.length - 1; i++) {
    if (chain[i].authority.toLowerCase() !== hashes[i + 1].toLowerCase()) return fail({ kind: 'broken-authority', index: i })
    if (!isAddressEqual(chain[i].delegator, chain[i + 1].delegate)) return fail({ kind: 'broken-link', index: i })
  }
  const root = chain[chain.length - 1]
  if (root.authority.toLowerCase() !== ROOT_AUTHORITY.toLowerCase()) return fail({ kind: 'not-rooted' })

  // a voice is at least two links: the owner's link to its manager, then a delegation
  if (chain.length < 2) return fail({ kind: 'no-manager-link' })
  const voice = chain.slice(0, -1)
  const owners = voice.map((link) => linkOwner(link, config))
  const badIndex = owners.findIndex((owner) => owner === null)
  if (badIndex >= 0) return fail({ kind: 'caveats', index: badIndex })
  const owner = owners[owners.length - 1] as Address // every entry is non-null past the check above
  const mixed = owners.findIndex((o) => !o || !isAddressEqual(o, owner))
  if (mixed >= 0) return fail({ kind: 'mixed-owners', index: mixed })
  if (!isManagerLink(root, config.multivault, owner)) return fail({ kind: 'no-manager-link' })
  if (voice.some((link) => isAddressEqual(link.delegate, root.delegate))) return fail({ kind: 'self-delegation' })
  return { ok: true, owner, hashes }
}

/**
 * Whether the DelegationManager will accept a link's signature: by ECDSA when
 * the delegator has no code (a wallet), by ERC-1271 `isValidSignature` over
 * the typed-data hash otherwise (a voting account). A revert is a refusal.
 * The code and the ERC-1271 answer are read together, one round trip: the
 * answer of a code-less delegator is ignored.
 */
async function checkSignature(
  client: Pick<PublicClient, 'getCode' | 'readContract'>,
  delegation: Delegation,
  chainId: number,
): Promise<boolean> {
  const typedData = delegationTypedData(delegation, chainId)
  const [code, erc1271] = await Promise.all([
    client.getCode({ address: delegation.delegator }),
    client
      .readContract({
        address: delegation.delegator,
        abi: readAbi,
        functionName: 'isValidSignature',
        args: [hashTypedData(typedData), delegation.signature],
      })
      // a voting account that reverts on the signature refuses it, as the manager would; a wallet has no answer
      .catch(() => null),
  ])
  if (!code || code === '0x') {
    const signer = await recoverTypedDataAddress({ ...typedData, signature: delegation.signature }).catch(() => null)
    return !!signer && isAddressEqual(signer, delegation.delegator)
  }
  return erc1271?.toLowerCase() === ERC1271_MAGIC
}

/**
 * The full check of a chain before redeeming it: shape, the root's accounts
 * are the owner's voting account and delegation manager (derived from the
 * wallet the terms name), every signature, and no link disabled on the
 * DelegationManager.
 */
export async function verifyChain(
  client: Pick<PublicClient, 'getCode' | 'readContract'>,
  chain: Delegation[],
  { redeemer, config }: { redeemer: Address; config: QuestVoteEnforcerConfig },
): Promise<ChainCheck> {
  const shape = checkChainShape(chain, { redeemer, config })
  if (!shape.ok) return shape

  const root = chain[chain.length - 1]
  const rooted = await checkRoot(root, shape.owner, config)
  if (rooted) return fail(rooted)
  return checkLive(client, chain, shape, config)
}

/** The root's two accounts are the owner's: its voting account hands the voice to its delegation manager. */
async function checkRoot(root: Delegation, owner: Address, config: QuestVoteEnforcerConfig): Promise<ChainFault | null> {
  const [account, manager] = await Promise.all([deriveVotingAccount(config.chainId, owner), managerOf(config.chainId, owner)])
  if (!isAddressEqual(root.delegator, account.address)) return { kind: 'root-not-voting-account', delegator: root.delegator, expected: account.address }
  if (!isAddressEqual(root.delegate, manager)) return { kind: 'root-not-manager', delegate: root.delegate, expected: manager }
  return null
}

/**
 * The check of a wallet's link to its delegation manager on its own: what the
 * app and the Quest publisher verify before sharing it. It carries no voice
 * until a delegation stands on it.
 */
export async function verifyManagerLink(
  client: Pick<PublicClient, 'getCode' | 'readContract'>,
  link: Delegation,
  { wallet, config }: { wallet: Address; config: QuestVoteEnforcerConfig },
): Promise<ChainCheck> {
  if (!isManagerLink(link, config.multivault, wallet)) return fail({ kind: 'no-manager-link' })
  const rooted = await checkRoot(link, wallet, config)
  if (rooted) return fail(rooted)
  return checkLive(client, [link], { ok: true, owner: getAddress(wallet), hashes: [delegationHash(link)] }, config)
}

/** Every signature holds and no link is disabled on the DelegationManager. */
async function checkLive(
  client: Pick<PublicClient, 'getCode' | 'readContract'>,
  chain: Delegation[],
  shape: ChainCheck & { ok: true },
  config: QuestVoteEnforcerConfig,
): Promise<ChainCheck> {

  // signatures and revocations read together: one round trip for the whole chain
  const [signatures, disabled] = await Promise.all([
    Promise.all(chain.map((link) => checkSignature(client, link, config.chainId))),
    Promise.all(
      shape.hashes.map((hash) =>
        client.readContract({ address: FRAMEWORK.delegationManager, abi: readAbi, functionName: 'disabledDelegations', args: [hash] }),
      ),
    ),
  ])
  const badSignature = signatures.indexOf(false)
  if (badSignature >= 0) return fail({ kind: 'bad-signature', index: badSignature })
  const disabledIndex = disabled.indexOf(true)
  if (disabledIndex >= 0) return fail({ kind: 'disabled', index: disabledIndex, hash: shape.hashes[disabledIndex] })
  return shape
}
