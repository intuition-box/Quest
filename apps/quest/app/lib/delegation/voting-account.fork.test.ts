// @vitest-environment node
/**
 * Fork test: a vote through the voting account lands as the wallet's position
 * (spec ch. 6 step 1, goal G1) on an anvil fork of Intuition testnet 13579.
 *
 *   anvil --fork-url https://testnet.rpc.intuition.systems/http --port 8611
 *   FORK_RPC_URL=http://127.0.0.1:8611 bunx vitest run voting-account.fork
 *
 * Skipped without FORK_RPC_URL. Writes only to the fork.
 */
import { ExecutionMode } from '@metamask/smart-accounts-kit'
import { encodePermissionContexts, encodeSingleExecution } from '@metamask/smart-accounts-kit/utils'
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  decodeEventLog,
  encodeFunctionData,
  http,
  parseAbi,
  parseEther,
  stringToHex,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { beforeAll, describe, expect, it } from 'vitest'

import { multivaultV2Abi } from '../intuition/abi'
import { INTUITION_NETWORKS, intuitionTestnet } from '../intuition/network'
import { FRAMEWORK } from './framework'
import { buildSelfDelegation, signSelfDelegation, type SignedDelegation } from './self-delegation'
import { buildVoteCall, preflightCall, type DepositLine, type RedeemLine } from './vote'
import {
  buildApproveCall,
  buildDeployCall,
  buildFundCall,
  deriveVotingAccount,
  readVotingAccountState,
  type VotingAccount,
  type WalletCall,
} from './voting-account'

const RPC = process.env.FORK_RPC_URL
const MV = INTUITION_NETWORKS.testnet.multivault
const CHAIN = intuitionTestnet.id
/** Explicit gas: estimation on a forked Nitro chain is not to be trusted. */
const GAS = 3_000_000n

const managerAbi = parseAbi([
  'function getDelegationHash((address delegate, address delegator, bytes32 authority, (address enforcer, bytes terms, bytes args)[] caveats, uint256 salt, bytes signature) delegation) view returns (bytes32)',
  'event RedeemedDelegation(address indexed rootDelegator, address indexed redeemer, (address delegate, address delegator, bytes32 authority, (address enforcer, bytes terms, bytes args)[] caveats, uint256 salt, bytes signature) delegation)',
  'function redeemDelegations(bytes[] permissionContexts, bytes32[] modes, bytes[] executionCallDatas)',
])

describe.skipIf(!RPC)('voting account on a 13579 fork', { timeout: 600_000 }, () => {
  const owner = privateKeyToAccount(generatePrivateKey())
  let client: PublicClient
  let wallet: ReturnType<typeof createWalletClient<ReturnType<typeof http>, typeof intuitionTestnet, typeof owner>>
  let account: VotingAccount
  let self: SignedDelegation
  let curveId: bigint
  let forTerm: Hex
  let againstTerm: Hex
  let otherFor: Hex

  const send = async (call: WalletCall) => {
    const hash = await wallet.sendTransaction({ to: call.to, data: call.data, value: call.value, gas: GAS })
    return client.waitForTransactionReceipt({ hash })
  }
  const shares = (who: Address, term: Hex) =>
    client.readContract({ address: MV, abi: multivaultV2Abi, functionName: 'getShares', args: [who, term, curveId] })
  const minShares = async (term: Hex, assets: bigint) => {
    const [s] = await client.readContract({
      address: MV,
      abi: multivaultV2Abi,
      functionName: 'previewDeposit',
      args: [term, curveId, assets],
    })
    return (s * 99n) / 100n
  }
  const vote = (redeems: RedeemLine[], deposits: DepositLine[]) =>
    buildVoteCall({ selfDelegation: self, multivault: MV, wallet: owner.address, curveId, redeems, deposits })

  beforeAll(async () => {
    const transport = http(RPC)
    client = createPublicClient({ chain: intuitionTestnet, transport, pollingInterval: 500 })
    wallet = createWalletClient({ chain: intuitionTestnet, transport, account: owner })
    const anvil = createTestClient({ chain: intuitionTestnet, transport, mode: 'anvil' })
    await anvil.setBalance({ address: owner.address, value: parseEther('100') })

    curveId = (await client.readContract({ address: MV, abi: multivaultV2Abi, functionName: 'getBondingCurveConfig' }))
      .defaultCurveId

    // Two entries of one quest, created on the fork only, so the test never
    // depends on which quests the testnet holds.
    const [atomCost, tripleCost] = await Promise.all([
      client.readContract({ address: MV, abi: multivaultV2Abi, functionName: 'getAtomCost' }),
      client.readContract({ address: MV, abi: multivaultV2Abi, functionName: 'getTripleCost' }),
    ])
    const tag = owner.address.slice(2, 10)
    const datas = ['entry-a', 'entry-b', 'best of', 'quest'].map((s) => stringToHex(`fork-test ${tag} ${s}`))
    await send({
      to: MV,
      data: encodeFunctionData({
        abi: multivaultV2Abi,
        functionName: 'createAtoms',
        args: [datas, datas.map(() => atomCost)],
      }),
      value: atomCost * 4n,
    })
    const [a, b, p, q] = await Promise.all(
      datas.map((d) => client.readContract({ address: MV, abi: multivaultV2Abi, functionName: 'calculateAtomId', args: [d] })),
    )
    await send({
      to: MV,
      data: encodeFunctionData({
        abi: multivaultV2Abi,
        functionName: 'createTriples',
        args: [[a, b], [p, p], [q, q], [tripleCost, tripleCost]],
      }),
      value: tripleCost * 2n,
    })
    forTerm = await client.readContract({ address: MV, abi: multivaultV2Abi, functionName: 'calculateTripleId', args: [a, p, q] })
    otherFor = await client.readContract({ address: MV, abi: multivaultV2Abi, functionName: 'calculateTripleId', args: [b, p, q] })
    againstTerm = await client.readContract({
      address: MV,
      abi: multivaultV2Abi,
      functionName: 'getCounterIdFromTripleId',
      args: [otherFor],
    })
  }, 600_000)

  it('derives, deploys, funds and approves the voting account from the wallet', async () => {
    account = await deriveVotingAccount(CHAIN, owner.address)
    const before = await readVotingAccountState(client, { wallet: owner.address, votingAccount: account.address, multivault: MV })
    expect(before).toMatchObject({ deployed: false, funded: false, approved: false })

    expect((await send(buildDeployCall(account))).status).toBe('success')
    expect((await send(buildFundCall(account.address, parseEther('1')))).status).toBe('success')
    const approval = await send(buildApproveCall(MV, account.address))
    expect(approval.status).toBe('success')

    const after = await readVotingAccountState(client, { wallet: owner.address, votingAccount: account.address, multivault: MV })
    expect(after).toEqual({ deployed: true, balance: parseEther('1'), funded: true, lowBalance: false, approved: true })
  })

  it('signs a self-delegation the DelegationManager hashes the same way', async () => {
    const unsigned = buildSelfDelegation({ chainId: CHAIN, votingAccount: account.address, wallet: owner.address, multivault: MV })
    self = await signSelfDelegation(wallet, unsigned, CHAIN)
    const onChain = await client.readContract({
      address: FRAMEWORK.delegationManager,
      abi: managerAbi,
      functionName: 'getDelegationHash',
      args: [{ ...self, salt: BigInt(self.salt) }],
    })
    expect(onChain).toBe(self.hash)
  })

  it('votes FOR and AGAINST in one redeemDelegations; the shares land on the wallet (G1)', async () => {
    const deposits = [
      { termId: forTerm, assets: parseEther('0.3'), minShares: await minShares(forTerm, parseEther('0.3')) },
      { termId: againstTerm, assets: parseEther('0.2'), minShares: await minShares(againstTerm, parseEther('0.2')) },
    ]
    const call = vote([], deposits)
    expect(await preflightCall(client, owner.address, call)).toEqual({ ok: true })
    const receipt = await send(call)
    expect(receipt.status).toBe('success')
    expect(receipt.to?.toLowerCase()).toBe(FRAMEWORK.delegationManager.toLowerCase())

    expect(await shares(owner.address, forTerm)).toBeGreaterThan(0n)
    expect(await shares(owner.address, againstTerm)).toBeGreaterThan(0n)
    expect(await shares(account.address, forTerm)).toBe(0n)
    expect(await shares(account.address, againstTerm)).toBe(0n)
    expect(await client.getBalance({ address: account.address })).toBe(parseEther('0.5'))

    // the resolution script attributes the voice from these events (spec ch. 5.7)
    const redeemed = receipt.logs
      .filter((l) => l.address.toLowerCase() === FRAMEWORK.delegationManager.toLowerCase())
      .map((l) => {
        try {
          return decodeEventLog({ abi: managerAbi, data: l.data, topics: l.topics })
        } catch {
          return null
        }
      })
      .filter((e) => e?.eventName === 'RedeemedDelegation')
    expect(redeemed.length).toBeGreaterThan(0)
    for (const e of redeemed) {
      expect(e?.args).toMatchObject({ rootDelegator: account.address, redeemer: owner.address })
    }
  })

  it('edits the split in one transaction; the withdrawal pays the wallet, not the voting account (ADR 0020)', async () => {
    const owned = await shares(owner.address, againstTerm)
    const [minAssets] = await client.readContract({
      address: MV,
      abi: multivaultV2Abi,
      functionName: 'previewRedeem',
      args: [againstTerm, curveId, owned],
    })
    const walletBefore = await client.getBalance({ address: owner.address })
    const receipt = await send(
      vote(
        [{ termId: againstTerm, shares: owned, minAssets: (minAssets * 99n) / 100n }],
        [{ termId: otherFor, assets: parseEther('0.4'), minShares: await minShares(otherFor, parseEther('0.4')) }],
      ),
    )
    expect(receipt.status).toBe('success')
    expect(await shares(owner.address, againstTerm)).toBe(0n)
    expect(await shares(owner.address, otherFor)).toBeGreaterThan(0n)
    // the voting account paid only the new stake; the redeemed TRUST went to the wallet
    expect(await client.getBalance({ address: account.address })).toBe(parseEther('0.1'))
    const gas = receipt.gasUsed * receipt.effectiveGasPrice
    expect(await client.getBalance({ address: owner.address })).toBeGreaterThan(walletBefore - gas)
  })

  it('spends more than 1 TRUST in total through the self-delegation, across votes (ADR 0021)', async () => {
    // 0.9 TRUST already staked through it by the two votes above
    await send(buildFundCall(account.address, parseEther('1')))
    const before = await shares(owner.address, forTerm)
    const receipt = await send(
      vote([], [{ termId: forTerm, assets: parseEther('0.6'), minShares: await minShares(forTerm, parseEther('0.6')) }]),
    )
    expect(receipt.status).toBe('success')
    expect(await shares(owner.address, forTerm)).toBeGreaterThan(before)
    // 1.5 TRUST staked through one self-delegation, no cap in the way
    expect(await client.getBalance({ address: account.address })).toBe(parseEther('0.5'))
  })

  it('refuses batch-mode execution: the standard enforcers take single calls only (ADR 0013)', async () => {
    const execution = encodeSingleExecution({
      target: MV,
      value: 0n,
      callData: encodeFunctionData({
        abi: multivaultV2Abi,
        functionName: 'deposit',
        args: [owner.address, forTerm, curveId, 0n],
      }),
    })
    const call = {
      to: FRAMEWORK.delegationManager,
      value: 0n,
      data: encodeFunctionData({
        abi: managerAbi,
        functionName: 'redeemDelegations',
        args: [encodePermissionContexts([[self]]), [ExecutionMode.BatchDefault], [execution]],
      }),
    }
    const result = await preflightCall(client, owner.address, call)
    expect(result.ok).toBe(false)
    expect(result.ok === false && result.reason).toBe('CaveatEnforcer:invalid-call-type')
  })

  it('refuses a vote once the wallet withdraws its approval', async () => {
    // approve(votingAccount, NONE): the wallet takes the approval back
    await send({
      to: MV,
      value: 0n,
      data: encodeFunctionData({ abi: multivaultV2Abi, functionName: 'approve', args: [account.address, 0] }),
    })
    const state = await readVotingAccountState(client, { wallet: owner.address, votingAccount: account.address, multivault: MV })
    expect(state.approved).toBe(false)
    const result = await preflightCall(client, owner.address, vote([], [{ termId: forTerm, assets: parseEther('0.05'), minShares: 0n }]))
    expect(result).toEqual({
      ok: false,
      reason: 'MultiVault_SenderNotApproved',
      message: 'Your voting account is not approved on the MultiVault yet: approve it, then retry.',
    })
  })
})
