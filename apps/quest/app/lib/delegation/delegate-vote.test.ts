// @vitest-environment node
import type { Delegation } from '@metamask/smart-accounts-kit'
import { decodePermissionContexts, getDelegationHashOffchain } from '@metamask/smart-accounts-kit/utils'
import {
  decodeAbiParameters,
  decodeFunctionData,
  getAddress,
  hexToBigInt,
  parseAbi,
  parseEther,
  sliceHex,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem'
import { describe, expect, it, vi } from 'vitest'

import { multivaultV2Abi } from '../intuition/abi'
import { planDelegateVote, scaleSplit, type CarriedChain, type DelegateVoteInput } from './delegate-vote'
import type { DelegationWindow } from './delegation-window'
import { buildDelegation, buildRelay } from './delegations'
import { FRAMEWORK } from './framework'
import { ARGS_ABI, type QuestVoteEnforcerConfig } from './quest-vote-enforcer'
import { buildQuestSelfDelegation } from './self-delegation'

// Placeholders: QuestVoteEnforcer is deployed nowhere yet; never real ids.
const MULTIVAULT: Address = '0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91'
const CONFIG: QuestVoteEnforcerConfig = {
  chainId: 13579,
  multivault: MULTIVAULT,
  enforcer: '0x5555555555555555555555555555555555555555',
  collectionId: `0x${'c0'.repeat(32)}`,
  bestOfId: `0x${'b0'.repeat(32)}`,
  startsOnId: `0x${'51'.repeat(32)}`,
  endsOnId: `0x${'e0'.repeat(32)}`,
}
const T1: Hex = `0x${'a1'.repeat(32)}`
const T2: Hex = `0x${'b2'.repeat(32)}`
const QUEST: Hex = `0x${'0a'.repeat(32)}`
const OTHER_QUEST: Hex = `0x${'0b'.repeat(32)}`
const TOPIC: Hex = `0x${'70'.repeat(32)}`
const ENTRY: Record<Hex, Hex> = { [T1]: `0x${'e1'.repeat(32)}`, [T2]: `0x${'e2'.repeat(32)}` }
/** The AGAINST side of each entry: the counter-triples of T1 and T2. */
const K1: Hex = `0x${'c1'.repeat(32)}`
const K2: Hex = `0x${'c2'.repeat(32)}`
const COUNTER: Record<Hex, Hex> = { [T1]: K1, [T2]: K2 }
/** ENTRY with the AGAINST side of entry 1 named too. */
const ENTRY_AND_K1: Record<Hex, Hex> = { ...ENTRY, [K1]: ENTRY[T1] }
/** The vault's default curve in these tests: not 1, so a hardcoded curve would show. */
const DEFAULT_CURVE = 7n
const DAY = 86_400n
const NOW = 1_800_000_000n
const ADMIN: Address = '0x9999999999999999999999999999999999999999'
const OPEN: DelegationWindow = {
  kind: 'scheduled',
  start: NOW - 3n * DAY,
  end: NOW + 2n * DAY,
  opensAt: NOW,
  closesAt: NOW + DAY,
  startsOn: { timestamp: String(NOW - 3n * DAY), admin: ADMIN },
  endsOn: { timestamp: String(NOW + 2n * DAY), admin: ADMIN },
}

const wallet = (n: string): Address => getAddress(`0x${n.repeat(20)}`)
const [A, B, C, D, E, F, G, H, I] = ['aa', 'bb', 'cc', 'dd', 'ee', 'ff', '11', '12', '13'].map(wallet)
const va = (w: Address): Address => getAddress(`0x${w.slice(4, 6).repeat(19)}01`)

const sign = (d: Delegation, n: string): Delegation => ({ ...d, signature: `0x${n.repeat(65)}` })
const delegate = (owner: Address, to: Address, n: string, over: Partial<Parameters<typeof buildDelegation>[0]> = {}) =>
  sign(
    buildDelegation({
      config: CONFIG,
      ownerVotingAccount: va(owner),
      ownerWallet: owner,
      delegateWallet: to,
      domainId: CONFIG.collectionId,
      capPerQuest: parseEther('1'),
      signedAt: NOW - DAY,
      questEnd: OPEN.kind === 'scheduled' ? OPEN.end : undefined,
      ...over,
    }),
    n,
  )

// C votes: its own voice; A's (collection, cap 1); D's relayed by B to C (quest domain, cap 0.5, balance 0.2)
const own = sign(buildQuestSelfDelegation({ config: CONFIG, votingAccount: va(C), wallet: C }), '01')
const aToC = delegate(A, C, '02')
const dToB = delegate(D, B, '03', { capPerQuest: parseEther('2') })
const bToC = sign(
  buildRelay({ config: CONFIG, parent: dToB, carrierWallet: B, nextWallet: C, domainId: QUEST, capPerQuest: parseEther('0.5'), signedAt: NOW - DAY, questEnd: NOW + 2n * DAY }),
  '04',
)
// voices C carries that cannot be used, each for one reason
const eUsed = delegate(E, C, '05')
const fRevoked = delegate(F, C, '06')
const gExpired = delegate(G, C, '07', { expiresAt: NOW })
const hOtherQuest = delegate(H, C, '08', { domainId: OTHER_QUEST })
const iEmpty = delegate(I, C, '09')

const usable: CarriedChain[] = [
  { chain: [aToC], owner: A },
  { chain: [bToC, dToB], owner: D },
]
const unusable: CarriedChain[] = [
  { chain: [eUsed], owner: E },
  { chain: [fRevoked], owner: F },
  { chain: [gExpired], owner: G },
  { chain: [hOtherQuest], owner: H },
  { chain: [iEmpty], owner: I },
]
const hash = (d: Delegation) => getDelegationHashOffchain(d).toLowerCase()

/**
 * The chain at the network boundary: vault reads (default curve, 100 shares
 * held, deposit previews from `curve`, fees in basis points of 10 000), the
 * DelegationManager's revocations, the enforcer's use flags, the voting
 * accounts' balances, the `(quest, best of, domain)` triples that exist, and
 * the shares each wallet holds, keyed `wallet:term`.
 */
function chainReads({
  curve = (assets: bigint) => assets,
  fees = { entryFee: 0n, exitFee: 0n, protocolFee: 0n },
  used = new Set([hash(eUsed)]),
  disabled = new Set([hash(fRevoked)]),
  domainTriples = new Set<string>(),
  held = {} as Record<string, bigint>,
  balances = {
    [va(A)]: parseEther('10'),
    [va(D)]: parseEther('0.2'),
    [va(E)]: parseEther('10'),
    [va(F)]: parseEther('10'),
    [va(G)]: parseEther('10'),
    [va(H)]: parseEther('10'),
    [va(I)]: 0n,
  } as Record<Address, bigint>,
} = {}) {
  return {
    readContract: vi.fn(async ({ address, functionName, args }: { address: Address; functionName: string; args?: readonly unknown[] }) => {
      const a = args ?? []
      switch (functionName) {
        case 'getBondingCurveConfig':
          return { registry: ADMIN, defaultCurveId: DEFAULT_CURVE }
        case 'getVaultFees':
          return fees
        case 'getGeneralConfig':
          return { feeDenominator: 10_000n }
        case 'maxRedeem':
          return 100n
        case 'previewRedeem':
          return [a[2], a[2]]
        case 'previewDeposit':
          return [curve(a[2] as bigint), a[2]] // assets is the third argument
        case 'disabledDelegations':
          expect(address).toBe(FRAMEWORK.delegationManager)
          return disabled.has((a[0] as string).toLowerCase())
        case 'isUsed':
          expect(address).toBe(CONFIG.enforcer)
          expect(a[0]).toBe(FRAMEWORK.delegationManager)
          expect(a[2]).toBe(QUEST)
          return used.has((a[1] as string).toLowerCase())
        case 'calculateTripleId': {
          const entryTerm = (Object.keys(ENTRY) as Hex[]).find((t) => ENTRY[t] === a[0])
          if (entryTerm && a[1] === CONFIG.bestOfId && a[2] === QUEST) return entryTerm
          return `0x${(a as Hex[]).map((x) => x.slice(2, 6)).join('')}${'00'.repeat(26)}`
        }
        case 'getCounterIdFromTripleId':
          return COUNTER[a[0] as Hex] ?? `0x${'00'.repeat(32)}`
        case 'getShares':
          expect(a[2]).toBe(DEFAULT_CURVE)
          return held[`${getAddress(a[0] as Address)}:${a[1] as string}`] ?? 0n
        case 'isTermCreated':
          return domainTriples.has(a[0] as string)
        default:
          throw new Error(`unexpected read ${functionName}`)
      }
    }),
    getBalance: vi.fn(async ({ address }: { address: Address }) => balances[getAddress(address)] ?? 0n),
  } as unknown as PublicClient & { readContract: ReturnType<typeof vi.fn> } // only these reads are reached
}

const input = (over: Partial<DelegateVoteInput> = {}): DelegateVoteInput => ({
  config: CONFIG,
  wallet: C,
  selfDelegation: own,
  slippageBps: 0n,
  redeems: [],
  deposits: [
    { termId: T1, assets: parseEther('2') },
    { termId: T2, assets: parseEther('1') },
  ],
  questId: QUEST,
  entryOf: (termId) => ENTRY[termId],
  window: OPEN,
  now: NOW,
  carried: [...usable, ...unusable],
  ...over,
})

const managerAbi = parseAbi([
  'function redeemDelegations(bytes[] permissionContexts, bytes32[] modes, bytes[] executionCallDatas)',
])

/** Each execution of the call: the chain's root delegator, the vault call it makes, the root caveat's args. */
const executionsOf = (data: Hex) => {
  const { args } = decodeFunctionData({ abi: managerAbi, data })
  const chains = decodePermissionContexts([...args[0]])
  return args[2].map((execution, i) => {
    const vaultCall = decodeFunctionData({ abi: multivaultV2Abi, data: sliceHex(execution, 52) })
    const root = chains[i][chains[i].length - 1]
    return {
      root: getAddress(root.delegator),
      value: hexToBigInt(sliceHex(execution, 20, 52)),
      functionName: vaultCall.functionName,
      args: vaultCall.args as readonly unknown[], // the batch methods' argument tuple
      enforcerArgs: root.caveats[0].args,
    }
  })
}

describe('scaleSplit: a carried vote keeps the delegate’s percentages under a bound (ADR 0006)', () => {
  const split = [
    { termId: T1, assets: parseEther('0.6') },
    { termId: T2, assets: parseEther('0.4') },
  ]

  it('keeps the delegate’s amounts when they fit', () => {
    expect(scaleSplit(split, parseEther('1'))).toEqual({ deposits: split, scaled: false })
  })

  it('scales down to the bound, keeping percentages, never above it', () => {
    const { deposits, scaled } = scaleSplit(split, parseEther('0.5'))
    expect(scaled).toBe(true)
    expect(deposits).toEqual([
      { termId: T1, assets: parseEther('0.3') },
      { termId: T2, assets: parseEther('0.2') },
    ])
  })

  it('drops a line that scales to nothing', () => {
    const { deposits } = scaleSplit([{ termId: T1, assets: parseEther('1') }, { termId: T2, assets: 1n }], 10n ** 9n)
    expect(deposits).toEqual([{ termId: T1, assets: 10n ** 9n - 1n }])
  })
})

describe('planDelegateVote: own voice plus every usable carried delegation, one call (ADR 0006)', () => {
  it('votes its own voice and each usable delegation in one redeemDelegations, each credited to its owner', async () => {
    const plan = await planDelegateVote(chainReads(), input())
    if (!plan.call) throw new Error('expected a call')
    const executions = executionsOf(plan.call.data)
    expect(executions.map((e) => [e.root, e.functionName, e.args[0]])).toEqual([
      [va(C), 'depositBatch', C],
      [va(A), 'depositBatch', A],
      [va(D), 'depositBatch', D],
    ])
    expect(plan.casts.map((c) => c.owner)).toEqual([A, D])
  })

  it('scales each carried vote to its chain’s lowest cap and to its voting account’s balance, keeping percentages', async () => {
    const plan = await planDelegateVote(chainReads(), input())
    const [a, d] = plan.casts
    // A: cap 1 TRUST, balance 10: 2/3 and 1/3 of 1 TRUST
    expect(a.deposits.map((l) => l.assets)).toEqual([parseEther('2') / 3n, parseEther('1') / 3n])
    expect([a.scaled, a.cap, a.balance]).toEqual([true, parseEther('1'), parseEther('10')])
    // D: relay cap 0.5 under the root's 2, balance 0.2: the balance binds
    expect(d.deposits.map((l) => l.assets)).toEqual([(parseEther('0.2') * 2n) / 3n, parseEther('0.2') / 3n])
    expect([d.cap, d.balance]).toEqual([parseEther('0.5'), parseEther('0.2')])
  })

  it('lists every delegation it cannot use, with the reason, and votes the rest', async () => {
    const plan = await planDelegateVote(chainReads(), input())
    expect(plan.notCast).toEqual([
      { owner: E, delegationHash: getDelegationHashOffchain(eUsed), reason: 'used' },
      { owner: F, delegationHash: getDelegationHashOffchain(fRevoked), reason: 'revoked' },
      { owner: G, delegationHash: getDelegationHashOffchain(gExpired), reason: 'expired' },
      { owner: H, delegationHash: getDelegationHashOffchain(hOtherQuest), reason: 'out-of-domain' },
      { owner: I, delegationHash: getDelegationHashOffchain(iEmpty), reason: 'empty-balance' },
    ])
  })

  it('takes a domain atom other than the collection or the quest when (quest, best of, domain) exists', async () => {
    const topic = delegate(H, C, '0a', { domainId: TOPIC })
    const reads = chainReads()
    const tripleId = await reads.readContract({ address: MULTIVAULT, functionName: 'calculateTripleId', args: [QUEST, CONFIG.bestOfId, TOPIC] })
    const out = await planDelegateVote(chainReads(), input({ carried: [{ chain: [topic], owner: H }] }))
    expect(out.notCast.map((n) => n.reason)).toEqual(['out-of-domain'])
    const inside = await planDelegateVote(
      chainReads({ domainTriples: new Set([tripleId as string]) }),
      input({ carried: [{ chain: [topic], owner: H }] }),
    )
    expect(inside.casts.map((c) => c.owner)).toEqual([H])
  })

  it('hands the schedule witnesses to carried chains and none to its own voice', async () => {
    const plan = await planDelegateVote(chainReads(), input())
    if (!plan.call) throw new Error('expected a call')
    const [ownArgs, aArgs] = executionsOf(plan.call.data).map((e) => decodeAbiParameters(ARGS_ABI, e.enforcerArgs)[0])
    expect(ownArgs.startsOn.admin).toBe('0x0000000000000000000000000000000000000000')
    expect(aArgs.questId).toBe(QUEST)
    expect(aArgs.entryIds).toEqual([ENTRY[T1], ENTRY[T2]])
    expect(aArgs.startsOn.admin).toBe(ADMIN)
    expect(aArgs.endsOn.admin).toBe(ADMIN)
  })

  it('shares one voting account’s balance between two delegations of the same owner', async () => {
    const second = delegate(D, C, '0b', { capPerQuest: parseEther('5') })
    const plan = await planDelegateVote(chainReads(), input({ carried: [usable[1], { chain: [second], owner: D }] }))
    // D's 0.2 goes to the first; nothing is left for the second
    expect(plan.casts.map((c) => c.deposits.reduce((s, l) => s + l.assets, 0n))).toEqual([parseEther('0.2') - 1n])
    expect(plan.notCast).toEqual([{ owner: D, delegationHash: getDelegationHashOffchain(second), reason: 'empty-balance' }])
  })

  it('uses a delegation once when two chains share it: the use flag would refuse the second', async () => {
    const relay2 = sign(buildRelay({ config: CONFIG, parent: dToB, carrierWallet: B, nextWallet: C, signedAt: NOW - DAY }), '0c')
    const plan = await planDelegateVote(chainReads(), input({ carried: [usable[1], { chain: [relay2, dToB], owner: D }] }))
    expect(plan.casts).toHaveLength(1)
    expect(plan.notCast).toEqual([{ owner: D, delegationHash: getDelegationHashOffchain(relay2), reason: 'shares-a-delegation' }])
  })

  it('reads a use or a revocation on any link of a relayed chain', async () => {
    const usedRoot = await planDelegateVote(chainReads({ used: new Set([hash(dToB)]) }), input({ carried: [usable[1]] }))
    expect(usedRoot.notCast.map((n) => n.reason)).toEqual(['used'])
    const revokedRelay = await planDelegateVote(chainReads({ disabled: new Set([hash(bToC)]) }), input({ carried: [usable[1]] }))
    expect(revokedRelay.notCast.map((n) => n.reason)).toEqual(['revoked'])
  })

  it('casts no carried vote outside the window, saying which side, and still votes its own voice', async () => {
    for (const [window, now, reason] of [
      [OPEN, NOW - 1n, 'window-not-open'],
      [OPEN, NOW + DAY + 1n, 'window-closed'],
      [{ kind: 'unscheduled' }, NOW, 'unscheduled'],
    ] as const) {
      const plan = await planDelegateVote(chainReads(), input({ window, now, carried: usable }))
      expect(plan.casts).toEqual([])
      expect(plan.notCast.map((n) => n.reason)).toEqual([reason, reason])
      if (!plan.call) throw new Error('expected a call')
      expect(executionsOf(plan.call.data).map((e) => e.root)).toEqual([va(C)])
    }
  })

  it('reads a delegation not valid yet from a TimestampEnforcer start bound', async () => {
    const early = { ...aToC, caveats: [aToC.caveats[0], { enforcer: FRAMEWORK.enforcers.timestamp, terms: `0x${(NOW + 10n).toString(16).padStart(32, '0')}${'0'.repeat(32)}` as Hex, args: '0x' as Hex }] }
    const plan = await planDelegateVote(chainReads(), input({ carried: [{ chain: [early], owner: A }] }))
    expect(plan.notCast.map((n) => n.reason)).toEqual(['not-yet-valid'])
  })

  it('casts no carried vote when its own vote stakes nothing, and says so for each', async () => {
    const plan = await planDelegateVote(chainReads(), input({ deposits: [], redeems: [{ termId: T1, shares: 'max' }], carried: usable }))
    expect(plan.casts).toEqual([])
    expect(plan.notCast.map((n) => n.reason)).toEqual(['no-split', 'no-split'])
    expect(plan.call).not.toBeNull()
    const nothing = await planDelegateVote(chainReads(), input({ deposits: [], carried: usable }))
    expect(nothing.call).toBeNull()
  })

  it('leaves out a chain rooted in its own voice: that is the owner’s path, not a carried vote', async () => {
    // a published chain looping back to C; the relay builder itself refuses to hand a voice to its owner
    const back = delegate(C, B, '0d')
    const plan = await planDelegateVote(chainReads(), input({ carried: [{ chain: [back], owner: C }] }))
    expect(plan.notCast.map((n) => n.reason)).toEqual(['own-voice'])
  })

  it('deposits on the vault’s default curve, read live, its own withdrawals included', async () => {
    const client = chainReads()
    const plan = await planDelegateVote(client, input({ redeems: [{ termId: T1, shares: 'max' }] }))
    expect(plan.curveId).toBe(DEFAULT_CURVE)
    if (!plan.call) throw new Error('expected a call')
    const [withdraw, ...deposits] = executionsOf(plan.call.data)
    expect(withdraw.functionName).toBe('redeemBatch')
    expect(withdraw.args[2]).toEqual([DEFAULT_CURVE])
    for (const d of deposits) expect(d.args[2]).toEqual([DEFAULT_CURVE, DEFAULT_CURVE])
  })

  it('bounds each carried deposit by the shares it gets after the deposits before it on the same term', async () => {
    // a bonding curve: shares are not proportional to assets, so order within the call matters
    const curve = (assets: bigint) => (assets * assets) / parseEther('1')
    const split = [{ termId: T1, assets: parseEther('0.3') }]
    const plan = await planDelegateVote(chainReads({ curve }), input({ slippageBps: 100n, deposits: split }))
    const floor = (shares: bigint) => (shares * 9_900n) / 10_000n
    expect(plan.own.deposits[0].minShares).toBe(floor(curve(parseEther('0.3'))))
    // A's 0.3 lands after C's own 0.3; D's 0.2 after both
    expect(plan.casts.map((c) => c.deposits[0].minShares)).toEqual([
      floor(curve(parseEther('0.6')) - curve(parseEther('0.3'))),
      floor(curve(parseEther('0.8')) - curve(parseEther('0.6'))),
    ])
  })

  it('lowers each carried floor by the entry fee the deposits before it leave in the vault', async () => {
    // 1% entry fee, 1% protocol fee: each earlier deposit can raise the share price by up to 9 900 / 9 800
    const fees = { entryFee: 100n, exitFee: 100n, protocolFee: 100n }
    const split = [{ termId: T1, assets: parseEther('0.1') }]
    const plan = await planDelegateVote(chainReads({ fees }), input({ slippageBps: 100n, deposits: split }))
    const floor = (shares: bigint) => (shares * 9_900n) / 10_000n
    const lift = (shares: bigint, deposits: number) => {
      let out = shares
      for (let i = 0; i < deposits; i++) out = (out * 9_800n) / 9_900n
      return out
    }
    expect(plan.casts.map((c) => c.deposits[0].minShares)).toEqual([
      floor(lift(parseEther('0.1'), 1)),
      floor(lift(parseEther('0.1'), 2)),
    ])
  })
})

describe('planDelegateVote: no deposit on the side opposite an owner’s position (ADR 0017)', () => {
  const holds = (who: Address, term: Hex, shares = 50n) => ({ [`${who}:${term}`]: shares })

  it('drops a carried owner’s deposit on an entry where it holds the other side, keeps the rest unspent, and reports it', async () => {
    const plan = await planDelegateVote(chainReads({ held: holds(A, K2) }), input({ carried: [usable[0]] }))
    const [a] = plan.casts
    // A's 1 TRUST cap gives T1 2/3 and T2 1/3; T2 is dropped, its third stays in A's voting account
    expect(a.deposits.map((l) => [l.termId, l.assets])).toEqual([[T1, parseEther('2') / 3n]])
    expect(plan.dropped).toEqual([{ owner: A, termId: T2, entryId: ENTRY[T2], holds: 'against' }])
    if (!plan.call) throw new Error('expected a call')
    const aExecution = executionsOf(plan.call.data).find((e) => e.root === va(A))
    expect(aExecution?.args[1]).toEqual([T1])
  })

  it('names FOR when the owner holds FOR and the split stakes AGAINST', async () => {
    const split = [{ termId: K1, assets: parseEther('0.5') }, { termId: T2, assets: parseEther('0.5') }]
    const plan = await planDelegateVote(
      chainReads({ held: holds(A, T1) }),
      input({ deposits: split, entryOf: (t) => ENTRY_AND_K1[t], carried: [usable[0]] }),
    )
    expect(plan.dropped).toEqual([{ owner: A, termId: K1, entryId: ENTRY[T1], holds: 'for' }])
    expect(plan.casts[0].deposits.map((l) => l.termId)).toEqual([T2])
  })

  it('leaves out a voice whose every deposit is dropped: not cast, its delegation not consumed', async () => {
    const plan = await planDelegateVote(chainReads({ held: { ...holds(A, K1), ...holds(A, K2) } }), input({ carried: usable }))
    expect(plan.casts.map((c) => c.owner)).toEqual([D])
    expect(plan.notCast).toEqual([{ owner: A, delegationHash: getDelegationHashOffchain(aToC), reason: 'holds-other-side' }])
    expect(plan.dropped.map((d) => [d.owner, d.termId])).toEqual([
      [A, T1],
      [A, T2],
    ])
    if (!plan.call) throw new Error('expected a call')
    expect(executionsOf(plan.call.data).map((e) => e.root)).toEqual([va(C), va(D)])
  })

  it('applies the same rule to the delegate’s own voice, unless its own withdrawal in the call clears the other side', async () => {
    const entryOf = (t: Hex) => ENTRY_AND_K1[t]
    const kept = await planDelegateVote(chainReads({ held: holds(C, K1) }), input({ carried: [] }))
    expect(kept.own.deposits.map((l) => l.termId)).toEqual([T2])
    expect(kept.dropped).toEqual([{ owner: C, termId: T1, entryId: ENTRY[T1], holds: 'against' }])

    // a flip: withdrawing all of K1 first (maxRedeem is 100 here) leaves nothing against T1
    const flip = await planDelegateVote(chainReads({ held: holds(C, K1) }), input({ carried: [], entryOf, redeems: [{ termId: K1, shares: 'max' }] }))
    expect(flip.own.deposits.map((l) => l.termId)).toEqual([T1, T2])
    expect(flip.dropped).toEqual([])
    // a partial withdrawal leaves some: the deposit is still dropped
    const partial = await planDelegateVote(chainReads({ held: holds(C, K1) }), input({ carried: [], entryOf, redeems: [{ termId: K1, shares: 10n }] }))
    expect(partial.own.deposits.map((l) => l.termId)).toEqual([T2])
  })

  it('still repeats the full split on carried voices when the delegate’s own line is dropped', async () => {
    const plan = await planDelegateVote(chainReads({ held: holds(C, K1) }), input({ carried: [usable[0]] }))
    expect(plan.casts[0].deposits.map((l) => l.termId)).toEqual([T1, T2])
  })
})
