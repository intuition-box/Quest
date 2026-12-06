import { getAddress, isAddressEqual, type Address, type Hex } from 'viem'

import { capOf, planDelegateChanges, sharesOfCaps, type CurrentDelegation, type DelegateRow, type DelegateToSign } from './delegate-split'

/**
 * Passing on carried voices (ADR 0017, spec/plan/profile.md "Decided" 8): a
 * wallet that delegates hands on every voice it carries, one relay per
 * delegate, at the same split. A relay keeps the carried voice's domain, has
 * the carried delegation's hash as authority and a cap of carried cap × the
 * delegate's share. A changed split revokes the changed relays and signs new
 * ones, as `planDelegateChanges` does for the wallet's own delegations.
 */

/** Shares are percentages with two decimals: basis points underneath. */
const FULL = 10_000
const bps = (percent: number) => Math.round(percent * 100)

/** A voice the wallet carries, as relaying needs it. */
export type RelayableVoice = {
  /** The carried delegation's hash: the relay's authority. */
  hash: Hex
  owner: Address
  /** Every wallet of its chain, the owner and each link's delegate: none may receive it again. */
  chain: Address[]
  /** The carried delegation's domain, which the relay keeps. */
  domainId: Hex
  /** The cap per quest the wallet carries: the lowest of its chain. */
  cap: bigint
}

/** A relay the wallet signed, live on chain. */
export type LiveRelay = { hash: Hex; parent: Hex; delegate: Address; domainId: Hex; cap: bigint }

export type RelayToSign = { parent: Hex; delegate: Address; domainId: Hex; cap: bigint }

export type DelegateShare = { delegate: Address; percent: number }

export type RelayChanges<R extends LiveRelay = LiveRelay> =
  | { kind: 'ok'; revoke: R[]; sign: RelayToSign[] }
  | { kind: 'invalid'; reason: string }

/** One share per delegate: a delegate listed on two domains gets one relay at the sum of its rows. */
export function sharesByDelegate(rows: readonly DelegateShare[]): DelegateShare[] {
  const byDelegate = new Map<Address, number>()
  for (const { delegate, percent } of rows) {
    const key = getAddress(delegate)
    byDelegate.set(key, (byDelegate.get(key) ?? 0) + bps(percent))
  }
  return [...byDelegate].map(([delegate, points]) => ({ delegate, percent: points / 100 }))
}

/** The wallet's current shares, from its live delegations' caps (a voice passed on later, ADR 0017). */
export function currentShares(delegations: readonly { delegate: Address; cap: bigint }[]): DelegateShare[] {
  const shares = sharesOfCaps(delegations.map((d) => d.cap))
  return sharesByDelegate(delegations.map((d, i) => ({ delegate: d.delegate, percent: shares[i] })))
}

/** Why `delegate` may not receive `voice`, or null: never its owner nor anyone already in its chain (ADR 0017). */
function loopReason(voice: RelayableVoice, delegate: Address): string | null {
  if (isAddressEqual(voice.owner, delegate)) return `${getAddress(delegate)} owns a voice you carry: passing it back would close a loop.`
  if (voice.chain.some((w) => isAddressEqual(w, delegate))) {
    return `${getAddress(delegate)} already carries ${getAddress(voice.owner)}’s voice that you carry: passing it on would close a loop.`
  }
  return null
}

/**
 * The relays saving `shares` signs and revokes for `voices`: a live relay of
 * one of these voices is kept when its delegate is still a delegate, its
 * domain is the voice's and its share is within one basis point per delegate
 * of the new one; every other relay of these voices is revoked. Relays of
 * other voices are left alone. A relay to the owner or into the chain, or one
 * whose cap rounds to zero, refuses the whole plan.
 */
export function planRelayChanges<R extends LiveRelay>({
  voices,
  shares,
  live,
}: {
  voices: readonly RelayableVoice[]
  shares: readonly DelegateShare[]
  live: readonly R[]
}): RelayChanges<R> {
  const kept = new Set<string>()
  const sign: RelayToSign[] = []
  for (const voice of voices) {
    const parent = voice.hash.toLowerCase()
    for (const { delegate, percent } of shares) {
      const loop = loopReason(voice, delegate)
      if (loop) return { kind: 'invalid', reason: loop }
      // the shares shown were rounded to the basis point, the last one taking the rest
      const same = live.find(
        (r) =>
          !kept.has(r.hash.toLowerCase()) &&
          r.parent.toLowerCase() === parent &&
          isAddressEqual(r.delegate, delegate) &&
          r.domainId.toLowerCase() === voice.domainId.toLowerCase() &&
          Math.abs(Number((r.cap * BigInt(FULL) + voice.cap / 2n) / voice.cap) - bps(percent)) <= shares.length,
      )
      if (same) {
        kept.add(same.hash.toLowerCase())
        continue
      }
      const cap = capOf(voice.cap, percent)
      if (cap === 0n) {
        return {
          kind: 'invalid',
          reason: `${getAddress(voice.owner)}’s voice that you carry is too small to pass on ${getAddress(delegate)}’s share: raise that share.`,
        }
      }
      sign.push({ parent: voice.hash, delegate: getAddress(delegate), domainId: voice.domainId, cap })
    }
  }
  const planned = new Set(voices.map((v) => v.hash.toLowerCase()))
  const revoke = live.filter((r) => planned.has(r.parent.toLowerCase()) && !kept.has(r.hash.toLowerCase()))
  return { kind: 'ok', revoke, sign }
}

/** What passing a voice on asks for: one signature per relay; a transaction per revoked relay and up to two to publish each new one. */
export function relayCost(changes: { revoke: readonly unknown[]; sign: readonly unknown[] }): { signatures: number; transactions: number } {
  return { signatures: changes.sign.length, transactions: changes.revoke.length + 2 * changes.sign.length }
}

export type SavePlan<T extends CurrentDelegation = CurrentDelegation, R extends LiveRelay = LiveRelay> =
  | {
      kind: 'ok'
      revoke: T[]
      sign: DelegateToSign[]
      revokeRelays: R[]
      signRelays: RelayToSign[]
      /** Wallet popups that sign: one per delegation and relay, one for the revocation user operation. */
      signatures: number
      /** At most: the revocation's `handleOps`, one `disableDelegation` per relay, two to publish each new one. */
      transactions: number
    }
  | { kind: 'invalid'; reason: string }

/**
 * What saving "My delegates" does (ADRs 0016, 0017): the wallet's own
 * delegations as `planDelegateChanges` plans them, and every carried voice
 * passed on at the edited shares; with how many signatures and transactions
 * it asks for, stated before the first popup.
 */
export function planSave<T extends CurrentDelegation, R extends LiveRelay>({
  total,
  rows,
  current,
  voices,
  relays,
}: {
  total: bigint
  rows: readonly DelegateRow[]
  current: readonly T[]
  voices: readonly RelayableVoice[]
  relays: readonly R[]
}): SavePlan<T, R> {
  const own = planDelegateChanges({ total, rows, current })
  if (own.kind === 'invalid') return own
  const passed = planRelayChanges({ voices, shares: sharesByDelegate(rows), live: relays })
  if (passed.kind === 'invalid') return passed
  const revokeOp = own.revoke.length > 0 ? 1 : 0
  const signed = own.sign.length + passed.sign.length
  return {
    kind: 'ok',
    revoke: own.revoke,
    sign: own.sign,
    revokeRelays: passed.revoke,
    signRelays: passed.sign,
    signatures: signed + revokeOp,
    transactions: revokeOp + passed.revoke.length + 2 * signed,
  }
}
