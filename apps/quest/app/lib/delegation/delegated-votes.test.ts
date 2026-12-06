// @vitest-environment node
import type { Hex, PublicClient } from 'viem'
import { describe, expect, it } from 'vitest'

import { delegatedTxHashes, isDelegated, readRedeemers, signalAccount, type DelegatedSignal } from './delegated-votes'

// the shape of the indexer rows of tx 0x0bc4…c5189 on 13579 (ADR 0020)
const VOTING_ACCOUNT = '0x2c2fD7d0292f0f51138621dF21C2B0ED02743197'
const OWNER = '0xCd62c554bdEF0501158Bd6513e0654cd3cc8ae88'
const DELEGATE = '0xE596096F4176b682E300d73963e7B04B383C1AA1'
const TX: Hex = '0x0bc44698cfc2a62f8192e70b2ead6960f86946e130daaa64f217d598c3de5189'
const TX2: Hex = `0x${'0A'.repeat(32)}`

const delegated: DelegatedSignal = {
  transaction_hash: TX,
  account: { id: VOTING_ACCOUNT, label: '0x2c2f...3197', image: null },
  deposit: { sender_id: VOTING_ACCOUNT, receiver_id: OWNER, receiver: { id: OWNER, label: 'alice', image: 'a.png' } },
}
const own: DelegatedSignal = {
  transaction_hash: TX2,
  account: { id: OWNER, label: 'alice', image: 'a.png' },
  deposit: { sender_id: OWNER, receiver_id: OWNER, receiver: { id: OWNER, label: 'alice', image: 'a.png' } },
}
const withdrawal: DelegatedSignal = { transaction_hash: TX2, account: { id: OWNER, label: 'alice', image: null }, deposit: null }

describe('delegated votes in the feed (ADR 0020)', () => {
  it('a deposit whose sender is not its receiver is delegated; an own deposit and a withdrawal are not', () => {
    expect(isDelegated(delegated)).toBe(true)
    expect(isDelegated({ ...delegated, deposit: { ...delegated.deposit!, sender_id: OWNER.toLowerCase() } })).toBe(false)
    expect(isDelegated(own)).toBe(false)
    expect(isDelegated(withdrawal)).toBe(false)
  })

  it('attributes a delegated signal to the owner wallet, any other to its own account', () => {
    expect(signalAccount(delegated)).toEqual({ id: OWNER, label: 'alice', image: 'a.png' })
    expect(signalAccount(own)).toEqual(own.account)
    expect(signalAccount(withdrawal)).toEqual(withdrawal.account)
    expect(signalAccount({ ...delegated, deposit: { ...delegated.deposit!, receiver: null } })).toEqual({ id: OWNER, label: '', image: null })
  })

  it('lists each delegated transaction once, lowercase', () => {
    const event = (txHash: string, delegated: boolean) => ({ txHash, delegated })
    expect(delegatedTxHashes([event(TX.toUpperCase().replace('0X', '0x'), true), event(TX, true), event(TX2, false)])).toEqual([TX])
  })

  it('reads the sender of each transaction in one pass, and leaves out one that fails', async () => {
    const asked: Hex[] = []
    const client = {
      getTransaction: async ({ hash }: { hash: Hex }) => {
        asked.push(hash)
        if (hash === TX2) throw new Error('boom')
        return { from: DELEGATE.toLowerCase() }
      },
    } as unknown as Pick<PublicClient, 'getTransaction'> // only getTransaction is reached
    expect(await readRedeemers(client, [TX, TX2])).toEqual({ [TX]: DELEGATE })
    expect(asked).toEqual([TX, TX2])
  })
})
