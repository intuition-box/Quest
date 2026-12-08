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
import { createManagerKey, signDelegationWithKey, type ManagerKey } from './manager-key'
import {
  loadManagerKey,
  loadPendingManagerKey,
  promotePendingManagerKey,
  savePendingManagerKey,
  type KeyStorage,
} from './manager-key-store'
import type { QuestVoteEnforcerConfig } from './quest-vote-enforcer'
import { delegationTypedData, type SignedDelegation } from './signing'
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
 * re-signs, with no popup, the delegations and relays the old one had signed,
 * each with its own salt, so its hash and the relays below it stay.
 *
 * The new key waits in the store's pending slot from its creation (before the
 * wallet sends it its float) until the operation succeeds; only then does it
 * become the key in use.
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
  /** An earlier recovery's pending key is already a signer (its operation landed, the promotion did not): promote it, no new operation. */
  | { kind: 'pending-key-signer'; manager: DelegationManager; key: ManagerKey }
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
  const [active, stored, pending] = await Promise.all([
    activeManager({ config: ctx.config, client: ctx.client, links: ctx.links }, wallet),
    loadManagerKey(ctx.config.chainId, wallet, ctx.keys),
    loadPendingManagerKey(ctx.config.chainId, wallet, ctx.keys),
  ])
  if (active.kind === 'ambiguous') return { kind: 'ambiguous-manager-link' }
  const { manager } = active
  if (active.kind === 'default') return { kind: 'not-set-up', manager }

  const asked = stored?.address ?? lostKey
  const state = await readManagerState(ctx.client, { dm: manager.address, wallet, key: asked })
  if (!state.deployed) return { kind: 'not-set-up', manager }
  if (!state.walletIsSigner) return { kind: 'taken-over', manager }
  if (stored && state.keyIsSigner) return { kind: 'healthy', manager, key: stored.address }
  if (pending) {
    const { keyIsSigner } = await readManagerState(ctx.client, { dm: manager.address, wallet, key: pending.address })
    if (keyIsSigner) return { kind: 'pending-key-signer', manager, key: pending }
  }
  if (stored) {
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

/**
 * The new key of a recovery: the pending one an interrupted recovery left
 * (it may already hold its float), else a new key kept in the pending slot
 * before anything is sent to it.
 */
export async function prepareNewKey(chainId: number, wallet: Address, keys: KeyStorage): Promise<ManagerKey> {
  const pending = await loadPendingManagerKey(chainId, wallet, keys)
  if (pending) return pending
  const key = createManagerKey()
  await savePendingManagerKey(chainId, wallet, key, keys)
  return key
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
  /** The new key is a signer on chain but its promotion failed: it stays pending, and `detectRecovery` reports `pending-key-signer`. */
  | { ok: false; reason: 'key-not-saved'; message: string; hash: Hex; key: ManagerKey }

/**
 * Runs the replacement: the wallet signs the DM's user operation (EIP-712 on
 * the MultiSigDeleGator domain), `submitter` sends `handleOps`, and the new
 * key, which must be the pending one (`prepareNewKey`), is promoted to the key
 * in use only once the operation succeeded: an interrupted recovery never
 * leaves a key in use that is not a signer, and resumes with the same key.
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
  const owner = state.manager.wallet
  const pending = await loadPendingManagerKey(chainId, owner, ctx.keys)
  if (!pending || !isAddressEqual(pending.address, newKey.address)) {
    return { ok: false, reason: 'key-not-pending', message: 'The new key is not the pending one: prepare it first' }
  }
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
    await promotePendingManagerKey(chainId, owner, newKey, ctx.keys)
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
  /** Each void delegation and its unsigned copy: every field kept, salt included, so the hash is the same. */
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
 * the expired and the disabled ones. Each copy keeps every field, the salt
 * included, and drops only the signature: the hash is unchanged, so the relays
 * other DMs built below it (their authority) stay valid, and only the new
 * signature differs. The old signature is void once its key is no longer a
 * signer; nothing is disabled.
 *
 * Hashes are recomputed from the delegations, never read from their `hash` field.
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
    else plan.replacements.push({ old, unsigned: unsignedCopy(old) })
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

function unsignedCopy(old: SignedDelegation): Delegation {
  const { hash: _hash, ...delegation } = old
  return { ...delegation, caveats: delegation.caveats.map((c) => ({ ...c })), signature: '0x' }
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
