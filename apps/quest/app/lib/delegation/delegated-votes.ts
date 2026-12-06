import { getAddress, type Address, type Hex, type PublicClient } from 'viem'

/**
 * Who a delegated vote belongs to and who cast it (ADR 0020). For a
 * delegated deposit the indexer's `signals.account_id` and `deposit.sender_id`
 * are the owner's voting account, `deposit.receiver_id` is the owner's wallet,
 * and the transaction's sender is the delegate who redeemed the delegation.
 */

type Account = { id: string; label: string; image: string | null }

/** The part of an indexer `signals` row this module reads. */
export type DelegatedSignal = {
  transaction_hash: string
  account: Account | null
  deposit: { sender_id: string; receiver_id: string; receiver: Account | null } | null
}

/** A deposit paid by someone other than its receiver: a voting account's, redeemed by a delegate. */
export function isDelegated(signal: Pick<DelegatedSignal, 'deposit'>): boolean {
  const deposit = signal.deposit
  return !!deposit && deposit.sender_id.toLowerCase() !== deposit.receiver_id.toLowerCase()
}

/** The account a signal reads as: the receiver wallet for a delegated deposit, else the signal's own account. */
export function signalAccount(signal: DelegatedSignal): Account | null {
  if (!isDelegated(signal) || !signal.deposit) return signal.account
  return signal.deposit.receiver ?? { id: signal.deposit.receiver_id, label: '', image: null }
}

/** Each delegated event's transaction once, lowercase: the hashes whose sender is read. */
export function delegatedTxHashes(events: readonly { delegated: boolean; txHash: string }[]): Hex[] {
  const hashes = new Set<Hex>()
  for (const e of events) if (e.delegated) hashes.add(e.txHash.toLowerCase() as Hex) // the indexer's hash is 0x-hex
  return [...hashes]
}

/**
 * Transaction hash → the delegate who sent it. One `getTransaction` per hash,
 * folded into one JSON-RPC batch by the delegation client; a failed read
 * leaves its hash out, so its cast block reads "A delegate" (ADR 0025).
 */
export async function readRedeemers(
  client: Pick<PublicClient, 'getTransaction'>,
  hashes: readonly Hex[],
): Promise<Record<string, Address>> {
  const settled = await Promise.allSettled(hashes.map((hash) => client.getTransaction({ hash })))
  const redeemers: Record<string, Address> = {}
  settled.forEach((result, i) => {
    if (result.status === 'fulfilled') redeemers[hashes[i]] = getAddress(result.value.from)
  })
  return redeemers
}

