import type { LocalAccount, PublicClient } from 'viem'

import { buildUserOp, runUserOp, signUserOpWithKey, type Submitter, type UserOpResult } from './user-operation'
import { preflightCall, type Preflight, type RedeemCall } from './vote'

/**
 * A DM's redemption, from simulation to receipt (spec/plan/delegation-manager.md,
 * "Chains": the leaf DM calls `redeemDelegations` through a user operation its
 * browser key signs and submits).
 *
 * The simulation is an `eth_call` of `DelegationManager.redeemDelegations`
 * with the DM as caller, as the step 4 stress test on 13579 ran it
 * (`simulateRedeem`, 2026-12-08): every signature and enforcer runs and a
 * revert comes back with its own reason (`DelegateLinkDisabled`,
 * `CannotUseADisabledDelegation`, …). A dry run of `handleOps` would not
 * surface it: the EntryPoint catches the account's revert and only logs it.
 */

/** Simulates the redemption as the DM makes it: nothing is spent, a revert names its cause. */
export function simulateRedemption(client: Pick<PublicClient, 'call'>, call: RedeemCall): Promise<Preflight> {
  return preflightCall(client, call.redeemer, call)
}

/** A refusal before anything was sent: no transaction hash. */
export type RedemptionResult = UserOpResult | (Preflight & { ok: false; hash: null })

/**
 * Simulates the redemption, then has the DM run it: a user operation at the
 * DM's nonce, its callData the redemption itself (`RedeemCall`), signed by
 * `key` and sent by `submitter`. A failed simulation returns its reason and
 * sends nothing.
 */
export async function redeemThroughManager(
  client: Pick<PublicClient, 'call' | 'readContract'>,
  { chainId, call, key, submitter }: { chainId: number; call: RedeemCall; key: LocalAccount; submitter: Submitter },
): Promise<RedemptionResult> {
  const simulated = await simulateRedemption(client, call)
  if (!simulated.ok) return { ...simulated, hash: null }
  const op = await buildUserOp(client, { chainId, sender: call.redeemer, callData: call.data, callGasLimit: call.callGasLimit })
  return runUserOp({ chainId, op, sign: (unsigned) => signUserOpWithKey(client, key, unsigned), submitter })
}
