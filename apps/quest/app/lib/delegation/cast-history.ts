import { getAddress, parseAbiItem, type Address, type PublicClient } from 'viem'

import { FRAMEWORK } from './framework'

/**
 * "Cast by <delegate>" in a wallet's history (spec/plan/profile.md "Decided"
 * 7, ADR 0015): a delegated deposit lands on the wallet like its own vote;
 * what tells them apart is the DelegationManager's `RedeemedDelegation`
 * event, whose root delegator is the wallet's voting account and whose
 * redeemer is the delegate who cast it.
 */

const REDEEMED = parseAbiItem([
  'struct Caveat { address enforcer; bytes terms; bytes args; }',
  'struct Delegation { address delegate; address delegator; bytes32 authority; Caveat[] caveats; uint256 salt; bytes signature; }',
  'event RedeemedDelegation(address indexed rootDelegator, address indexed redeemer, Delegation delegation)',
])

/**
 * Transaction hash (lowercase) → the delegate who cast it, for every
 * redemption rooted at `votingAccount`, scanned from `fromBlock`: the
 * enforcer's deployment block, since no redemption of ours predates it.
 */
export async function readCastBy(
  client: Pick<PublicClient, 'getLogs'>,
  { votingAccount, fromBlock }: { votingAccount: Address; fromBlock: bigint },
): Promise<Record<string, Address>> {
  const logs = await client.getLogs({
    address: FRAMEWORK.delegationManager,
    event: REDEEMED,
    args: { rootDelegator: votingAccount },
    fromBlock,
    toBlock: 'latest',
  })
  const castBy: Record<string, Address> = {}
  for (const log of logs) {
    const redeemer = log.args.redeemer
    if (!log.transactionHash || !redeemer) continue
    castBy[log.transactionHash.toLowerCase()] = getAddress(redeemer)
  }
  return castBy
}
