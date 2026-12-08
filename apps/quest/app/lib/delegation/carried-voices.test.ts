import { getAddress, parseEther, type Hex } from 'viem'
import { beforeEach, describe, expect, it } from 'vitest'

import { INTUITION } from '@lib/intuition/network'

import {
  CHAIN,
  DELEGATE,
  fakeClient,
  fakeGql,
  net,
  OTHER,
  OWNER,
  PREDICATE,
  publishDelegation,
  publishRelay,
  resetNet,
} from '../../../tests/delegation-harness'
import { liveRelaysOf, readCarriedVoices } from './carried-voices'
import { managerOf } from './delegation-manager'
import { loadQuestVoteEnforcer } from './deployments'
import { listPublishedBy, type PublishedContext } from './published-delegations'
import { deriveVotingAccount } from './voting-account'

const deployment = loadQuestVoteEnforcer(CHAIN, INTUITION.multivault)
if (deployment.kind !== 'deployed') throw new Error('the testnet manifest ships with the app')
const config = deployment.config
const ctx: PublishedContext = { gql: fakeGql, client: fakeClient, config, predicateId: PREDICATE }
const QUEST: Hex = `0x${'0a'.repeat(32)}`
const NOW = 1_800_000_000n

beforeEach(() => resetNet(DELEGATE.address))

describe('readCarriedVoices: the voices a wallet carries (spec/plan/profile.md "Decided" 6, ADR 0017)', () => {
  it('gives each voice its owner, domain, cap, budget, the carried delegation and every wallet of its chain', async () => {
    const aToB = await publishDelegation(config, OWNER, DELEGATE.address, { cap: parseEther('2'), domainId: QUEST })
    net.balances[(await deriveVotingAccount(CHAIN, OWNER.address)).address] = parseEther('7')
    const [voice] = await readCarriedVoices(ctx, fakeClient, DELEGATE.address, NOW)
    expect(voice).toMatchObject({
      hash: aToB.hash,
      owner: OWNER.address,
      relay: false,
      domainId: QUEST,
      cap: parseEther('2'),
      budget: parseEther('7'),
      chain: [OWNER.address, DELEGATE.address],
    })
    expect(voice.leaf.hash).toBe(aToB.hash)
  })

  it('names the carrier of a relayed voice in its chain', async () => {
    const aToB = await publishDelegation(config, OWNER, OTHER.address)
    await publishRelay(config, OTHER, aToB, DELEGATE.address, { cap: parseEther('0.5') })
    const [voice] = await readCarriedVoices(ctx, fakeClient, DELEGATE.address, NOW)
    expect(voice).toMatchObject({ relay: true, from: OTHER.address, cap: parseEther('0.5') })
    expect(voice.chain).toEqual([OWNER.address, OTHER.address, DELEGATE.address])
  })

  it('leaves out a revoked or an expired voice', async () => {
    const revoked = await publishDelegation(config, OWNER, DELEGATE.address)
    net.disabled.add(revoked.hash.toLowerCase())
    await publishDelegation(config, OTHER, DELEGATE.address, { expiresAt: 1n })
    expect(await readCarriedVoices(ctx, fakeClient, DELEGATE.address, NOW)).toEqual([])
  })
})

describe('liveRelaysOf: the relays a wallet signed, live (ADR 0017)', () => {
  it('lists each relay with its parent, delegate, domain and cap; not the wallet’s own delegations', async () => {
    const aToB = await publishDelegation(config, OWNER, DELEGATE.address, { cap: parseEther('4') })
    const relay = await publishRelay(config, DELEGATE, aToB, OTHER.address, { cap: parseEther('1'), domainId: QUEST })
    await publishDelegation(config, DELEGATE, OTHER.address)
    const relays = liveRelaysOf(await listPublishedBy(ctx, DELEGATE.address), await managerOf(CHAIN, DELEGATE.address), config)
    expect(relays).toEqual([
      { hash: relay.hash, parent: aToB.hash, delegate: getAddress(OTHER.address), domainId: QUEST, cap: parseEther('1'), relay: expect.objectContaining({ hash: relay.hash }), tripleId: expect.any(String) },
    ])
  })

  it('leaves out a relay whose parent was revoked', async () => {
    const aToB = await publishDelegation(config, OWNER, DELEGATE.address)
    await publishRelay(config, DELEGATE, aToB, OTHER.address)
    net.disabled.add(aToB.hash.toLowerCase())
    expect(liveRelaysOf(await listPublishedBy(ctx, DELEGATE.address), await managerOf(CHAIN, DELEGATE.address), config)).toEqual([])
  })
})
