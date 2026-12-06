import { ROOT_AUTHORITY, type Delegation } from '@metamask/smart-accounts-kit'
import {
  createCaveatBuilder,
  getDelegationHashOffchain,
  SIGNABLE_DELEGATION_TYPED_DATA,
  toDelegationStruct,
} from '@metamask/smart-accounts-kit/utils'
import {
  bytesToHex,
  toFunctionSelector,
  type Account,
  type Address,
  type Chain,
  type Hex,
  type Transport,
  type WalletClient,
} from 'viem'

import { FRAMEWORK, votingEnvironment } from './framework'

/**
 * The self-delegation: the voting account hands its wallet the right to vote
 * with it (spec/plan/quest-delegation.md, ADR 0003).
 *
 * Its caveats are the voice-delegation set of spec/plan/quest-delegation.md without the
 * spending cap (the wallet votes with its own TRUST, ADR 0003) and without
 * `QuestScope`, which does not exist yet; the wallet re-signs once it lands.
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
function freshSalt(): Hex {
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
 * The wallet signs for its voting account: a HybridDeleGator accepts its EOA
 * owner's ECDSA signature (ERC-1271), so the wallet popup is the only signer.
 */
export async function signSelfDelegation(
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
