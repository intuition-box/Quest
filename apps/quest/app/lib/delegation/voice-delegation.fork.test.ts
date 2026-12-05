// @vitest-environment node
/**
 * Fork test: voice delegations, relays, the session and revocation (spec ch. 6
 * step 3, goals G2, G4, G5) on an anvil fork of Intuition testnet 13579,
 * against the real MultiVault, DelegationManager, EntryPoint, HybridDeleGator
 * and standard enforcers, with the MVP `QuestScope` compiled from
 * `contracts/` and deployed on the fork.
 *
 *   anvil --fork-url https://testnet.rpc.intuition.systems/http --gas-limit 30000000 --port 8612
 *   (cd contracts && forge soldeer install && forge build)
 *   FORK_RPC_URL=http://127.0.0.1:8612 bunx vitest run voice-delegation.fork
 *
 * QUEST_SCOPE_ARTIFACT=<path to QuestScope.json> reads another build.
 *
 * Skipped without FORK_RPC_URL. Writes only to the fork, and moves the fork's
 * clock forward: every atom, triple, position and schedule here is a fixture.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { ExecutionMode, type Delegation } from '@metamask/smart-accounts-kit'
import {
  encodePermissionContexts,
  encodeSingleExecution,
  getDelegationHashOffchain,
} from '@metamask/smart-accounts-kit/utils'
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  decodeEventLog,
  encodeFunctionData,
  getAddress,
  http,
  isAddressEqual,
  isHex,
  parseAbi,
  parseEther,
  stringToHex,
  type Address,
  type Hex,
  type PrivateKeyAccount,
  type PublicClient,
  type TransactionReceipt,
} from 'viem'
import { entryPoint07Abi, toPackedUserOperation } from 'viem/account-abstraction'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { beforeAll, describe, expect, it } from 'vitest'

import { multivaultV2Abi } from '../intuition/abi'
import { INTUITION_NETWORKS, intuitionTestnet } from '../intuition/network'
import { verifyVoiceChain } from './chain-verification'
import { planDelegateVote, type CarriedVoice } from './delegate-vote'
import { FRAMEWORK } from './framework'
import {
  buildSetScheduleCall,
  readCastFlags,
  readQuestSchedule,
  readQuestTermIds,
  readScheduleAdmin,
  sessionWindow,
  voiceCastability,
} from './quest-schedule'
import { encodeQuestScopeArgs, readQuestScopeWitness, type QuestScopeConfig } from './quest-scope'
import { questScopeAbi } from './quest-scope-abi'
import {
  buildHandleOpsCall,
  buildRevocationUserOp,
  buildRevokeRelayCall,
  preflightRevocation,
  revocationOutcome,
  revocationUserOpHash,
  signRevocationUserOp,
} from './revocation'
import { buildSelfDelegation, signDelegation, type SignedDelegation } from './self-delegation'
import { buildRelay, buildVoiceDelegation } from './voice-delegation'
import { buildVotesCall, preflightCall, type DepositLine, type RedeemLine, type VoiceVote } from './vote'
import { buildApproveCall, buildDeployCall, buildFundCall, deriveVotingAccount, type WalletCall } from './voting-account'

const RPC = process.env.FORK_RPC_URL
/** `forge build` output; QUEST_SCOPE_ARTIFACT points at another build of the same contract. */
const ARTIFACT =
  process.env.QUEST_SCOPE_ARTIFACT ??
  fileURLToPath(new URL('../../../../../contracts/out/QuestScope.sol/QuestScope.json', import.meta.url))
/** The indexed testnet vault the app uses (ADR 0028). */
const MV = INTUITION_NETWORKS.testnet.multivault
const CHAIN = intuitionTestnet.id
/** Explicit gas: estimation on a forked Nitro chain is not to be trusted. */
const GAS = 3_000_000n
const VOTE = parseEther('0.1')
const DAY = 86_400n
const DELAY = 5n * DAY

const managerAbi = parseAbi([
  'function disabledDelegations(bytes32 hash) view returns (bool)',
  'event RedeemedDelegation(address indexed rootDelegator, address indexed redeemer, (address delegate, address delegator, bytes32 authority, (address enforcer, bytes terms, bytes args)[] caveats, uint256 salt, bytes signature) delegation)',
  'function redeemDelegations(bytes[] permissionContexts, bytes32[] modes, bytes[] executionCallDatas)',
])

type Party = {
  account: PrivateKeyAccount
  address: Address
  wallet: ReturnType<typeof createWalletClient<ReturnType<typeof http>, typeof intuitionTestnet, PrivateKeyAccount>>
  /** Set by `onboard`. */
  va: Address
  self: SignedDelegation
}

/** The compiled MVP `QuestScope`; the test needs `forge build` in `contracts/` first. */
function questScopeBytecode(): Hex {
  const artifact: unknown = JSON.parse(readFileSync(ARTIFACT, 'utf8'))
  const bytecode =
    artifact && typeof artifact === 'object' && 'bytecode' in artifact && artifact.bytecode && typeof artifact.bytecode === 'object'
      ? (artifact.bytecode as { object?: unknown }).object // forge artifact layout: bytecode.object
      : undefined
  if (typeof bytecode !== 'string' || !isHex(bytecode)) throw new Error(`No bytecode in ${ARTIFACT}: run forge build`)
  const abi = (artifact as { abi?: Array<{ name?: string }> }).abi ?? [] // forge artifact layout: abi
  if (!abi.some((item) => item.name === 'setSchedule')) {
    throw new Error('contracts/src/QuestScope.sol is not the MVP contract (no setSchedule): merge feat/quest-scope-mvp')
  }
  return bytecode
}

describe.skipIf(!RPC)('voice delegations, the session and revocation on a 13579 fork (G2, G4, G5)', { timeout: 600_000 }, () => {
  let client: PublicClient
  let anvil: ReturnType<typeof createTestClient>
  let curveId: bigint
  let config: QuestScopeConfig
  let admin: Party
  let quest: Hex
  let entry1: Hex
  let entry2: Hex
  let bestOfId: Hex
  let triple1: Hex
  let triple2: Hex
  let start: bigint
  let end: bigint

  const party = async (): Promise<Party> => {
    const account = privateKeyToAccount(generatePrivateKey())
    await anvil.setBalance({ address: account.address, value: parseEther('100') })
    const wallet = createWalletClient({ chain: intuitionTestnet, transport: http(RPC), account })
    // va and self are set by onboard before any use
    return { account, address: account.address, wallet } as Party
  }

  const send = async (from: Party, call: WalletCall & { gas?: bigint }): Promise<TransactionReceipt> => {
    const hash = await from.wallet.sendTransaction({ to: call.to, data: call.data, value: call.value, gas: call.gas ?? GAS })
    const receipt = await client.waitForTransactionReceipt({ hash })
    expect(receipt.status).toBe('success')
    return receipt
  }

  const read = <T>(functionName: string, args: readonly unknown[] = []) =>
    // fixture reads of the vault; each call site knows its return type
    client.readContract({ address: MV, abi: multivaultV2Abi, functionName, args } as never) as Promise<T>

  const shares = (who: Address, term: Hex) => read<bigint>('getShares', [who, term, curveId])
  const now = async () => (await client.getBlock()).timestamp
  const warpTo = async (timestamp: bigint) => {
    await anvil.setNextBlockTimestamp({ timestamp })
    await anvil.mine({ blocks: 1 })
  }

  /** Spec ch. 5.1 steps 1-4: voting account deployed, funded, approved, self-delegation with QuestScope signed. */
  const onboard = async (p: Party): Promise<Party> => {
    const account = await deriveVotingAccount(CHAIN, p.address)
    await send(p, buildDeployCall(account))
    await send(p, buildFundCall(account.address, parseEther('3')))
    await send(p, buildApproveCall(MV, account.address))
    p.va = account.address
    p.self = await signDelegation(
      p.wallet,
      buildSelfDelegation({ chainId: CHAIN, votingAccount: p.va, wallet: p.address, multivault: MV, questScope: config }),
      CHAIN,
    )
    return p
  }

  const voice = (owner: Party, delegate: Party) =>
    signDelegation(
      owner.wallet,
      buildVoiceDelegation({
        chainId: CHAIN,
        ownerVotingAccount: owner.va,
        ownerWallet: owner.address,
        delegateWallet: delegate.address,
        questScope: config,
      }),
      CHAIN,
    )

  const relay = (carrier: Party, next: Party, parent: Delegation) =>
    signDelegation(
      carrier.wallet,
      buildRelay({ chainId: CHAIN, carrierWallet: carrier.address, nextWallet: next.address, parent, questScope: config }),
      CHAIN,
    )

  const stake = (chain: Delegation[], owner: Address, term: Hex, assets = VOTE): VoiceVote => ({
    chain,
    wallet: owner,
    redeems: [],
    deposits: [{ termId: term, assets, minShares: 0n }],
  })

  const entryOf = (t: Hex) =>
    t === triple1 ? entry1 : t === triple2 ? entry2 : undefined

  const votes = (...voices: VoiceVote[]) =>
    buildVotesCall({ multivault: MV, curveId, voices, questScope: { enforcer: config.questScope, questId: quest, entryOf } })

  /** A single execution on a chain, built by hand to reach what the builder refuses (G4, the cap). */
  const rawCall = (chain: Delegation[], call: { functionName: 'deposit' | 'redeem'; args: readonly unknown[]; value: bigint }) => {
    const root = chain[chain.length - 1]
    const withArgs = chain.map((link) => ({
      ...link,
      caveats: link.caveats.map((c) => ({
        ...c,
        args: link === root && isAddressEqual(c.enforcer, config.questScope) ? encodeQuestScopeArgs(quest, [entry1]) : '0x',
      })),
    }))
    const execution = encodeSingleExecution({
      target: MV,
      value: call.value,
      // the two single vault calls the test aims at the caveats
      callData: encodeFunctionData({ abi: multivaultV2Abi, functionName: call.functionName, args: call.args } as Parameters<typeof encodeFunctionData>[0]),
    })
    return {
      to: FRAMEWORK.delegationManager,
      value: 0n,
      data: encodeFunctionData({
        abi: managerAbi,
        functionName: 'redeemDelegations',
        args: [encodePermissionContexts([withArgs]), [ExecutionMode.SingleDefault], [execution]],
      }),
    }
  }

  const castFlags = (...wallets: Address[]) =>
    readCastFlags(client, { questScope: config.questScope, questId: quest, wallets })

  const isDisabled = (d: Delegation) =>
    client.readContract({
      address: FRAMEWORK.delegationManager,
      abi: managerAbi,
      functionName: 'disabledDelegations',
      args: [getDelegationHashOffchain(d)],
    })

  /** The owner revokes voice delegations: the wallet signs and sends its voting account's user operation (ADR 0040). */
  const revokeVoices = async (owner: Party, delegations: Delegation[]) => {
    const op = await buildRevocationUserOp(client, { chainId: CHAIN, votingAccount: owner.va, delegations })
    const signed = await signRevocationUserOp(owner.wallet, { chainId: CHAIN, userOperation: op })
    const userOpHash = revocationUserOpHash(CHAIN, signed)
    const onChainHash = await client.readContract({
      address: FRAMEWORK.entryPoint,
      abi: entryPoint07Abi,
      functionName: 'getUserOpHash',
      args: [toPackedUserOperation(signed)],
    })
    expect(onChainHash).toBe(userOpHash)
    const receipt = await send(owner, buildHandleOpsCall({ userOperation: signed, beneficiary: owner.address }))
    return revocationOutcome(receipt.logs, userOpHash)
  }

  beforeAll(async () => {
    const transport = http(RPC)
    client = createPublicClient({ chain: intuitionTestnet, transport, pollingInterval: 200 })
    anvil = createTestClient({ chain: intuitionTestnet, transport, mode: 'anvil' })
    admin = await party()
    curveId = (await read<{ defaultCurveId: bigint }>('getBondingCurveConfig')).defaultCurveId

    // Fixture atoms, tagged per run; costs read on chain.
    const [atomCost, tripleCost] = await Promise.all([read<bigint>('getAtomCost'), read<bigint>('getTripleCost')])
    const tag = admin.address.slice(2, 10)
    const datas = ['best of', 'collection', 'quest', 'entry 1', 'entry 2'].map((n) =>
      stringToHex(`voice-delegation-fork ${tag} ${n}`),
    )
    await send(admin, {
      to: MV,
      data: encodeFunctionData({ abi: multivaultV2Abi, functionName: 'createAtoms', args: [datas, datas.map(() => atomCost)] }),
      value: atomCost * BigInt(datas.length),
    })
    const [bestOf, collection, q, e1, e2] = await Promise.all(datas.map((d) => read<Hex>('calculateAtomId', [d])))
    ;[quest, entry1, entry2, bestOfId] = [q, e1, e2, bestOf]
    const triples: Array<[Hex, Hex, Hex]> = [
      [quest, bestOf, collection],
      [entry1, bestOf, quest],
      [entry2, bestOf, quest],
    ]
    await send(admin, {
      to: MV,
      data: encodeFunctionData({
        abi: multivaultV2Abi,
        functionName: 'createTriples',
        args: [triples.map((t) => t[0]), triples.map((t) => t[1]), triples.map((t) => t[2]), triples.map(() => tripleCost)],
      }),
      value: tripleCost * BigInt(triples.length),
    })
    ;[triple1, triple2] = await Promise.all(triples.slice(1).map((t) => read<Hex>('calculateTripleId', t)))

    // QuestScope MVP, deployed on the fork with the 5-day delay, the admin as its owner (ADR 0043, 0049).
    const hash = await admin.wallet.deployContract({
      abi: questScopeAbi,
      bytecode: questScopeBytecode(),
      args: [MV, bestOf, collection, DELAY, admin.address],
      gas: 10_000_000n,
    })
    const deployed = (await client.waitForTransactionReceipt({ hash })).contractAddress
    if (!deployed) throw new Error('QuestScope deployment returned no address')
    config = { chainId: CHAIN, multivault: MV, questScope: getAddress(deployed), collectionId: collection }

    // The quest starts in an hour and lasts a week (spec ch. 5.4).
    start = (await now()) + 3_600n
    end = start + 7n * DAY - 1n
    await send(admin, buildSetScheduleCall({ questScope: config.questScope, questId: quest, start, end }))
  }, 600_000)

  it('ADR 0050: the app reads the admin, the schedule and the window from the chain', async () => {
    expect(await readScheduleAdmin(client, { questScope: config.questScope })).toBe(admin.address)
    const schedule = await readQuestSchedule(client, { questScope: config.questScope, questId: quest })
    expect(schedule).toEqual({ kind: 'scheduled', start, end, delegationOpensAt: start + DELAY })
    expect(sessionWindow(schedule, await now())).toBe('before-start')

    // ADR 0043: no delegation window is refused; ADR 0049: only the owner writes
    const noWindow = buildSetScheduleCall({ questScope: config.questScope, questId: quest, start, end: start + DELAY })
    expect(await preflightCall(client, admin.address, noWindow)).toEqual({ ok: false, reason: expect.stringMatching(/^EmptyDelegationWindow/), message: expect.any(String) })
    const stranger = await party()
    const rewrite = buildSetScheduleCall({ questScope: config.questScope, questId: quest, start, end })
    expect(await preflightCall(client, stranger.address, rewrite)).toEqual({ ok: false, reason: expect.stringMatching(/^OwnableUnauthorizedAccount/), message: expect.any(String) })
    expect(await preflightCall(client, admin.address, rewrite)).toEqual({ ok: true })

    // ADR 0039: participation matches quests by the term ids QuestScope holds
    expect(await readQuestTermIds(client, { questScope: config.questScope })).toEqual({
      bestOfId: bestOfId.toLowerCase(),
      collectionId: config.collectionId.toLowerCase(),
    })
  })

  it('own-voices window: the owner votes through its self-delegation, a delegate is refused, the schedule is locked', async () => {
    await warpTo(start + 1n)
    const [o, d] = [await onboard(await party()), await party()]

    // The owner's AGAINST, a counter-triple, with the witness read on chain (ADR 0051).
    const against = await read<Hex>('getCounterIdFromTripleId', [triple2])
    const witness = await readQuestScopeWitness(client, { multivault: MV, termIds: [triple1, against] })
    expect(witness).toMatchObject({ kind: 'ok', questId: quest })
    if (witness.kind !== 'ok') return
    expect([triple1, against].map(witness.entryOf)).toEqual([entry1, entry2])
    const ownVote = buildVotesCall({
      multivault: MV,
      curveId,
      voices: [
        {
          chain: [o.self],
          wallet: o.address,
          redeems: [],
          deposits: [
            { termId: triple1, assets: VOTE, minShares: 0n },
            { termId: against, assets: VOTE, minShares: 0n },
          ],
        },
      ],
      questScope: { enforcer: config.questScope, questId: witness.questId, entryOf: witness.entryOf },
    })
    expect(await preflightCall(client, o.address, ownVote)).toEqual({ ok: true })
    await send(o, ownVote)
    expect(await shares(o.address, triple1)).toBeGreaterThan(0n)
    expect(await shares(o.address, against)).toBeGreaterThan(0n)
    expect(await castFlags(o.address)).toEqual({ [o.address]: true })

    // A delegate before start + DELEGATION_DELAY (spec ch. 5.4).
    const fresh = await onboard(await party())
    const early = await voice(fresh, d)
    expect(await preflightCall(client, d.address, votes(stake([early], fresh.address, triple1)))).toEqual({ ok: false, reason: expect.stringMatching(/^OutsideDelegationWindow/), message: expect.any(String) })

    // ADR 0049: the quest has started, its schedule is fixed.
    const rewrite = buildSetScheduleCall({ questScope: config.questScope, questId: quest, start, end: end + DAY })
    const locked = await preflightCall(client, admin.address, rewrite)
    expect(locked).toEqual({ ok: false, reason: expect.stringMatching(/^ScheduleLocked/), message: expect.any(String) })
  })

  it('G2: in the delegation window, C votes its own voice, B’s and A’s (relayed by B) in one redeemDelegations', async () => {
    await warpTo(start + DELAY)
    const [a, b, c] = [await onboard(await party()), await onboard(await party()), await onboard(await party())]
    const aToB = await voice(a, b)
    const bRelaysA = await relay(b, c, aToB)
    const bToC = await voice(b, c)

    expect(await verifyVoiceChain(client, [bRelaysA, aToB], { redeemer: c.address, questScope: config })).toMatchObject({
      ok: true,
      owner: a.address,
    })
    const schedule = await readQuestSchedule(client, { questScope: config.questScope, questId: quest })
    expect(voiceCastability({ schedule, cast: false, now: await now() })).toEqual({ castable: true })

    const call = votes(
      stake([c.self], c.address, triple1),
      stake([bToC], b.address, triple1),
      stake([bRelaysA, aToB], a.address, triple1),
    )
    expect(await preflightCall(client, c.address, call)).toEqual({ ok: true })
    const vaBalances = await Promise.all([a, b, c].map((p) => client.getBalance({ address: p.va })))
    const receipt = await send(c, call)

    for (const [i, p] of [a, b, c].entries()) {
      expect(await shares(p.address, triple1)).toBeGreaterThan(0n)
      expect(await shares(p.va, triple1)).toBe(0n)
      expect(await client.getBalance({ address: p.va })).toBe(vaBalances[i] - VOTE)
    }
    expect(await castFlags(a.address, b.address, c.address)).toEqual({ [a.address]: true, [b.address]: true, [c.address]: true })

    // VoiceCast names each voice and who cast it (ADR 0048); RedeemedDelegation every link (G7).
    const cast = receipt.logs
      .filter((l) => isAddressEqual(l.address, config.questScope))
      .map((l) => decodeEventLog({ abi: questScopeAbi, data: l.data, topics: l.topics }))
      .filter((e) => e.eventName === 'VoiceCast')
      .map((e) => ({ wallet: e.args.wallet, redeemer: e.args.redeemer }))
    expect(cast).toEqual(
      expect.arrayContaining([
        { wallet: a.address, redeemer: c.address },
        { wallet: b.address, redeemer: c.address },
        { wallet: c.address, redeemer: c.address },
      ]),
    )
    const redeemed = receipt.logs
      .filter((l) => isAddressEqual(l.address, FRAMEWORK.delegationManager))
      .map((l) => decodeEventLog({ abi: managerAbi, data: l.data, topics: l.topics }))
      .filter((e) => e.eventName === 'RedeemedDelegation')
    expect(redeemed).toHaveLength(4)
  })

  it('ADR 0041, 0042: a cast voice is refused to any delegate; its owner still withdraws and re-votes', async () => {
    const [a, b, e] = [await onboard(await party()), await party(), await party()]
    const aToB = await voice(a, b)
    const aToE = await voice(a, e)
    await send(b, votes(stake([aToB], a.address, triple1)))
    expect(await castFlags(a.address)).toEqual({ [a.address]: true })

    expect(await preflightCall(client, b.address, votes(stake([aToB], a.address, triple2)))).toEqual({ ok: false, reason: expect.stringMatching(/^VoiceAlreadyCast/), message: expect.any(String) })
    expect(await preflightCall(client, e.address, votes(stake([aToE], a.address, triple2)))).toEqual({ ok: false, reason: expect.stringMatching(/^VoiceAlreadyCast/), message: expect.any(String) })

    // The owner withdraws what B cast and stakes elsewhere, through its self-delegation (ADR 0013).
    const held = await shares(a.address, triple1)
    const redeems: RedeemLine[] = [{ termId: triple1, shares: held, minAssets: 0n }]
    const deposits: DepositLine[] = [{ termId: triple2, assets: VOTE, minShares: 0n }]
    await send(a, buildVotesCall({
      multivault: MV,
      curveId,
      voices: [{ chain: [a.self], wallet: a.address, redeems, deposits }],
      questScope: { enforcer: config.questScope, questId: quest, entryOf },
    }))
    expect(await shares(a.address, triple1)).toBe(0n)
    expect(await shares(a.address, triple2)).toBeGreaterThan(0n)
    // Redemptions never clear the flag (spec ch. 5.5 rule 6).
    expect(await castFlags(a.address)).toEqual({ [a.address]: true })
  })

  it('G4 and the cap: a delegate never redeems, and never casts more than 1 TRUST', async () => {
    const [f, g] = [await onboard(await party()), await party()]
    const fToG = await voice(f, g)
    const tooMuch = rawCall([fToG], { functionName: 'deposit', args: [f.address, triple1, curveId, 0n], value: parseEther('1') + 1n })
    expect(await preflightCall(client, g.address, tooMuch)).toEqual({ ok: false, reason: expect.stringMatching(/^ValueLteEnforcer/), message: expect.any(String) })
    const atCap = rawCall([fToG], { functionName: 'deposit', args: [f.address, triple1, curveId, 0n], value: parseEther('1') })
    expect(await preflightCall(client, g.address, atCap)).toEqual({ ok: true })
    const redeem = rawCall([fToG], { functionName: 'redeem', args: [f.address, triple1, curveId, 1n, 0n], value: 0n })
    expect(await preflightCall(client, g.address, redeem)).toEqual({ ok: false, reason: expect.stringMatching(/^AllowedMethodsEnforcer/), message: expect.any(String) })
  })

  it('ADR 0061: a delegated deposit on another curve than the default is refused, the cause in words', async () => {
    const [f, g] = [await onboard(await party()), await party()]
    const fToG = await voice(f, g)
    const otherCurve = rawCall([fToG], { functionName: 'deposit', args: [f.address, triple1, curveId + 1n, 0n], value: VOTE })
    expect(await preflightCall(client, g.address, otherCurve)).toEqual({
      ok: false,
      reason: expect.stringMatching(/^CurveNotDefault/),
      message: `Delegated votes deposit on the vault’s default curve (${curveId}), not on curve ${curveId + 1n}.`,
    })
  })

  it('ADR 0052: a delegate casts every castable voice it carries, its split scaled to 1 TRUST, on the default curve', async () => {
    const [a, b, d, e, c] = await Promise.all([party(), party(), party(), party(), party()])
    for (const p of [a, b, d, e, c]) await onboard(p)
    const aToC = await voice(a, c)
    const dToB = await voice(d, b)
    const bRelaysD = await relay(b, c, dToB)
    const eToC = await voice(e, c)
    // E votes its own voice first: its flag is set, C can no longer cast it
    await send(e, votes(stake([e.self], e.address, triple1)))

    const schedule = await readQuestSchedule(client, { questScope: config.questScope, questId: quest })
    const flags = await castFlags(a.address, d.address, e.address)
    const at = await now()
    const carried: CarriedVoice[] = [
      { chain: [aToC], wallet: a.address },
      { chain: [bRelaysD, dToB], wallet: d.address },
      { chain: [eToC], wallet: e.address },
    ].map((v) => ({ ...v, castability: voiceCastability({ schedule, cast: flags[v.wallet], now: at }) }))

    const plan = await planDelegateVote(client, {
      multivault: MV,
      wallet: c.address,
      selfDelegation: c.self,
      slippageBps: 100n,
      redeems: [],
      deposits: [
        { termId: triple1, assets: parseEther('1') },
        { termId: triple2, assets: parseEther('0.5') },
      ],
      carried,
      questScope: { enforcer: config.questScope, questId: quest, entryOf },
    })
    expect(plan.curveId).toBe(curveId)
    expect(plan.notCast).toEqual([{ wallet: e.address, reason: 'already-cast' }])
    expect(plan.casts.map((cast) => [cast.wallet, cast.scaled, cast.deposits.map((l) => l.assets)])).toEqual([
      [a.address, true, [666_666_666_666_666_666n, 333_333_333_333_333_333n]],
      [d.address, true, [666_666_666_666_666_666n, 333_333_333_333_333_333n]],
    ])

    expect(await preflightCall(client, c.address, plan.call)).toEqual({ ok: true })
    const before = await Promise.all([a, d, c].map((p) => client.getBalance({ address: p.va })))
    await send(c, plan.call)
    expect(await client.getBalance({ address: a.va })).toBe(before[0] - 999_999_999_999_999_999n)
    expect(await client.getBalance({ address: d.va })).toBe(before[1] - 999_999_999_999_999_999n)
    expect(await client.getBalance({ address: c.va })).toBe(before[2] - parseEther('1.5'))
    for (const p of [a, d, c]) {
      expect(await shares(p.address, triple1)).toBeGreaterThan(0n)
      expect(await shares(p.address, triple2)).toBeGreaterThan(0n)
    }
    expect(await castFlags(a.address, d.address, c.address)).toEqual({ [a.address]: true, [d.address]: true, [c.address]: true })
  })

  it('G5: an owner revokes an unvoted voice by its own user operation; the delegate’s chain dies, the owner votes', async () => {
    const [d, e] = [await onboard(await party()), await party()]
    const dToE = await voice(d, e)
    expect(await preflightCall(client, e.address, votes(stake([dToE], d.address, triple1)))).toEqual({ ok: true })

    expect(await preflightRevocation(client, { delegator: d.va, delegations: [dToE] })).toEqual({ ok: true })
    const vaBefore = await client.getBalance({ address: d.va })
    expect(await revokeVoices(d, [dToE])).toEqual({ ok: true })
    expect(await isDisabled(dToE)).toBe(true)
    expect(await client.getBalance({ address: d.va })).toBe(vaBefore)

    expect(await preflightCall(client, e.address, votes(stake([dToE], d.address, triple1)))).toEqual({
      ok: false,
      reason: 'CannotUseADisabledDelegation',
      message: 'This delegation was revoked.',
    })
    expect(await verifyVoiceChain(client, [dToE], { redeemer: e.address, questScope: config })).toMatchObject({
      ok: false,
      fault: { kind: 'disabled', index: 0 },
    })
    // Nobody cast it: the voice is free (spec ch. 5.5).
    expect(await castFlags(d.address)).toEqual({ [d.address]: false })
    await send(d, votes(stake([d.self], d.address, triple1)))
    expect(await shares(d.address, triple1)).toBeGreaterThan(0n)
  })

  it('G5: a carrier revokes its relay with a plain transaction; the next delegate loses the voice, the carrier keeps it', async () => {
    const [j, k, l] = [await onboard(await party()), await party(), await party()]
    const jToK = await voice(j, k)
    const kRelaysJ = await relay(k, l, jToK)
    expect(await preflightCall(client, l.address, votes(stake([kRelaysJ, jToK], j.address, triple1)))).toEqual({ ok: true })

    expect(await preflightRevocation(client, { delegator: k.address, delegations: [kRelaysJ] })).toEqual({ ok: true })
    await send(k, buildRevokeRelayCall({ carrierWallet: k.address, relay: kRelaysJ }))
    expect(await isDisabled(kRelaysJ)).toBe(true)
    expect(await isDisabled(jToK)).toBe(false)

    expect(await preflightCall(client, l.address, votes(stake([kRelaysJ, jToK], j.address, triple1)))).toEqual({
      ok: false,
      reason: 'CannotUseADisabledDelegation',
      message: 'This delegation was revoked.',
    })
    await send(k, votes(stake([jToK], j.address, triple1)))
    expect(await shares(j.address, triple1)).toBeGreaterThan(0n)
  })

  it('G5 after a cast: the revoked delegate is refused, the positions stay on the owner, who withdraws them', async () => {
    const [h, i] = [await onboard(await party()), await party()]
    const hToI = await voice(h, i)
    await send(i, votes(stake([hToI], h.address, triple1)))
    expect(await revokeVoices(h, [hToI])).toEqual({ ok: true })
    expect(await preflightCall(client, i.address, votes(stake([hToI], h.address, triple2)))).toEqual({
      ok: false,
      reason: 'CannotUseADisabledDelegation',
      message: 'This delegation was revoked.',
    })
    const held = await shares(h.address, triple1)
    expect(held).toBeGreaterThan(0n)
    await send(h, buildVotesCall({
      multivault: MV,
      curveId,
      voices: [{ chain: [h.self], wallet: h.address, redeems: [{ termId: triple1, shares: held, minAssets: 0n }], deposits: [] }],
      questScope: { enforcer: config.questScope, questId: quest, entryOf },
    }))
    expect(await shares(h.address, triple1)).toBe(0n)
  })

  // Last: it moves the fork's clock past the end.
  it('after the end: delegates are refused, the owner still withdraws (spec ch. 5.4)', async () => {
    const [m, n] = [await onboard(await party()), await party()]
    const mToN = await voice(m, n)
    await send(m, votes(stake([m.self], m.address, triple1)))
    await warpTo(end + 1n)
    const schedule = await readQuestSchedule(client, { questScope: config.questScope, questId: quest })
    expect(sessionWindow(schedule, await now())).toBe('ended')
    expect(await preflightCall(client, n.address, votes(stake([mToN], m.address, triple2)))).toEqual({ ok: false, reason: expect.stringMatching(/^OutsideDelegationWindow/), message: expect.any(String) })
    const held = await shares(m.address, triple1)
    await send(m, buildVotesCall({
      multivault: MV,
      curveId,
      voices: [{ chain: [m.self], wallet: m.address, redeems: [{ termId: triple1, shares: held, minAssets: 0n }], deposits: [] }],
      questScope: { enforcer: config.questScope, questId: quest, entryOf },
    }))
    expect(await shares(m.address, triple1)).toBe(0n)
  })
})
