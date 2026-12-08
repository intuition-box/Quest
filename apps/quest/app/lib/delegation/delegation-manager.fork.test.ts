// @vitest-environment node
/**
 * Fork test: delegation manager accounts (`delegation-manager.ts`) on an anvil
 * fork of Intuition testnet 13579, against the real framework, MultiVault and a
 * QuestVoteEnforcer deployed on the fork.
 *
 *   anvil --odyssey --fork-url https://testnet.rpc.intuition.systems/http --gas-limit 30000000 --port 8548
 *   FORK_RPC_URL=http://127.0.0.1:8548 bunx vitest run delegation-manager.fork
 *
 * Skipped without FORK_RPC_URL. Writes only to the fork.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { ExecutionMode, type Delegation } from '@metamask/smart-accounts-kit'
import { encodePermissionContexts, encodeSingleExecution } from '@metamask/smart-accounts-kit/utils'
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  encodeFunctionData,
  getAddress,
  http,
  isHex,
  parseAbi,
  parseEther,
  stringToHex,
  type Abi,
  type Address,
  type Hex,
  type PrivateKeyAccount,
  type PublicClient,
} from 'viem'
import type { UserOperation } from 'viem/account-abstraction'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { beforeAll, describe, expect, it } from 'vitest'

import { multivaultV2Abi } from '../intuition/abi'
import { INTUITION_NETWORKS, intuitionTestnet } from '../intuition/network'
import { scheduleWitnessCandidates } from '../quest/schedule'
import { accountOpOutcome, accountUserOpHash, buildHandleOpsCall, signAccountUserOp } from './account-operation'
import { createBrowserKey, isKeyRegistered, signAccountUserOpWithKey, signDelegationWithKey, type BrowserKey } from './browser-key'
import {
  buildManagerCallUserOp,
  buildManagerDelegation,
  buildManagerLink,
  buildManagerSetupUserOp,
  deriveDelegationManager,
  type DelegationManagerAccount,
} from './delegation-manager'
import { readDelegationWindow, type DelegationWindow } from './delegation-window'
import { buildRelay } from './delegations'
import { FRAMEWORK } from './framework'
import { DELEGATE_CLOSES, DELEGATE_OPENS, type QuestVoteEnforcerConfig } from './quest-vote-enforcer'
import { buildRevocationUserOp } from './revocation'
import { signDelegation, type SignedDelegation } from './signing'
import { buildVotesCall } from './vote'
import { buildApproveCall, buildDeployCall, buildFundCall, deriveVotingAccount, type WalletCall } from './voting-account'

const RPC = process.env.FORK_RPC_URL
const ARTIFACT =
  process.env.QUEST_VOTE_ENFORCER_ARTIFACT ??
  fileURLToPath(new URL('../../../../../contracts/out/QuestVoteEnforcer.sol/QuestVoteEnforcer.json', import.meta.url))
const MV = INTUITION_NETWORKS.testnet.multivault
const CHAIN = intuitionTestnet.id
const GAS = 3_000_000n
const DAY = 86_400n
const COLLECTION: Hex = '0xae2a10b4b578a90f843ca9b13ec2d6ee5471e0d67d9290852717e60ecab68659'
const BEST_OF: Hex = '0xda00c8b305eda3350956f78c2d14b6cd7d794cadac6d2bb23d4d425abf002313'
const STARTS_ON: Hex = '0x2cb1ffb607e726d6e4b375acc63c114b6b9f84d8eae1a2da64cfa6d5de308d5c'
const ENDS_ON: Hex = '0xe8fc2097d0de4dbc436cd0a1a3e89e9e7da875cf9d86c99a5ced86b15f5477d6'

type Party = {
  account: PrivateKeyAccount
  address: Address
  wallet: ReturnType<typeof createWalletClient<ReturnType<typeof http>, typeof intuitionTestnet, PrivateKeyAccount>>
  manager: DelegationManagerAccount
  key: BrowserKey
  /** Set by `fundBudget`. */
  va: Address
  /** Set by `fundBudget`: the voting account's link to the manager, signed by the wallet. */
  link: SignedDelegation
}

describe.skipIf(!RPC)('delegation manager accounts on a 13579 fork', { timeout: 900_000 }, () => {
  let client: PublicClient
  let anvil: ReturnType<typeof createTestClient>
  let curveId: bigint
  let config: QuestVoteEnforcerConfig
  let window: DelegationWindow
  let quest: Hex
  let entry1: Hex
  let triple1: Hex
  let admin: Party
  let max: Party
  let ana: Party
  let saulo: Party
  let zet: Party
  let maxToSaulo: SignedDelegation

  const vault = { address: MV, abi: multivaultV2Abi } as const
  const shares = (who: Address, term: Hex) => client.readContract({ ...vault, functionName: 'getShares', args: [who, term, curveId] })
  const hasCode = async (a: Address) => ((await client.getCode({ address: a })) ?? '0x') !== '0x'

  const party = async (): Promise<Party> => {
    const account = privateKeyToAccount(generatePrivateKey())
    await anvil.setBalance({ address: account.address, value: parseEther('100') })
    const wallet = createWalletClient({ chain: intuitionTestnet, transport: http(RPC), account })
    return { account, address: account.address, wallet, manager: await deriveDelegationManager(CHAIN, account.address), key: await createBrowserKey() } as Party
  }
  const send = async (from: Party, call: WalletCall & { gas?: bigint }) => {
    const hash = await from.wallet.sendTransaction({ to: call.to, data: call.data, value: call.value, gas: call.gas ?? GAS })
    const receipt = await client.waitForTransactionReceipt({ hash })
    expect(receipt.status).toBe('success')
    return receipt
  }
  /** The wallet sends a signed operation; the operation's own outcome and the transaction's gas. */
  const runOp = async (from: Party, userOperation: UserOperation<'0.7'>) => {
    const receipt = await send(from, buildHandleOpsCall({ userOperation, beneficiary: from.address }))
    return { outcome: accountOpOutcome(receipt.logs, accountUserOpHash(CHAIN, userOperation)), gas: receipt.gasUsed }
  }
  /** One wallet signature, one transaction: the manager deployed and this browser's key registered. */
  const setUpManager = async (p: Party) => {
    const op = await signAccountUserOp(p.wallet, { chainId: CHAIN, userOperation: await buildManagerSetupUserOp(client, { chainId: CHAIN, manager: p.manager, key: p.key }) })
    return runOp(p, op)
  }
  /** The voting account deployed, approved, funded, and linked to the manager by the wallet's signature. */
  const fundBudget = async (p: Party) => {
    const account = await deriveVotingAccount(CHAIN, p.address)
    await send(p, buildDeployCall(account))
    await send(p, buildApproveCall(MV, account.address))
    await send(p, buildFundCall(account.address, parseEther('3')))
    p.va = account.address
    p.link = await signDelegation(p.wallet, buildManagerLink({ multivault: MV, votingAccount: account.address, manager: p.manager }), CHAIN)
  }
  const delegateTo = (owner: Party, to: Party, capPerQuest = parseEther('1')) =>
    signDelegationWithKey(
      owner.key,
      buildManagerDelegation({ config, link: owner.link, ownerWallet: owner.address, delegateManager: to.manager.address, domainId: COLLECTION, capPerQuest }),
      CHAIN,
    )
  /** The manager's vote for one carried voice: its key signs the operation, its wallet sends it. */
  const castAs = async (delegate: Party, chain: Delegation[], owner: Party, assets = parseEther('0.1')) => {
    if (window.kind !== 'scheduled') throw new Error('unscheduled fixture')
    const call = buildVotesCall({
      multivault: MV,
      curveId,
      voices: [{ chain, wallet: owner.address, deposits: [{ termId: triple1, assets, minShares: 0n }] }],
      quest: { config, questId: quest, entryOf: (t) => (t === triple1 ? entry1 : undefined), startsOn: window.startsOn, endsOn: window.endsOn },
    })
    const op = await signAccountUserOpWithKey(client, delegate.key, await buildManagerCallUserOp(client, { chainId: CHAIN, manager: delegate.manager.address, call, voices: 1 }))
    return runOp(delegate, op)
  }

  beforeAll(async () => {
    const transport = http(RPC)
    client = createPublicClient({ chain: intuitionTestnet, transport, pollingInterval: 200 })
    anvil = createTestClient({ chain: intuitionTestnet, transport, mode: 'anvil' })
    ;[admin, max, ana, saulo, zet] = await Promise.all([party(), party(), party(), party(), party()])
    curveId = (await client.readContract({ ...vault, functionName: 'getBondingCurveConfig' })).defaultCurveId

    const createAtom = async (data: Hex): Promise<Hex> => {
      const id = await client.readContract({ ...vault, functionName: 'calculateAtomId', args: [data] })
      if (await client.readContract({ ...vault, functionName: 'isTermCreated', args: [id] })) return id
      const cost = await client.readContract({ ...vault, functionName: 'getAtomCost' })
      await send(admin, { to: MV, data: encodeFunctionData({ ...vault, functionName: 'createAtoms', args: [[data], [cost]] }), value: cost })
      return id
    }
    const createTriple = async (s: Hex, p: Hex, o: Hex): Promise<Hex> => {
      const id = await client.readContract({ ...vault, functionName: 'calculateTripleId', args: [s, p, o] })
      if (await client.readContract({ ...vault, functionName: 'isTermCreated', args: [id] })) return id
      const cost = await client.readContract({ ...vault, functionName: 'getTripleCost' })
      await send(admin, { to: MV, data: encodeFunctionData({ ...vault, functionName: 'createTriples', args: [[s], [p], [o], [cost]] }), value: cost })
      return id
    }
    const tag = admin.address.slice(2, 10)
    quest = await createAtom(stringToHex(`manager-fork ${tag} quest`))
    entry1 = await createAtom(stringToHex(`manager-fork ${tag} entry 1`))
    await createTriple(quest, BEST_OF, COLLECTION)
    triple1 = await createTriple(entry1, BEST_OF, quest)

    const artifact = JSON.parse(readFileSync(ARTIFACT, 'utf8')) as { abi: Abi; bytecode: { object: string } }
    if (!isHex(artifact.bytecode.object)) throw new Error(`No bytecode in ${ARTIFACT}: run forge build`)
    const hash = await admin.wallet.deployContract({
      abi: artifact.abi,
      bytecode: artifact.bytecode.object,
      args: [
        { multiVault: MV, collectionId: COLLECTION, bestOfId: BEST_OF, startsOnId: STARTS_ON, endsOnId: ENDS_ON, delegateOpens: DELEGATE_OPENS, delegateCloses: DELEGATE_CLOSES },
        admin.address,
        [admin.address],
      ],
      gas: 10_000_000n,
    })
    const deployed = (await client.waitForTransactionReceipt({ hash })).contractAddress
    if (!deployed) throw new Error('QuestVoteEnforcer deployment returned no address')
    config = { chainId: CHAIN, multivault: MV, enforcer: getAddress(deployed), collectionId: COLLECTION, bestOfId: BEST_OF, startsOnId: STARTS_ON, endsOnId: ENDS_ON }

    // started 3 days ago, ends in 2: the delegates' window is open now
    const at = (await client.getBlock()).timestamp
    const hold = async (predicate: Hex, seconds: bigint) => {
      const text = seconds.toString()
      const triple = await createTriple(quest, predicate, await createAtom(stringToHex(text)))
      await send(admin, { to: MV, data: encodeFunctionData({ ...vault, functionName: 'deposit', args: [admin.address, triple, curveId, 0n] }), value: parseEther('0.01') })
      return {
        creator_id: admin.address.toLowerCase(),
        predicate: { label: predicate === STARTS_ON ? 'starts_on' : 'ends_on' },
        object: { label: text, data: text },
        positions: [{ account_id: admin.address.toLowerCase(), shares: (await shares(admin.address, triple)).toString() }],
      }
    }
    const triples = [await hold(STARTS_ON, at - 3n * DAY), await hold(ENDS_ON, at + 2n * DAY)]
    window = await readDelegationWindow(client, {
      config,
      questId: quest,
      candidates: scheduleWitnessCandidates(triples, { admins: [admin.address], startsOn: 'starts_on', endsOn: 'ends_on' }),
    })
    await fundBudget(max)
    await fundBudget(ana)
  }, 900_000)

  it('derives a manager per wallet, apart from its voting account, before any code exists', async () => {
    expect(max.manager.address).not.toBe(max.va)
    expect(max.manager.address).not.toBe(saulo.manager.address)
    expect((await deriveDelegationManager(CHAIN, max.address)).address).toBe(max.manager.address)
    expect(await hasCode(max.manager.address)).toBe(false)
  })

  it('sets the manager up in one wallet signature and one transaction: deployed, this browser’s key registered', async () => {
    const { outcome, gas } = await setUpManager(max)
    expect(outcome).toEqual({ ok: true })
    expect(await hasCode(max.manager.address)).toBe(true)
    expect(await isKeyRegistered(client, max.manager.address, max.key)).toBe(true)
    console.info(`manager setup (deploy + addKey): ${gas} gas`)
  })

  it('delegates to a manager that does not exist yet; its owner sets it up later and casts the voice', async () => {
    expect(await hasCode(saulo.manager.address)).toBe(false)
    maxToSaulo = await delegateTo(max, saulo)
    expect((await setUpManager(saulo)).outcome).toEqual({ ok: true })
    const before = await shares(max.address, triple1)
    const { outcome, gas } = await castAs(saulo, [maxToSaulo, max.link], max)
    expect(outcome).toEqual({ ok: true })
    expect(await shares(max.address, triple1)).toBeGreaterThan(before)
    console.info(`a manager casts one carried voice (3 accounts, 2 links): ${gas} gas`)
  })

  it('lets a second delegate of the same owner vote on the same quest: link 1 is not used up', async () => {
    const maxToZet = await delegateTo(max, zet)
    expect((await setUpManager(zet)).outcome).toEqual({ ok: true })
    const before = await shares(max.address, triple1)
    expect((await castAs(zet, [maxToZet, max.link], max)).outcome).toEqual({ ok: true })
    expect(await shares(max.address, triple1)).toBeGreaterThan(before)
  })

  it('still lets one delegation be used once per quest', async () => {
    const { outcome } = await castAs(saulo, [maxToSaulo, max.link], max)
    expect(outcome.ok).toBe(false)
  })

  it('relays: Saulo’s manager hands Ana’s voice to Zet’s manager, signed by Saulo’s browser key', async () => {
    expect((await setUpManager(ana)).outcome).toEqual({ ok: true })
    const anaToSaulo = await delegateTo(ana, saulo)
    const relay = await signDelegationWithKey(
      saulo.key,
      buildRelay({ config, parent: anaToSaulo, carrierWallet: saulo.manager.address, nextWallet: zet.manager.address }),
      CHAIN,
    )
    const before = await shares(ana.address, triple1)
    const { outcome, gas } = await castAs(zet, [relay, anaToSaulo, ana.link], ana)
    expect(outcome).toEqual({ ok: true })
    expect(await shares(ana.address, triple1)).toBeGreaterThan(before)
    console.info(`a manager casts one relayed voice (4 accounts, 3 links): ${gas} gas`)
  })

  it('lets a delegate who never set its manager up vote: the operation creates the manager, the wallet signs', async () => {
    const newcomer = await party()
    const toNewcomer = await delegateTo(max, newcomer)
    expect(await hasCode(newcomer.manager.address)).toBe(false)
    if (window.kind !== 'scheduled') throw new Error('unscheduled fixture')
    const call = buildVotesCall({
      multivault: MV,
      curveId,
      voices: [{ chain: [toNewcomer, max.link], wallet: max.address, deposits: [{ termId: triple1, assets: parseEther('0.1'), minShares: 0n }] }],
      quest: { config, questId: quest, entryOf: (t) => (t === triple1 ? entry1 : undefined), startsOn: window.startsOn, endsOn: window.endsOn },
    })
    const op = await signAccountUserOp(newcomer.wallet, {
      chainId: CHAIN,
      userOperation: await buildManagerCallUserOp(client, { chainId: CHAIN, manager: newcomer.manager.address, call, voices: 1, deploy: newcomer.manager }),
    })
    const before = await shares(max.address, triple1)
    const { outcome, gas } = await runOp(newcomer, op)
    expect(outcome).toEqual({ ok: true })
    expect(await hasCode(newcomer.manager.address)).toBe(true)
    expect(await shares(max.address, triple1)).toBeGreaterThan(before)
    console.info(`a first vote that also creates the manager: ${gas} gas`)
  })

  it('bounds a stolen browser key: the manager cannot move the budget or credit another wallet', async () => {
    // the key signs a link with no QuestVoteEnforcer, to the thief's own wallet
    const thief = await party()
    const open = await signDelegationWithKey(
      max.key,
      { delegate: thief.address, delegator: max.manager.address, authority: max.link.hash, caveats: [], salt: '0x01', signature: '0x' },
      CHAIN,
    )
    const redeem = (target: Address, value: bigint, callData: Hex) =>
      client
        .call({
          account: thief.address,
          to: FRAMEWORK.delegationManager,
          data: encodeFunctionData({
            abi: parseAbi(['function redeemDelegations(bytes[] permissionContexts, bytes32[] modes, bytes[] executionCallDatas)']),
            functionName: 'redeemDelegations',
            args: [encodePermissionContexts([[open, max.link]]), [ExecutionMode.SingleDefault], [encodeSingleExecution({ target, value, callData })]],
          }),
        })
        .then(() => 'ok', () => 'reverted')
    // take the TRUST out
    expect(await redeem(thief.address, parseEther('1'), '0x')).toBe('reverted')
    // stake it for the thief
    const deposit = (receiver: Address) => encodeFunctionData({ ...vault, functionName: 'deposit', args: [receiver, triple1, curveId, 0n] })
    expect(await redeem(MV, parseEther('1'), deposit(thief.address))).toBe('reverted')
    // take the account over
    const transfer = encodeFunctionData({ abi: parseAbi(['function transferOwnership(address newOwner)']), functionName: 'transferOwnership', args: [thief.address] })
    expect(await redeem(max.va, 0n, transfer)).toBe('reverted')
    // what is left: a stake credited to the owner's wallet
    expect(await redeem(MV, parseEther('0.1'), deposit(max.address))).toBe('ok')
  })

  it('revokes with no wallet signature: the manager’s key signs the operation', async () => {
    const d = await delegateTo(max, ana)
    const op = await signAccountUserOpWithKey(client, max.key, await buildRevocationUserOp(client, { chainId: CHAIN, votingAccount: max.manager.address, delegations: [d] }))
    expect((await runOp(max, op)).outcome).toEqual({ ok: true })
    const disabled = await client.readContract({
      address: FRAMEWORK.delegationManager,
      abi: parseAbi(['function disabledDelegations(bytes32) view returns (bool)']),
      functionName: 'disabledDelegations',
      args: [d.hash],
    })
    expect(disabled).toBe(true)
  })
})
