import { ExecutionMode, ROOT_AUTHORITY, type Delegation } from '@metamask/smart-accounts-kit'
import { encodeBatchExecution, getDelegationHashOffchain, toDelegationStruct } from '@metamask/smart-accounts-kit/utils'
import { encodeFunctionData, isAddressEqual, parseAbi, type Address, type Hex, type PublicClient } from 'viem'
import type { UserOperation } from 'viem/account-abstraction'

import { accountAbi, buildAccountUserOp } from './account-operation'
import { FRAMEWORK, votingEnvironment } from './framework'
import { preflightCall, type Preflight } from './vote'
import type { WalletCall } from './voting-account'

/**
 * Revocation is native: the delegator calls `DelegationManager.disableDelegation`
 * and every chain holding that delegation is refused from then on
 * (spec/plan/quest-delegation.md "Delegations", ADRs 0004, 0012).
 *
 * - A relay's delegator is the carrier's wallet: one plain transaction.
 * - A delegation's delegator is the owner's voting account, which moves
 *   only through the EntryPoint: the wallet signs the account's user
 *   operation and sends `handleOps` itself (`account-operation.ts`).
 */

const managerAbi = parseAbi([
  'struct Caveat { address enforcer; bytes terms; bytes args; }',
  'struct Delegation { address delegate; address delegator; bytes32 authority; Caveat[] caveats; uint256 salt; bytes signature; }',
  'function disableDelegation(Delegation delegation)',
])
const CALL_GAS_BASE = 50_000n
const CALL_GAS_PER_DISABLE = 100_000n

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
  const callGasLimit = CALL_GAS_BASE + CALL_GAS_PER_DISABLE * BigInt(delegations.length)
  return buildAccountUserOp(client, { chainId, votingAccount, callData, callGasLimit })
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
