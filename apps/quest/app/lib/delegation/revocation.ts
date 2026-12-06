import { ExecutionMode, ROOT_AUTHORITY, type Delegation } from '@metamask/smart-accounts-kit'
import { signUserOperation } from '@metamask/smart-accounts-kit/actions'
import { encodeBatchExecution, getDelegationHashOffchain, toDelegationStruct } from '@metamask/smart-accounts-kit/utils'
import {
  decodeEventLog,
  encodeFunctionData,
  isAddressEqual,
  parseAbi,
  type Account,
  type Address,
  type Chain,
  type Hex,
  type Log,
  type PublicClient,
  type Transport,
  type WalletClient,
} from 'viem'
import {
  entryPoint07Abi,
  getUserOperationHash,
  toPackedUserOperation,
  type UserOperation,
} from 'viem/account-abstraction'

import { FRAMEWORK, votingEnvironment } from './framework'
import { preflightCall, refusal, type Preflight } from './vote'
import type { WalletCall } from './voting-account'

/**
 * Revocation is native: the delegator calls `DelegationManager.disableDelegation`
 * and every chain holding that delegation is refused from then on
 * (spec/plan/quest-delegation.md "Delegations", ADRs 0004, 0015).
 *
 * - A relay's delegator is the carrier's wallet: one plain transaction.
 * - A delegation's delegator is the owner's voting account, which moves
 *   only through the EntryPoint (`onlyEntryPointOrSelf`). No bundler runs on
 *   13579, so the wallet signs the account's user operation and sends
 *   `EntryPoint.handleOps` itself, as its own beneficiary. The operation asks
 *   no fee: the voting account prefunds nothing and its TRUST stays whole; the
 *   wallet pays its own transaction's gas.
 */

const managerAbi = parseAbi([
  'struct Caveat { address enforcer; bytes terms; bytes args; }',
  'struct Delegation { address delegate; address delegator; bytes32 authority; Caveat[] caveats; uint256 salt; bytes signature; }',
  'function disableDelegation(Delegation delegation)',
])
/** `DeleGatorCore.execute(ModeCode, bytes)`, `onlyEntryPoint`. */
const accountAbi = parseAbi(['function execute(bytes32 mode, bytes executionCalldata)'])

/**
 * Gas limits, set rather than estimated: there is no bundler to estimate them.
 * A one-delegation revocation used 149,222 gas in all (`handleOps` included)
 * on a 13579 fork (ADR 0015), under the 500,000 these limits give it; unused
 * gas costs nothing, since the operation pays no fee.
 */
const VERIFICATION_GAS = 200_000n
const CALL_GAS_BASE = 50_000n
const CALL_GAS_PER_DISABLE = 100_000n
/** The EntryPoint's own work around the operation: the outer transaction's margin. */
const HANDLE_OPS_OVERHEAD = 150_000n

const disableCalldata = (delegation: Delegation): Hex =>
  encodeFunctionData({
    abi: managerAbi,
    functionName: 'disableDelegation',
    args: [toDelegationStruct(delegation)],
  })

function assertDelegator(delegation: Delegation, delegator: Address): void {
  if (!isAddressEqual(delegation.delegator, delegator)) {
    throw new Error(`${delegator} is not the delegator of this delegation: the manager would revert InvalidDelegator`)
  }
}

/**
 * The carrier revokes a relay it signed: its wallet calls
 * `disableDelegation` directly. Only that voice leaves the carrier's
 * delegate; the carrier keeps it (ADR 0004).
 */
export function buildRevokeRelayCall({
  carrierWallet,
  relay,
}: {
  carrierWallet: Address
  relay: Delegation
}): WalletCall & { data: Hex } {
  if (relay.authority.toLowerCase() === ROOT_AUTHORITY.toLowerCase()) {
    throw new Error('This delegation is not a relay: a delegation is revoked by its voting account')
  }
  assertDelegator(relay, carrierWallet)
  return { to: FRAMEWORK.delegationManager, data: disableCalldata(relay), value: 0n }
}

/**
 * The unsigned user operation by which `votingAccount` disables
 * `delegations`: one batch execution of `disableDelegation` calls on the
 * DelegationManager, at the account's EntryPoint nonce (key 0), with zero
 * fees. A batch reverts whole, so every delegation must be the account's own
 * and listed once; `preflightRevocation` catches those already disabled.
 */
export async function buildRevocationUserOp(
  client: Pick<PublicClient, 'readContract'>,
  { chainId, votingAccount, delegations }: { chainId: number; votingAccount: Address; delegations: Delegation[] },
): Promise<UserOperation<'0.7'>> {
  votingEnvironment(chainId)
  if (delegations.length === 0) throw new Error('Nothing to revoke')
  const hashes = new Set<string>()
  for (const delegation of delegations) {
    assertDelegator(delegation, votingAccount)
    const hash = getDelegationHashOffchain(delegation).toLowerCase()
    if (hashes.has(hash)) throw new Error(`Delegation ${hash} is listed twice: the second disable would revert`)
    hashes.add(hash)
  }

  const nonce = await client.readContract({
    address: FRAMEWORK.entryPoint,
    abi: entryPoint07Abi,
    functionName: 'getNonce',
    args: [votingAccount, 0n],
  })
  const callData = encodeFunctionData({
    abi: accountAbi,
    functionName: 'execute',
    args: [
      ExecutionMode.BatchDefault,
      encodeBatchExecution(
        delegations.map((delegation) => ({
          target: FRAMEWORK.delegationManager,
          value: 0n,
          callData: disableCalldata(delegation),
        })),
      ),
    ],
  })
  return {
    sender: votingAccount,
    nonce,
    callData,
    callGasLimit: CALL_GAS_BASE + CALL_GAS_PER_DISABLE * BigInt(delegations.length),
    verificationGasLimit: VERIFICATION_GAS,
    preVerificationGas: 0n,
    maxFeePerGas: 0n,
    maxPriorityFeePerGas: 0n,
    signature: '0x',
  }
}

/**
 * The wallet signs its voting account's user operation: the HybridDeleGator
 * checks its EOA owner's signature over the EIP-712 `PackedUserOperation`
 * payload on the account's own domain (the SDK's `signUserOperation`).
 */
export async function signRevocationUserOp(
  wallet: WalletClient<Transport, Chain | undefined, Account>,
  { chainId, userOperation }: { chainId: number; userOperation: UserOperation<'0.7'> },
): Promise<UserOperation<'0.7'>> {
  const { signature: _unsigned, ...unsigned } = userOperation
  const signature = await signUserOperation(wallet, {
    account: wallet.account,
    userOperation: unsigned,
    entryPoint: { address: FRAMEWORK.entryPoint },
    chainId,
    address: userOperation.sender,
    name: 'HybridDeleGator',
  })
  return { ...userOperation, signature }
}

/**
 * The wallet's own `handleOps` transaction for a signed revocation, the
 * wallet as beneficiary. Its gas is given: an estimate cannot see that the
 * EntryPoint must forward the operation's full limits.
 */
export function buildHandleOpsCall({
  userOperation,
  beneficiary,
}: {
  userOperation: UserOperation<'0.7'>
  beneficiary: Address
}): WalletCall & { data: Hex; gas: bigint } {
  if (userOperation.signature === '0x') throw new Error('The user operation is not signed')
  return {
    to: FRAMEWORK.entryPoint,
    data: encodeFunctionData({
      abi: entryPoint07Abi,
      functionName: 'handleOps',
      args: [[toPackedUserOperation(userOperation)], beneficiary],
    }),
    value: 0n,
    gas: userOperation.verificationGasLimit + userOperation.callGasLimit + HANDLE_OPS_OVERHEAD,
  }
}

/**
 * Simulates each `disableDelegation` from the delegator (the wallet for a
 * relay, the voting account for a voice) before anything is signed: a
 * delegation already disabled or not the delegator's comes back with its
 * reason. The user operation's own signature is checked on chain only.
 */
export async function preflightRevocation(
  client: Pick<PublicClient, 'call'>,
  { delegator, delegations }: { delegator: Address; delegations: Delegation[] },
): Promise<Preflight> {
  for (const delegation of delegations) {
    const result = await preflightCall(client, delegator, {
      to: FRAMEWORK.delegationManager,
      data: disableCalldata(delegation),
      value: 0n,
    })
    if (!result.ok) return result
  }
  return { ok: true }
}

/** The operation's hash as EntryPoint v0.7 computes it: the key of its receipt events. */
export function revocationUserOpHash(chainId: number, userOperation: UserOperation<'0.7'>): Hex {
  return getUserOperationHash({
    chainId,
    entryPointAddress: FRAMEWORK.entryPoint,
    entryPointVersion: '0.7',
    userOperation,
  })
}

const failure = (reason: string): Preflight => ({ ok: false, reason, message: reason })

/**
 * Whether the revocation landed, from the `handleOps` receipt. The outer
 * transaction succeeds even when the account's call reverts: the EntryPoint
 * reports it in `UserOperationEvent.success` and `UserOperationRevertReason`.
 */
export function revocationOutcome(logs: readonly Log[], userOpHash: Hex): Preflight {
  let success: boolean | null = null
  let revert: Hex | null = null
  for (const log of logs) {
    if (!isAddressEqual(log.address, FRAMEWORK.entryPoint)) continue
    let event
    try {
      event = decodeEventLog({ abi: entryPoint07Abi, data: log.data, topics: log.topics })
    } catch {
      continue // another EntryPoint event (Deposited, BeforeExecution): not an outcome
    }
    if (event.eventName === 'UserOperationEvent' && event.args.userOpHash === userOpHash) success = event.args.success
    if (event.eventName === 'UserOperationRevertReason' && event.args.userOpHash === userOpHash) {
      revert = event.args.revertReason
    }
  }
  if (success === null) return failure('No UserOperationEvent for this revocation')
  if (success) return { ok: true }
  return revert ? refusal(revert) : failure('The voting account’s call reverted')
}
