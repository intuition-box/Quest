import { ROOT_AUTHORITY } from '@metamask/smart-accounts-kit'
import { act, renderHook, waitFor } from '@testing-library/react'
import { encodeAbiParameters, encodeEventTopics, getAddress, parseEther, zeroAddress, type Log } from 'viem'
import { entryPoint07Abi } from 'viem/account-abstraction'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { accountUserOpHash } from '@lib/delegation/account-operation'
import { managerOf } from '@lib/delegation/delegation-manager'
import { delegationTerms } from '@lib/delegation/delegations'
import { loadQuestVoteEnforcer } from '@lib/delegation/deployments'
import { FRAMEWORK } from '@lib/delegation/framework'
import { decodePublication } from '@lib/delegation/publication'
import type { QuestVoteEnforcerConfig } from '@lib/delegation/quest-vote-enforcer'
import { buildRevocationUserOp } from '@lib/delegation/revocation'
import type { SignedDelegation } from '@lib/delegation/signing'
import { deriveVotingAccount } from '@lib/delegation/voting-account'
import { INTUITION } from '@lib/intuition/network'

import {
  CHAIN,
  DELEGATE,
  fakeClient,
  net,
  OTHER,
  OWNER,
  publishDelegation,
  publishManagerLink,
  publishRelay,
  resetNet,
  wrapper,
} from '../../../tests/delegation-harness'
import { useMyDelegations } from './useMyDelegations'

vi.mock('wagmi', async () => (await import('../../../tests/delegation-harness')).wagmiMock)
vi.mock('@lib/delegation/rpc-client', async () => (await import('../../../tests/delegation-harness')).rpcClientMock)
vi.mock('wagmi/actions', async () => (await import('../../../tests/delegation-harness')).wagmiActionsMock)
vi.mock('@lib/intuition/multivault', async () => (await import('../../../tests/delegation-harness')).multivaultMock)
vi.mock('@lib/intuition/graphql', async () => (await import('../../../tests/delegation-harness')).graphqlMock)
vi.mock('@lib/intuition/indexer', async () => (await import('../../../tests/delegation-harness')).indexerMock)
vi.mock('@lib/utils/ipfs-utils', async () => (await import('../../../tests/delegation-harness')).ipfsMock)

const deployment = loadQuestVoteEnforcer(CHAIN, INTUITION.multivault)
if (deployment.kind !== 'deployed') throw new Error('the testnet manifest ships with the app')
const config: QuestVoteEnforcerConfig = deployment.config
const QUEST = `0x${'0a'.repeat(32)}` as const

let va: `0x${string}`
/** OWNER's delegation manager, and the managers of the two delegates. */
let mgr: `0x${string}`
let delegateMgr: `0x${string}`
beforeEach(async () => {
  resetNet(OWNER.address)
  va = (await deriveVotingAccount(CHAIN, OWNER.address)).address
  mgr = await managerOf(CHAIN, OWNER.address)
  delegateMgr = await managerOf(CHAIN, DELEGATE.address)
})

/** OWNER's delegation manager created and linked to its voting account. */
const managed = () => publishManagerLink(config, OWNER)

/** The voting account set up and funded: approved for deposits, holding a budget. */
const funded = () => {
  net.owners[va] = OWNER.address
  net.approvalLogs = [{ blockNumber: 1n, logIndex: 0, args: { approvalType: 1 } }]
  net.balances[va] = parseEther('5')
}

/** The receipt of each of the manager's revocation operations: one per list of delegations. */
const opSucceeded = async (...operations: SignedDelegation[][]) => {
  net.receiptLogs = await Promise.all(
    operations.map(async (delegations) => {
      const op = await buildRevocationUserOp(fakeClient, { chainId: CHAIN, votingAccount: mgr, delegations })
      const userOpHash = accountUserOpHash(CHAIN, op)
      // a receipt log: only address, topics and data are read
      return {
        address: FRAMEWORK.entryPoint,
        topics: encodeEventTopics({ abi: entryPoint07Abi, eventName: 'UserOperationEvent', args: { userOpHash, sender: mgr, paymaster: zeroAddress } }),
        data: encodeAbiParameters([{ type: 'uint256' }, { type: 'bool' }, { type: 'uint256' }, { type: 'uint256' }], [0n, true, 0n, 0n]),
      } as unknown as Log
    }),
  )
}

const loaded = async () => {
  const hook = renderHook(() => useMyDelegations(), { wrapper: wrapper() })
  await waitFor(() => expect(hook.result.current.error ?? hook.result.current.data).toBeDefined())
  if (hook.result.current.error) throw hook.result.current.error
  return hook
}

describe('useMyDelegations: the delegations a wallet gives (spec/plan/profile.md)', () => {
  it('lists the live ones with domain and cap, their sum as the total per quest, and the relays under each', async () => {
    const toDelegate = await publishDelegation(config, OWNER, DELEGATE.address, { cap: parseEther('6') })
    await publishDelegation(config, OWNER, OTHER.address, { cap: parseEther('4'), domainId: QUEST })
    const revoked = await publishDelegation(config, OWNER, OTHER.address, { cap: parseEther('9') })
    net.disabled.add(revoked.hash.toLowerCase())
    // DELEGATE relays OWNER's voice to OTHER, narrowed to one quest with a lower cap
    await publishRelay(config, DELEGATE, toDelegate, OTHER.address, { domainId: QUEST, cap: parseEther('2') })

    const { result } = await loaded()
    const data = result.current.data
    if (data?.kind !== 'found') throw new Error('not found')
    expect(data.totalPerQuest).toBe(parseEther('10'))
    expect(data.delegations.map((d) => [d.delegate, d.domainId, d.cap])).toEqual([
      [OTHER.address, QUEST, parseEther('4')],
      [DELEGATE.address, config.collectionId, parseEther('6')],
    ])
    expect(data.delegations[1].relays).toEqual([
      { carrier: DELEGATE.address, delegate: OTHER.address, domainId: QUEST, cap: parseEther('2') },
    ])
    expect(result.current.collectionId).toBe(config.collectionId)
  })

  it('reports a missing “delegates to” predicate rather than inventing one (ADR 0014)', async () => {
    net.predicateExists = false
    const { result } = await loaded()
    expect(result.current.data).toEqual({ kind: 'predicate-missing', label: 'delegates to' })
  })

  it('refuses to sign before the voting account is funded', async () => {
    const { result } = await loaded()
    await expect(
      result.current.save({ total: parseEther('1'), rows: [{ delegate: DELEGATE.address, percent: 100, domainId: config.collectionId }] }),
    ).rejects.toThrow('Set up and fund your voting account before you sign a delegation.')
    expect(net.sent).toEqual([])
  })

  it('refuses shares that do not add up to 100 %', async () => {
    funded()
    const { result } = await loaded()
    await expect(
      result.current.save({ total: parseEther('1'), rows: [{ delegate: DELEGATE.address, percent: 60, domainId: config.collectionId }] }),
    ).rejects.toThrow('The shares add up to 60 %')
  })

  it('refuses to sign before the delegation manager is set up', async () => {
    funded()
    const { result } = await loaded()
    await expect(
      result.current.save({ total: parseEther('1'), rows: [{ delegate: DELEGATE.address, percent: 100, domainId: config.collectionId }] }),
    ).rejects.toThrow('Create your delegation manager and link your voting account to it before you sign a delegation.')
    expect(net.sent).toEqual([])
  })

  it('signs a new delegation from the delegation manager to the delegate’s and publishes it: pin, atoms, then the triple', async () => {
    funded()
    const link = await managed()
    net.reads.isTermCreated = () => false
    const { result } = await loaded()
    await act(() =>
      result.current.save({ total: parseEther('2'), rows: [{ delegate: DELEGATE.address, percent: 100, domainId: config.collectionId }] }),
    )
    expect(net.pinned).toHaveLength(1)
    const pinned = net.pinned[0] as { description: string } // the pin mock records the Thing the hook pinned
    const payload = JSON.parse(pinned.description) as { delegation: Record<string, string>; wallets: Record<string, string> } // encodePublication's JSON
    expect(payload.delegation).toMatchObject({ delegator: mgr, delegate: delegateMgr, authority: link.hash })
    expect(payload.wallets).toEqual({ delegator: OWNER.address, delegate: DELEGATE.address })
    expect(net.sent.map((s) => s.to)).toEqual([INTUITION.multivault, INTUITION.multivault])
  })

  it('edits a cap by revoking the old delegation in one user operation, then signing a new one', async () => {
    funded()
    const old = await publishDelegation(config, OWNER, DELEGATE.address, { cap: parseEther('1') })
    await opSucceeded([old])
    const { result } = await loaded()
    await act(() =>
      result.current.save({
        total: parseEther('3'),
        rows: [{ delegate: DELEGATE.address, percent: 100, domainId: config.collectionId, current: old.hash }],
      }),
    )
    expect(net.sent[0].to).toBe(FRAMEWORK.entryPoint)
    expect(net.pinned).toHaveLength(1)
  })

  it('refuses a delegation that would close a loop', async () => {
    funded()
    await publishDelegation(config, OTHER, OWNER.address)
    const { result } = await loaded()
    await expect(
      result.current.save({ total: parseEther('1'), rows: [{ delegate: OTHER.address, percent: 100, domainId: config.collectionId }] }),
    ).rejects.toThrow(`This delegation would close a loop: ${OWNER.address} → ${OTHER.address} → ${OWNER.address}.`)
  })

  it('revokes one delegation by the account’s user operation', async () => {
    funded()
    const given = await publishDelegation(config, OWNER, DELEGATE.address)
    await opSucceeded([given])
    const { result } = await loaded()
    const data = result.current.data
    if (data?.kind !== 'found') throw new Error('not found')
    await act(() => result.current.revoke(data.delegations[0]))
    expect(net.sent.map((s) => s.to)).toEqual([FRAMEWORK.entryPoint])
  })
})

/** The relays the hook pinned, decoded from each pinned Thing's description. */
const pinnedRelays = () =>
  net.pinned.flatMap((thing) => {
    const publication = decodePublication((thing as { description: string }).description) // the pin mock records the Thing pinned
    if (!publication) return []
    const { delegation, delegatorWallet, delegateWallet } = publication
    // a delegation stands on the wallet's own manager link; a relay on a voice it carries
    const own = [ROOT_AUTHORITY, net.links[OWNER.address]?.hash].some((h) => h?.toLowerCase() === delegation.authority.toLowerCase())
    // named by wallets: the accounts are each wallet's delegation manager
    return own ? [] : [{ ...delegation, delegator: delegatorWallet, delegate: delegateWallet }]
  })

describe('useMyDelegations: passing on the voices the wallet carries (ADR 0017)', () => {
  it('reads the live relays the wallet signed and the voices it carries', async () => {
    const carried = await publishDelegation(config, OTHER, OWNER.address, { cap: parseEther('4') })
    const relay = await publishRelay(config, OWNER, carried, DELEGATE.address, { cap: parseEther('1') })
    const { result } = await loaded()
    const data = result.current.data
    if (data?.kind !== 'found') throw new Error('not found')
    expect(data.relays.map((r) => [r.hash, r.parent, r.delegate, r.cap])).toEqual([[relay.hash, carried.hash, DELEGATE.address, parseEther('1')]])
    expect(data.voices.map((v) => [v.hash, v.owner])).toEqual([[carried.hash, OTHER.address]])
  })

  it('saving signs one relay per delegate and carried voice, from the manager, at carried cap × share, each published', async () => {
    funded()
    await managed()
    const carried = await publishDelegation(config, OTHER, OWNER.address, { cap: parseEther('10'), domainId: QUEST })
    const THIRD = getAddress('0x3333333333333333333333333333333333333333')
    const { result } = await loaded()
    await act(() =>
      result.current.save({
        total: parseEther('2'),
        rows: [
          { delegate: DELEGATE.address, percent: 70, domainId: config.collectionId },
          { delegate: THIRD, percent: 30, domainId: config.collectionId },
        ],
      }),
    )
    expect(net.pinned).toHaveLength(4)
    expect(pinnedRelays().map((r) => [r.delegator, r.delegate, r.authority, delegationTerms(r, config)?.domainId, delegationTerms(r, config)?.capPerQuest])).toEqual([
      [OWNER.address, DELEGATE.address, carried.hash, QUEST, parseEther('7')],
      [OWNER.address, THIRD, carried.hash, QUEST, parseEther('3')],
    ])
  })

  it('a changed split revokes the changed relay from the manager, then signs the new one', async () => {
    funded()
    const carried = await publishDelegation(config, OTHER, OWNER.address, { cap: parseEther('10') })
    const given = await publishDelegation(config, OWNER, DELEGATE.address, { cap: parseEther('1') })
    const old = await publishRelay(config, OWNER, carried, DELEGATE.address, { cap: parseEther('10') })
    const THIRD = getAddress('0x3333333333333333333333333333333333333333')
    await opSucceeded([given], [old])
    const { result } = await loaded()
    await act(() =>
      result.current.save({
        total: parseEther('1'),
        rows: [
          { delegate: DELEGATE.address, percent: 50, domainId: config.collectionId, current: given.hash },
          { delegate: THIRD, percent: 50, domainId: config.collectionId },
        ],
      }),
    )
    // two operations of the manager (handleOps): the delegation's revocation, then the relay's
    expect(net.sent.slice(0, 2).map((s) => s.to)).toEqual([FRAMEWORK.entryPoint, FRAMEWORK.entryPoint])
    expect(pinnedRelays().map((r) => [r.delegate, delegationTerms(r, config)?.capPerQuest])).toEqual([
      [DELEGATE.address, parseEther('5')],
      [THIRD, parseEther('5')],
    ])
  })

  it('skips a voice whose chain holds a delegate and saves the rest (ADR 0018)', async () => {
    funded()
    const given = await publishDelegation(config, OWNER, DELEGATE.address, { cap: parseEther('1') })
    const carried = await publishDelegation(config, OTHER, DELEGATE.address)
    const relayed = await publishRelay(config, DELEGATE, carried, OWNER.address)
    const { result } = await loaded()
    expect(result.current.passOnPlan(relayed.hash)).toMatchObject({
      kind: 'ok',
      sign: [],
      skipped: [{ hash: relayed.hash, reason: 'loop', delegate: DELEGATE.address }],
    })
    await expect(result.current.passOn(relayed.hash)).rejects.toThrow('Not passed on: it would loop back to')
  })

  it('a carried voice whose cap rounds to zero at the shares is skipped, and the save goes through (ADR 0018)', async () => {
    funded()
    const given = await publishDelegation(config, OWNER, DELEGATE.address, { cap: parseEther('1') })
    const THIRD = getAddress('0x3333333333333333333333333333333333333333')
    const trap = await publishDelegation(config, OTHER, OWNER.address, { cap: 1n })
    const { result } = await loaded()
    await act(() =>
      result.current.save({
        total: parseEther('2'),
        rows: [
          { delegate: DELEGATE.address, percent: 50, domainId: config.collectionId, current: given.hash },
          { delegate: THIRD, percent: 50, domainId: config.collectionId },
        ],
      }),
    )
    expect(net.pinned).toHaveLength(1) // THIRD's delegation only; the trap voice got no relay
    expect(pinnedRelays().filter((r) => r.authority === trap.hash)).toEqual([])
  })

  it('a voice received later is passed on at the current shares, one signature per delegate', async () => {
    funded()
    await publishDelegation(config, OWNER, DELEGATE.address, { cap: parseEther('3') })
    const carried = await publishDelegation(config, OTHER, OWNER.address, { cap: parseEther('2') })
    const { result } = await loaded()
    const plan = result.current.passOnPlan(carried.hash)
    expect(plan).toMatchObject({ kind: 'ok', revoke: [], sign: [{ delegate: DELEGATE.address, cap: parseEther('2') }] })
    await act(() => result.current.passOn(carried.hash))
    expect(pinnedRelays().map((r) => [r.delegate, r.authority])).toEqual([[DELEGATE.address, carried.hash]])
  })

  it('has nothing to pass on without a delegate, or once every delegate has its relay', async () => {
    const carried = await publishDelegation(config, OTHER, OWNER.address, { cap: parseEther('2') })
    const first = await loaded()
    expect(first.result.current.passOnPlan(carried.hash)).toBeNull()
    first.unmount()

    await publishDelegation(config, OWNER, DELEGATE.address, { cap: parseEther('3') })
    await publishRelay(config, OWNER, carried, DELEGATE.address)
    const { result } = await loaded()
    expect(result.current.passOnPlan(carried.hash)).toEqual({ kind: 'ok', revoke: [], sign: [], skipped: [] })
  })
})

