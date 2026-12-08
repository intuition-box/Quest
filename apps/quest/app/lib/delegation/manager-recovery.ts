import type { Delegation } from '@metamask/smart-accounts-kit'
import { getDelegationHashOffchain } from '@metamask/smart-accounts-kit/utils'
import {
  hashTypedData,
  isAddressEqual,
  parseAbi,
  type Account,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type Transport,
  type WalletClient,
} from 'viem'

import { activeManager, type ManagerLinkReader } from './active-manager'
import { addSignerCallData, readManagerState, replaceSignerCallData, type DelegationManager } from './delegation-manager'
import { expiryOf } from './delegations'
import { FRAMEWORK } from './framework'
import { signDelegationWithKey, type ManagerKey } from './manager-key'
import { loadManagerKey, saveManagerKey, type KeyStorage } from './manager-key-store'
import type { QuestVoteEnforcerConfig } from './quest-vote-enforcer'
import { delegationTypedData, freshSalt, type SignedDelegation } from './signing'
import {
  buildUserOp,
  floatCovers,
  HANDLE_OPS_OVERHEAD,
  PRE_VERIFICATION_GAS,
  runUserOp,
  signUserOpWithWallet,
  VERIFICATION_GAS,
  type PackedUserOp,
  type Submitter,
  type UserOpResult,
} from './user-operation'

/**
 * A lost browser key (ADR 0051): the browser storage was cleared or the user
 * changed device, and the wallet is still a signer of its delegation manager.
 * The wallet replaces the old key by a new one in the same DM (or adds the new
 * one when the old is unknown), with a user operation it signs; the new key
 * re-signs, with no popup, the delegations and relays the old one had signed.
 *
 * The manager link is kept: this module never builds, signs, enables or
 * disables a delegation on the DelegationManager. A DM a key took over (the
 * wallet removed) is ADR 0036's path, only reported here.
 */

export type RecoveryContext = {
  config: QuestVoteEnforcerConfig
  /** The DM's code and signers, the manager link's signature and liveness. */
  client: Pick<PublicClient, 'getCode' | 'readContract' | 'verifyTypedData'>
  /** Where this browser keeps its manager key. */
  keys: KeyStorage
  /** The wallet's published manager links, as `activeManager` reads them. */
  links: ManagerLinkReader
}

/** The old key named by the plan: its address and whether the DM still counts it a signer. */
export type LostKey = { address: Address; isSigner: boolean }

export type RecoveryState =
  /** The browser holds a key the DM counts a signer: nothing to recover. */
  | { kind: 'healthy'; manager: DelegationManager; key: Address }
  /** No key in this browser's store; the DM exists and the wallet still signs for it. */
  | { kind: 'no-key'; manager: DelegationManager; lostKey: LostKey | null }
  /** The browser's stored key is not a signer of the DM (removed, or never added). */
  | { kind: 'key-not-signer'; manager: DelegationManager; lostKey: LostKey }
  /** The DM exists and the wallet is no longer its signer: ADR 0036's move to a new DM, not handled here. */
  | { kind: 'taken-over'; manager: DelegationManager }
  /** No live manager link, or its DM not deployed: the setup (account-setup.ts) finishes it, not a recovery. */
  | { kind: 'not-set-up'; manager: DelegationManager }
  /** Two or more live manager links: no DM is picked until the tie is settled (`activeManager`, ADR 0048). */
  | { kind: 'ambiguous-manager-link' }

/** A state the key replacement applies to. */
export type RecoverableState = Extract<RecoveryState, { kind: 'no-key' | 'key-not-signer' }>

/**
 * Where the wallet's recovery stands. `lostKey` names the old key when the
 * caller knows it though the browser lost it (the user picks it among the
 * DM's signers): with it still a signer, the plan replaces it rather than
 * adding a key beside it. A stored key that is not a signer is the old key
 * itself, and `lostKey` is then ignored.
 */
export async function detectRecovery(
  ctx: RecoveryContext,
  wallet: Address,
  { lostKey }: { lostKey?: Address } = {},
): Promise<RecoveryState> {
  const [active, stored] = await Promise.all([
    activeManager({ config: ctx.config, client: ctx.client, links: ctx.links }, wallet),
    loadManagerKey(ctx.config.chainId, wallet, ctx.keys),
  ])
  if (active.kind === 'ambiguous') return { kind: 'ambiguous-manager-link' }
  const { manager } = active
  if (active.kind === 'default') return { kind: 'not-set-up', manager }

  const asked = stored?.address ?? lostKey
  const state = await readManagerState(ctx.client, { dm: manager.address, wallet, key: asked })
  if (!state.deployed) return { kind: 'not-set-up', manager }
  if (!state.walletIsSigner) return { kind: 'taken-over', manager }
  if (stored) {
    if (state.keyIsSigner) return { kind: 'healthy', manager, key: stored.address }
    return { kind: 'key-not-signer', manager, lostKey: { address: stored.address, isSigner: false } }
  }
  return { kind: 'no-key', manager, lostKey: lostKey ? { address: lostKey, isSigner: state.keyIsSigner } : null }
}

export type KeyReplacement = {
  /** `replace-signer` swaps the old key for the new; `add-signer` adds the new one when the old is unknown or already gone. */
  kind: 'replace-signer' | 'add-signer'
  /** The DM's user operation callData. */
  callData: Hex
}

/** The DM's call that puts `newKey` in: `replaceSigner(old, new)` when the old key is known and still a signer, else `addSigner(new)`. */
export function planKeyReplacement(state: RecoverableState, newKey: Address): KeyReplacement {
  const { lostKey } = state
  if (lostKey && isAddressEqual(lostKey.address, newKey)) throw new Error('The new key is the lost one')
  if (lostKey?.isSigner) return { kind: 'replace-signer', callData: replaceSignerCallData(lostKey.address, newKey) }
  return { kind: 'add-signer', callData: addSignerCallData(newKey) }
}

/** Call gas of `addSigner` or `replaceSigner`, as `addSigner` ran on 13579 (step 4 stress test). */
const SIGNER_CHANGE_CALL_GAS = 300_000n

/** The DM's unsigned operation for the replacement; the DM exists, so no initCode. */
export function buildKeyReplacementUserOp(
  client: Pick<PublicClient, 'readContract'>,
  { chainId, manager, replacement }: { chainId: number; manager: DelegationManager; replacement: KeyReplacement },
): Promise<PackedUserOp> {
  return buildUserOp(client, {
    chainId,
    sender: manager.address,
    callData: replacement.callData,
    callGasLimit: SIGNER_CHANGE_CALL_GAS,
  })
}

/** Gas of the replacement's `handleOps` transaction, what the new key's float must cover when it submits. */
export const KEY_REPLACEMENT_GAS = VERIFICATION_GAS + SIGNER_CHANGE_CALL_GAS + PRE_VERIFICATION_GAS + HANDLE_OPS_OVERHEAD

export type RecoveryResult =
  | { ok: true; hash: Hex }
  /** The operation failed or was refused: no key is saved, the stored one is untouched. */
  | { ok: false; reason: string; message: string; hash?: Hex }
  /** The new key is a signer on chain but this browser failed to keep it: retry `saveManagerKey` with `key`. */
  | { ok: false; reason: 'key-not-saved'; message: string; hash: Hex; key: ManagerKey }

/**
 * Runs the replacement: the wallet signs the DM's user operation (EIP-712 on
 * the MultiSigDeleGator domain), `submitter` sends `handleOps`, and the new
 * key is saved only once the operation succeeded, so an interrupted recovery
 * never leaves a stored key that is not a signer.
 *
 * The submitter is the wallet, or the new key once it holds its float (ADR
 * 0045's float first: the wallet sends the float before this call, and the
 * key submits). A key submitter is checked to cover the gas before the wallet
 * is asked to sign.
 */
export async function recoverKey({
  ctx,
  client,
  wallet,
  state,
  newKey,
  submitter,
}: {
  ctx: Pick<RecoveryContext, 'config' | 'keys'>
  client: Pick<PublicClient, 'readContract' | 'estimateFeesPerGas' | 'getBalance'>
  wallet: WalletClient<Transport, Chain | undefined, Account>
  state: RecoverableState
  newKey: ManagerKey
  submitter: Submitter
}): Promise<RecoveryResult> {
  const { chainId } = ctx.config
  if (isAddressEqual(submitter.address, newKey.address)) {
    const float = await floatCovers(client, { key: newKey.address, gas: KEY_REPLACEMENT_GAS })
    if (!float.ok) {
      return { ok: false, reason: 'float-too-low', message: `The new key holds ${float.have} wei; it needs ${float.need}` }
    }
  }
  const replacement = planKeyReplacement(state, newKey.address)
  const op = await buildKeyReplacementUserOp(client, { chainId, manager: state.manager, replacement })
  const result: UserOpResult = await runUserOp({
    chainId,
    op,
    sign: (unsigned) => signUserOpWithWallet(wallet, unsigned, { chainId, accountName: 'MultiSigDeleGator' }),
    submitter,
  })
  if (!result.ok) return result
  try {
    await saveManagerKey(chainId, state.manager.wallet, newKey, ctx.keys)
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error)
    return { ok: false, reason: 'key-not-saved', message: `The new key is a signer but was not kept: ${cause}`, hash: result.hash, key: newKey }
  }
  return { ok: true, hash: result.hash }
}

export type ResignContext = {
  config: QuestVoteEnforcerConfig
  /** The DM's ERC-1271 answer, the DelegationManager's disabled set, the latest block's time. */
  client: Pick<PublicClient, 'readContract' | 'getBlock'>
}

export type ResignSkip = {
  hash: Hex
  reason:
    /** Its delegator is not this DM: not the key's to re-sign. */
    | 'other-delegator'
    /** Its `TimestampEnforcer` expiry has passed. */
    | 'expired'
    /** Disabled on the DelegationManager: the delegator meant it dead. */
    | 'disabled'
    /** The DM still accepts its signature (signed by a key still a signer): nothing to redo. */
    | 'still-valid'
}

export type ResignPlan = {
  /** Each void delegation and its unsigned copy: same delegate, terms, authority and expiry, a fresh salt. */
  replacements: { old: SignedDelegation; unsigned: Delegation }[]
  skipped: ResignSkip[]
}

const ERC1271_MAGIC = '0x1626ba7e'

const readAbi = parseAbi([
  'function isValidSignature(bytes32 hash, bytes signature) view returns (bytes4)',
  'function disabledDelegations(bytes32 hash) view returns (bool)',
])

/**
 * The delegations and relays to re-sign after a key replacement (ADR 0051):
 * those `manager` gave whose signature it no longer accepts (ERC-1271), skipping
 * the expired and the disabled ones. Each copy keeps every field but the salt,
 * so its caveats (terms with the delegate link, expiry) and its authority are
 * the signed ones byte for byte; the fresh salt gives it a new hash. The old
 * ones need no `disableDelegation`: their signature is void.
 *
 * Hashes are recomputed from the delegations, never read from their `hash`
 * field. A relay below a re-signed delegation names the old hash as its
 * authority: it is another DM's, and breaks with it.
 */
export async function planResign(
  ctx: ResignContext,
  { manager, signed }: { manager: Address; signed: readonly SignedDelegation[] },
): Promise<ResignPlan> {
  const { timestamp: now } = await ctx.client.getBlock({ blockTag: 'latest' })
  const checked = await Promise.all(
    signed.map(async (old): Promise<{ old: SignedDelegation; skip: ResignSkip['reason'] | null; hash: Hex }> => {
      const hash = getDelegationHashOffchain(old)
      if (!isAddressEqual(old.delegator, manager)) return { old, hash, skip: 'other-delegator' }
      const expiry = expiryOf(old)
      if (expiry !== null && now >= expiry) return { old, hash, skip: 'expired' }
      const [disabled, valid] = await Promise.all([
        ctx.client.readContract({ address: FRAMEWORK.delegationManager, abi: readAbi, functionName: 'disabledDelegations', args: [hash] }),
        signatureAccepted(ctx, old),
      ])
      if (disabled) return { old, hash, skip: 'disabled' }
      return { old, hash, skip: valid ? 'still-valid' : null }
    }),
  )
  const plan: ResignPlan = { replacements: [], skipped: [] }
  for (const { old, hash, skip } of checked) {
    if (skip) plan.skipped.push({ hash, reason: skip })
    else plan.replacements.push({ old, unsigned: copyWithFreshSalt(old) })
  }
  return plan
}

/** The new key signs each copy (raw digest, no popup), for the publisher to share. */
export function runResign(
  key: Pick<ManagerKey, 'privateKey'>,
  chainId: number,
  plan: Pick<ResignPlan, 'replacements'>,
): Promise<SignedDelegation[]> {
  return Promise.all(plan.replacements.map(({ unsigned }) => signDelegationWithKey(key, unsigned, chainId)))
}

function copyWithFreshSalt(old: SignedDelegation): Delegation {
  const { hash: _hash, ...delegation } = old
  return { ...delegation, caveats: delegation.caveats.map((c) => ({ ...c })), salt: freshSalt(), signature: '0x' }
}

/** Whether the delegator DM accepts the delegation's signature now; a revert is a refusal. */
async function signatureAccepted(ctx: ResignContext, delegation: SignedDelegation): Promise<boolean> {
  const answer = await ctx.client
    .readContract({
      address: delegation.delegator,
      abi: readAbi,
      functionName: 'isValidSignature',
      args: [hashTypedData(delegationTypedData(delegation, ctx.config.chainId)), delegation.signature],
    })
    .catch(() => null)
  return answer?.toLowerCase() === ERC1271_MAGIC
}
