import { ExecutionMode, Implementation, ROOT_AUTHORITY, type Delegation } from '@metamask/smart-accounts-kit'
import { encodeSingleExecution, getCounterfactualAccountData, getDelegationHashOffchain } from '@metamask/smart-accounts-kit/utils'
import {
  concat,
  encodeFunctionData,
  encodePacked,
  getAddress,
  isAddressEqual,
  keccak256,
  pad,
  size,
  slice,
  stringToHex,
  toFunctionSelector,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem'
import { entryPoint07Abi, type UserOperation } from 'viem/account-abstraction'

import { accountAbi } from './account-operation'
import { hybridKeyAbi, type BrowserKey } from './browser-key'
import { expiryCaveat } from './delegations'
import { FRAMEWORK, votingEnvironment } from './framework'
import { questVoteCaveat, type QuestVoteEnforcerConfig } from './quest-vote-enforcer'
import { freshSalt } from './signing'
import type { WalletCall } from './voting-account'

/**
 * The delegation manager account: who delegations name, in place of a wallet.
 *
 *   Max's voting account ─(1)─▶ Max's manager ─(2)─▶ Saulo's manager ─(3)─▶ Zet's manager
 *        wallet, once              browser key           browser key
 *
 * - It is a HybridDeleGator derived from the wallet, as the voting account is,
 *   with a salt of its own: its address is known before it exists, so a
 *   delegation can name the manager of someone who never opened the app.
 * - The wallet is its owner and can always sign for it; each browser adds its
 *   key once (`buildManagerSetupUserOp`) and then signs with no popup.
 * - It holds no TRUST and no approval. What it can do with the owner's budget
 *   is bounded by link 1 (`buildManagerLink`).
 *
 * The derivation (factory, implementation, salt) must never change: a
 * delegation given to a manager derived otherwise names an account nobody
 * controls.
 */

/** The salt of every delegation manager. Never change it. */
export const MANAGER_SALT: Hex = keccak256(stringToHex('quest.delegation-manager.v1'))

export type DelegationManagerAccount = {
  owner: Address
  address: Address
  /** `SimpleFactory.deploy` calldata: who sends it does not matter. */
  factoryData: Hex
}

/** The delegation manager of `owner`: its address before any code exists. */
export async function deriveDelegationManager(chainId: number, owner: Address): Promise<DelegationManagerAccount> {
  const env = votingEnvironment(chainId)
  const { address, factoryData } = await getCounterfactualAccountData({
    factory: env.SimpleFactory,
    implementations: env.implementations,
    implementation: Implementation.Hybrid,
    // owner EOA, no key yet: keys are added after, so the address depends on the wallet alone
    deployParams: [owner, [], [], []],
    deploySalt: MANAGER_SALT,
  })
  return { owner, address, factoryData }
}

const managerAddresses = new Map<string, Promise<Address>>()

/** The address of `wallet`'s delegation manager on `chainId`; derived once per wallet. */
export function managerOf(chainId: number, wallet: Address): Promise<Address> {
  const key = `${chainId}:${wallet.toLowerCase()}`
  const known = managerAddresses.get(key)
  if (known) return known
  const derived = deriveDelegationManager(chainId, wallet).then((m) => m.address)
  managerAddresses.set(key, derived)
  derived.catch(() => managerAddresses.delete(key))
  return derived
}

/** The wallet a manager link's caveats name (the receiver its calldata caveat pins); null when they are not the app's. */
export function managerLinkWallet(link: Delegation, multivault: Address): Address | null {
  const calldata = link.caveats[2]
  if (!calldata || size(calldata.terms) !== 64) return null
  const wallet = getAddress(slice(calldata.terms, 44, 64))
  return isManagerLink(link, multivault, wallet) ? wallet : null
}

/** Deploys the manager through the framework's factory; anyone can send it. */
export function buildManagerDeployCall(manager: DelegationManagerAccount): WalletCall & { data: Hex } {
  return { to: FRAMEWORK.simpleFactory, data: manager.factoryData, value: 0n }
}

/** Verification gas of the setup operation: it deploys the account before it checks the signature. */
const SETUP_VERIFICATION_GAS = 1_500_000n
const SETUP_CALL_GAS = 300_000n
const VERIFICATION_GAS = 200_000n

/** An unsigned, fee-less user operation of `sender` at its EntryPoint nonce. */
async function accountOp(
  client: Pick<PublicClient, 'readContract'>,
  sender: Address,
  fields: Pick<UserOperation<'0.7'>, 'callData' | 'callGasLimit'> & Partial<UserOperation<'0.7'>>,
): Promise<UserOperation<'0.7'>> {
  const nonce = await client.readContract({ address: FRAMEWORK.entryPoint, abi: entryPoint07Abi, functionName: 'getNonce', args: [sender, 0n] })
  return {
    sender,
    nonce,
    verificationGasLimit: VERIFICATION_GAS,
    preVerificationGas: 0n,
    maxFeePerGas: 0n,
    maxPriorityFeePerGas: 0n,
    signature: '0x',
    ...fields,
  }
}

/**
 * The unsigned operation that makes this browser a signer of the manager: it
 * deploys the account when it has no code yet, and registers `key`. The wallet
 * signs it (one signature) and sends `handleOps` (one transaction).
 */
export async function buildManagerSetupUserOp(
  client: Pick<PublicClient, 'readContract' | 'getCode'>,
  { chainId, manager, key }: { chainId: number; manager: DelegationManagerAccount; key: Pick<BrowserKey, 'keyId' | 'x' | 'y'> },
): Promise<UserOperation<'0.7'>> {
  votingEnvironment(chainId)
  const code = await client.getCode({ address: manager.address })
  const deployed = !!code && code !== '0x'
  return accountOp(client, manager.address, {
    callData: encodeFunctionData({ abi: hybridKeyAbi, functionName: 'addKey', args: [key.keyId, key.x, key.y] }),
    callGasLimit: SETUP_CALL_GAS,
    ...(deployed ? {} : { factory: FRAMEWORK.simpleFactory, factoryData: manager.factoryData, verificationGasLimit: SETUP_VERIFICATION_GAS }),
  })
}

const DEPOSIT = toFunctionSelector('function deposit(address,bytes32,uint256,uint256)')
const DEPOSIT_BATCH = toFunctionSelector('function depositBatch(address,bytes32[],uint256[],uint256[],uint256[])')

/**
 * Link 1's caveats: what the manager may make the voting account do, whatever
 * its keys sign afterwards. Only a `deposit` or `depositBatch` on the
 * MultiVault, crediting the owner's wallet. It cannot carry
 * `QuestVoteEnforcer`: that enforcer's use flag is per delegation and per
 * quest, and link 1 stands under every delegate's chain. The per-delegate
 * limits (domain, cap, window, entries) are on the links after it.
 */
export function managerLinkCaveats(multivault: Address, wallet: Address): Delegation['caveats'] {
  return [
    { enforcer: FRAMEWORK.enforcers.allowedTargets, terms: multivault, args: '0x' },
    { enforcer: FRAMEWORK.enforcers.allowedMethods, terms: concat([DEPOSIT, DEPOSIT_BATCH]), args: '0x' },
    // the receiver is the first argument of both: calldata bytes 4..36
    { enforcer: FRAMEWORK.enforcers.allowedCalldata, terms: encodePacked(['uint256', 'bytes32'], [4n, pad(wallet)]), args: '0x' },
  ]
}

/** Whether `link` is a voting account's link to its manager, with exactly the caveats the app signs for `wallet`. */
export function isManagerLink(link: Delegation, multivault: Address, wallet: Address): boolean {
  if (link.authority.toLowerCase() !== ROOT_AUTHORITY.toLowerCase()) return false
  const expected = managerLinkCaveats(multivault, wallet)
  return (
    link.caveats.length === expected.length &&
    expected.every((c, i) => isAddressEqual(c.enforcer, link.caveats[i].enforcer) && c.terms.toLowerCase() === link.caveats[i].terms.toLowerCase())
  )
}

/** The unsigned link 1: the owner's voting account to the owner's manager. The wallet signs it, once. */
export function buildManagerLink({
  multivault,
  votingAccount,
  manager,
}: {
  multivault: Address
  votingAccount: Address
  manager: DelegationManagerAccount
}): Delegation {
  return {
    delegate: manager.address,
    delegator: votingAccount,
    authority: ROOT_AUTHORITY,
    caveats: managerLinkCaveats(multivault, manager.owner),
    salt: freshSalt(),
    signature: '0x',
  }
}

/**
 * The unsigned delegation of the owner's voice to a delegate's manager: it
 * stands on link 1 and carries the `QuestVoteEnforcer` limits. The owner's
 * manager signs it (this browser's key, or the wallet as its owner).
 */
export function buildManagerDelegation({
  config,
  link,
  ownerWallet,
  delegateManager,
  domainId,
  capPerQuest,
  expiresAt,
}: {
  config: QuestVoteEnforcerConfig
  /** Link 1, signed: the owner's voting account to the owner's manager. */
  link: Delegation
  ownerWallet: Address
  delegateManager: Address
  domainId: Hex
  capPerQuest: bigint
  expiresAt?: bigint
}): Delegation {
  if (!isManagerLink(link, config.multivault, ownerWallet)) throw new Error('Not the owner’s link to its delegation manager')
  if (isAddressEqual(delegateManager, link.delegate)) throw new Error('A delegation names another manager than the owner’s')
  if (capPerQuest <= 0n) throw new Error('A delegation’s cap per quest is above zero')
  return {
    delegate: delegateManager,
    delegator: link.delegate,
    authority: getDelegationHashOffchain(link),
    caveats: [questVoteCaveat(config, { wallet: ownerWallet, domainId, capPerQuest }), ...(expiresAt === undefined ? [] : [expiryCaveat(expiresAt)])],
    salt: freshSalt(),
    signature: '0x',
  }
}

/** Call gas of a manager's vote: `redeemDelegations` for every carried voice. */
const VOTE_CALL_GAS_BASE = 300_000n
const VOTE_CALL_GAS_PER_VOICE = 900_000n

/**
 * The unsigned operation by which a manager runs `call` (the vote for the
 * voices it carries, a `redeemDelegations` on the DelegationManager). The
 * manager's key signs it; the delegate's wallet sends `handleOps`. With
 * `deploy`, the operation creates the manager first: a delegate who never set
 * it up votes all the same, its wallet signing as the manager's owner.
 */
export function buildManagerCallUserOp(
  client: Pick<PublicClient, 'readContract'>,
  {
    chainId,
    manager,
    call,
    voices,
    deploy,
  }: { chainId: number; manager: Address; call: WalletCall & { data: Hex }; voices: number; deploy?: DelegationManagerAccount },
): Promise<UserOperation<'0.7'>> {
  votingEnvironment(chainId)
  return accountOp(client, manager, {
    callData: encodeFunctionData({
      abi: accountAbi,
      functionName: 'execute',
      args: [ExecutionMode.SingleDefault, encodeSingleExecution({ target: call.to, value: call.value, callData: call.data })],
    }),
    callGasLimit: VOTE_CALL_GAS_BASE + VOTE_CALL_GAS_PER_VOICE * BigInt(Math.max(1, voices)),
    ...(deploy ? { factory: FRAMEWORK.simpleFactory, factoryData: deploy.factoryData, verificationGasLimit: SETUP_VERIFICATION_GAS } : {}),
  })
}
