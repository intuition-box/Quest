import { parseAbiItem, type Address, type Hex, type PublicClient } from "viem";

import { FRAMEWORK } from "./framework";

/**
 * The votes a delegate cast for others, for its History (ADR 0023). The
 * indexer files a delegated deposit under the owner's voting account and
 * wallet (ADR 0020) and keeps no transaction sender, so the delegate's own
 * redemptions come from the chain: the DelegationManager's
 * `RedeemedDelegation`, whose `redeemer` topic is indexed. The redeemer is
 * one of the delegate's DMs, never its wallet nor the browser key that sends
 * the transaction (spec/plan/delegation-manager.md, "Reading and attribution").
 */

/** Framework v1.3.0 `IDelegationManager.RedeemedDelegation`, written out: the Smart Accounts Kit exports no ABI item for it. */
export const REDEEMED_DELEGATION = parseAbiItem([
  "struct Caveat { address enforcer; bytes terms; bytes args; }",
  "struct Delegation { address delegate; address delegator; bytes32 authority; Caveat[] caveats; uint256 salt; bytes signature; }",
  "event RedeemedDelegation(address indexed rootDelegator, address indexed redeemer, Delegation delegation)",
]);

/**
 * Each transaction in which `redeemer` redeemed a delegation, once and
 * lowercase as the indexer stores hashes. `redeemer` is one address or
 * several, matched as any of them: a wallet's DMs v1..`MANAGER_VERSIONS`
 * (`deriveManagers`). One `eth_getLogs` from `fromBlock`, the enforcer's
 * deployment: no redemption of ours predates it (ADR 0019).
 */
export async function readRedeemedTxHashes(
  client: Pick<PublicClient, "getLogs">,
  {
    redeemer,
    fromBlock,
  }: { redeemer: Address | readonly Address[]; fromBlock: bigint },
): Promise<Hex[]> {
  const logs = await client.getLogs({
    address: FRAMEWORK.delegationManager,
    event: REDEEMED_DELEGATION,
    // viem's topic filter takes a mutable array: copy the caller's
    args: { redeemer: typeof redeemer === "string" ? redeemer : [...redeemer] },
    fromBlock,
    toBlock: "latest",
  });
  const hashes = new Set<Hex>();
  for (const log of logs)
    if (log.transactionHash)
      hashes.add(log.transactionHash.toLowerCase() as Hex); // lowercasing keeps it hex
  return [...hashes];
}

/**
 * The indexer filter of a wallet's History signals: its own, the deposits
 * a delegate cast for it (ADR 0020), and the deposits of the transactions it
 * redeemed for others (ADR 0023). One `_or`, so a signal two branches match
 * comes back once.
 */
export function historySignalFilter(
  wallet: Address,
  redeemedTxs: readonly Hex[],
): { _or: Array<Record<string, unknown>> } {
  return {
    _or: [
      { account_id: { _eq: wallet } },
      { deposit: { receiver_id: { _eq: wallet } } },
      ...(redeemedTxs.length > 0
        ? [{ deposit: { transaction_hash: { _in: [...redeemedTxs] } } }]
        : []),
    ],
  };
}
