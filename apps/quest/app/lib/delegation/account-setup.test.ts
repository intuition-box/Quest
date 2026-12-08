// @vitest-environment node
import {
  concatHex,
  createWalletClient,
  custom,
  isAddressEqual,
  parseEther,
  verifyTypedData,
  type Address,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { describe, expect, it, vi } from 'vitest'

import {
  buildAddSignerUserOp,
  buildSetupCall,
  createAndKeepManagerKey,
  DEFAULT_SETUP_OPTIONS,
  planSetup,
  popupCount,
  readSetupState,
  signAddSignerUserOp,
  submitAddSigner,
  type SetupPlanStep,
  type SetupState,
} from './account-setup'
import type { ManagerLinkReader } from './active-manager'
import { addSignerCallData, buildDeployManagerCall, deriveDelegationManager } from './delegation-manager'
import { FRAMEWORK } from './framework'
import { createManagerKey } from './manager-key'
import { loadManagerKey, saveManagerKey, type KeyStorage } from './manager-key-store'
import { buildManagerLink, signManagerLink } from './manager-link'
import type { QuestVoteEnforcerConfig } from './quest-vote-enforcer'
import type { SignedDelegation } from './signing'
import { buildHandleOpsCall, signUserOpWithWallet, type Submitter } from './user-operation'
import { buildApproveCall, buildDeployCall, deriveVotingAccount } from './voting-account'

const CHAIN = 13579
/** `apps/quest/deployments/13579.json`: the enforcer with the delegate link (ADR 0039) and the collection. */
const CONFIG: QuestVoteEnforcerConfig = {
  chainId: CHAIN,
  multivault: '0xF76d6976DeBFbB012ebc53e925BC4AEFCaA7C6c6',
  enforcer: '0xEF4bf8cD70729BD1121011D25b58830fD52328C6',
  collectionId: '0xae2a10b4b578a90f843ca9b13ec2d6ee5471e0d67d9290852717e60ecab68659',
  bestOfId: `0x${'b0'.repeat(32)}`,
  startsOnId: `0x${'51'.repeat(32)}`,
  endsOnId: `0x${'e0'.repeat(32)}`,
}

// Throwaway keys, used only to sign offline in this test.
const OWNER_KEY = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d')
const OWNER = OWNER_KEY.address
const KEY = createManagerKey()

const walletClient = createWalletClient({
  account: OWNER_KEY,
  transport: custom({
    request: async () => {
      throw new Error('signing is local: no request reaches the network')
    },
  }),
})

function memoryStorage(): KeyStorage {
  const map = new Map<string, string>()
  return {
    get: async (id) => map.get(id) ?? null,
    set: async (id, value) => void map.set(id, value),
    delete: async (id) => void map.delete(id),
  }
}

/** What the chain holds for the test wallet. */
type Chain = {
  code?: Address[]
  balances?: [Address, bigint][]
  /** The wallet's latest approval of its voting account (MultiVault type), if any. */
  approval?: number
  signers?: Address[]
  disabled?: Hex[]
}

function clientOf(chain: Chain) {
  const has = (list: Address[] | undefined, addr: Address) => (list ?? []).some((a) => isAddressEqual(a, addr))
  const readContract = vi.fn(async ({ functionName, args }: { functionName: string; args?: readonly unknown[] }) => {
    // the arguments are the ones each read encodes: an address, then a hash
    if (functionName === 'isSigner') return has(chain.signers, args?.[0] as Address) // isSigner(address): its arg is an address
    if (functionName === 'disabledDelegations') return (chain.disabled ?? []).includes(args?.[0] as Hex) // disabledDelegations(bytes32): its arg is a delegation hash
    if (functionName === 'getNonce') return 0n
    throw new Error(`unexpected read ${functionName}`)
  })
  const client = {
    getCode: vi.fn(async ({ address }: { address: Address }) => (has(chain.code, address) ? '0x6080' : undefined)),
    getBalance: vi.fn(
      async ({ address }: { address: Address }) => chain.balances?.find(([a]) => isAddressEqual(a, address))?.[1] ?? 0n,
    ),
    getLogs: vi.fn(async () =>
      chain.approval === undefined ? [] : [{ blockNumber: 1n, logIndex: 0, args: { approvalType: chain.approval } }],
    ),
    readContract,
    verifyTypedData: vi.fn(verifyTypedData),
  }
  // the setup reads only these: code, balances, approval logs, contract views and the link's signature
  return { client: client as unknown as PublicClient, readContract }
}

const readerOf = (links: SignedDelegation[]): ManagerLinkReader => ({ managerLinksOf: vi.fn(async () => links) })

async function addresses() {
  const va = await deriveVotingAccount(CHAIN, OWNER)
  const dm = await deriveDelegationManager(CHAIN, OWNER, 1)
  return { va: va.address, dm }
}

async function signedLink(): Promise<SignedDelegation> {
  const { dm } = await addresses()
  const link = await buildManagerLink({ config: CONFIG, wallet: OWNER, capPerQuest: parseEther('1'), manager: dm, salt: '0x01' })
  return signManagerLink(walletClient, link, CHAIN)
}

async function stateOf(chain: Chain, { key = false, links = [] as SignedDelegation[] } = {}) { // typed default for an empty array
  const keys = memoryStorage()
  if (key) await saveManagerKey(CHAIN, OWNER, KEY, keys)
  const { client } = clientOf(chain)
  return readSetupState({ config: CONFIG, client, keys, links: readerOf(links), fromBlock: 0n }, OWNER)
}

/** Everything done: the chain a finished setup leaves. */
async function doneChain(): Promise<Chain> {
  const { va, dm } = await addresses()
  return {
    code: [va, dm.address],
    balances: [
      [va, parseEther('0.1')],
      [KEY.address, parseEther('0.03')],
    ],
    approval: 1,
    signers: [OWNER, KEY.address],
  }
}

const ids = (steps: readonly SetupPlanStep[]) => steps.map((s) => [s.id, s.signer])

async function freshState(): Promise<SetupState> {
  return stateOf({})
}

describe('readSetupState', () => {
  it('finds nothing done for a fresh wallet', async () => {
    const { va, dm } = await addresses()
    expect(await freshState()).toEqual({
      wallet: OWNER,
      votingAccount: va,
      manager: dm,
      votingAccountDeployed: false,
      depositApproved: false,
      budget: 0n,
      managerDeployed: false,
      walletIsManagerSigner: false,
      key: null,
      keyIsManagerSigner: false,
      keyFloat: 0n,
      managerLink: 'missing',
    })
  })

  it('reads a half-done setup: account funded, manager deployed, key kept but not added', async () => {
    const { va, dm } = await addresses()
    const state = await stateOf(
      { code: [va, dm.address], balances: [[va, parseEther('0.1')]], approval: 1, signers: [OWNER] },
      { key: true },
    )
    expect(state).toMatchObject({
      votingAccountDeployed: true,
      depositApproved: true,
      budget: parseEther('0.1'),
      managerDeployed: true,
      walletIsManagerSigner: true,
      key: KEY.address,
      keyIsManagerSigner: false,
      keyFloat: 0n,
      managerLink: 'missing',
    })
  })

  it('reads a finished setup, the live manager link included', async () => {
    const state = await stateOf(await doneChain(), { key: true, links: [await signedLink()] })
    expect(state).toMatchObject({
      votingAccountDeployed: true,
      depositApproved: true,
      managerDeployed: true,
      walletIsManagerSigner: true,
      key: KEY.address,
      keyIsManagerSigner: true,
      keyFloat: parseEther('0.03'),
      managerLink: 'live',
    })
  })

  it('does not count an approval for both deposit and redemption (ADR 0012)', async () => {
    const { va } = await addresses()
    expect((await stateOf({ code: [va], approval: 3 })).depositApproved).toBe(false)
  })

  it('reports a disabled manager link as missing', async () => {
    const link = await signedLink()
    const state = await stateOf({ ...(await doneChain()), disabled: [link.hash] }, { key: true, links: [link] })
    expect(state.managerLink).toBe('missing')
  })
})

describe('planSetup', () => {
  it('uses both popup savers by default, confirmed on the fork (ADR 0056)', () => {
    expect(DEFAULT_SETUP_OPTIONS).toEqual({ floatFirst: true, deployByInitCode: true })
  })

  it('plans every part for a fresh wallet, in the plan’s order, without the savers', async () => {
    const plan = planSetup(await freshState(), { floatFirst: false, deployByInitCode: false })
    expect(plan.kind).toBe('steps')
    if (plan.kind !== 'steps') return
    expect(ids(plan.steps)).toEqual([
      ['deploy-voting-account', 'wallet-tx'],
      ['approve-deposit', 'wallet-tx'],
      ['fund-budget', 'wallet-tx'],
      ['create-key', 'key'],
      ['deploy-manager', 'wallet-tx'],
      ['sign-add-signer', 'wallet-signature'],
      ['submit-add-signer', 'wallet-tx'],
      ['send-float', 'wallet-tx'],
      ['sign-manager-link', 'wallet-signature'],
    ])
  })

  it('sends the float first and lets the key submit addSigner (ADR 0045, change 1)', async () => {
    const plan = planSetup(await freshState(), { floatFirst: true, deployByInitCode: false })
    if (plan.kind !== 'steps') throw new Error('expected steps')
    expect(ids(plan.steps)).toEqual([
      ['deploy-voting-account', 'wallet-tx'],
      ['approve-deposit', 'wallet-tx'],
      ['fund-budget', 'wallet-tx'],
      ['create-key', 'key'],
      ['deploy-manager', 'wallet-tx'],
      ['send-float', 'wallet-tx'],
      ['sign-add-signer', 'wallet-signature'],
      ['submit-add-signer', 'key'],
      ['sign-manager-link', 'wallet-signature'],
    ])
  })

  it('deploys the manager through the addSigner operation’s initCode (ADR 0045, change 2)', async () => {
    const plan = planSetup(await freshState(), { floatFirst: true, deployByInitCode: true })
    if (plan.kind !== 'steps') throw new Error('expected steps')
    expect(plan.steps.map((s) => s.id)).not.toContain('deploy-manager')
    expect(plan.steps.find((s) => s.id === 'sign-add-signer')).toEqual({
      id: 'sign-add-signer',
      signer: 'wallet-signature',
      withInitCode: true,
    })
  })

  it('resumes a half-done setup where it stopped', async () => {
    const { va, dm } = await addresses()
    const state = await stateOf(
      { code: [va, dm.address], balances: [[va, parseEther('0.1')]], approval: 1, signers: [OWNER] },
      { key: true },
    )
    const plan = planSetup(state, { floatFirst: true, deployByInitCode: true })
    if (plan.kind !== 'steps') throw new Error('expected steps')
    expect(plan.steps).toEqual([
      { id: 'send-float', signer: 'wallet-tx' },
      // the manager exists already: no initCode
      { id: 'sign-add-signer', signer: 'wallet-signature', withInitCode: false },
      { id: 'submit-add-signer', signer: 'key' },
      { id: 'sign-manager-link', signer: 'wallet-signature' },
    ])
  })

  it('plans nothing once the setup is done', async () => {
    const state = await stateOf(await doneChain(), { key: true, links: [await signedLink()] })
    expect(planSetup(state, { floatFirst: true, deployByInitCode: true })).toEqual({ kind: 'steps', steps: [] })
  })

  it('adds a new browser’s key to a finished setup', async () => {
    const state = await stateOf({ ...(await doneChain()), signers: [OWNER, createManagerKey().address] }, {
      links: [await signedLink()],
    })
    const plan = planSetup(state)
    if (plan.kind !== 'steps') throw new Error('expected steps')
    // Float first by default (ADR 0056): the new key pays for its own addSigner.
    expect(plan.steps.map((s) => s.id)).toEqual(['create-key', 'send-float', 'sign-add-signer', 'submit-add-signer'])
  })

  it('stops when the wallet no longer signs for its manager: recovery, not setup', async () => {
    const state = await stateOf({ ...(await doneChain()), signers: [KEY.address] }, { key: true })
    expect(planSetup(state)).toEqual({ kind: 'blocked', reason: 'manager-taken-over' })
  })

  it('stops when two manager links are live', async () => {
    const state: SetupState = { ...(await freshState()), managerLink: 'ambiguous' }
    expect(planSetup(state)).toEqual({ kind: 'blocked', reason: 'ambiguous-manager-link' })
  })
})

describe('popupCount', () => {
  const cases: [boolean, boolean, number][] = [
    [false, false, 8],
    [true, false, 7],
    [false, true, 7],
    [true, true, 6],
  ]
  it.each(cases)('counts the wallet popups of a fresh setup (floatFirst %s, deployByInitCode %s): %i', async (floatFirst, deployByInitCode, n) => {
    const plan = planSetup(await freshState(), { floatFirst, deployByInitCode })
    if (plan.kind !== 'steps') throw new Error('expected steps')
    expect(popupCount(plan.steps)).toBe(n)
  })
})

describe('buildSetupCall', () => {
  it('deploys and approves the voting account as voting-account.ts does', async () => {
    const state = await freshState()
    const va = await deriveVotingAccount(CHAIN, OWNER)
    const amounts = { budget: 1n, float: 1n }
    expect(await buildSetupCall(CONFIG, state, 'deploy-voting-account', amounts)).toEqual(buildDeployCall(va))
    expect(await buildSetupCall(CONFIG, state, 'approve-deposit', amounts)).toEqual(buildApproveCall(CONFIG.multivault, va.address))
  })

  it('funds the budget and the float with the amounts the user typed', async () => {
    const state: SetupState = { ...(await freshState()), key: KEY.address }
    const amounts = { budget: 123_456n, float: 7_890n }
    expect(await buildSetupCall(CONFIG, state, 'fund-budget', amounts)).toEqual({ to: state.votingAccount, value: 123_456n })
    expect(await buildSetupCall(CONFIG, state, 'send-float', amounts)).toEqual({ to: KEY.address, value: 7_890n })
  })

  it('deploys the manager through the SimpleFactory', async () => {
    const state = await freshState()
    expect(await buildSetupCall(CONFIG, state, 'deploy-manager', { budget: 1n, float: 1n })).toEqual(
      buildDeployManagerCall(state.manager),
    )
  })

  it('refuses a zero amount', async () => {
    const state: SetupState = { ...(await freshState()), key: KEY.address }
    await expect(buildSetupCall(CONFIG, state, 'fund-budget', { budget: 0n, float: 1n })).rejects.toThrow(/positive/)
    await expect(buildSetupCall(CONFIG, state, 'send-float', { budget: 1n, float: 0n })).rejects.toThrow(/positive/)
  })

  it('refuses the float before a key exists', async () => {
    await expect(buildSetupCall(CONFIG, await freshState(), 'send-float', { budget: 1n, float: 1n })).rejects.toThrow(/key/)
  })
})

describe('createAndKeepManagerKey', () => {
  it('keeps a new key for the wallet in this browser', async () => {
    const keys = memoryStorage()
    const key = await createAndKeepManagerKey(CHAIN, OWNER, keys)
    expect(await loadManagerKey(CHAIN, OWNER, keys)).toEqual(key)
  })
})

describe('the addSigner user operation', () => {
  it('adds the key on the existing manager, its nonce read from the manager', async () => {
    const { dm } = await addresses()
    const { client, readContract } = clientOf({})
    const op = await buildAddSignerUserOp(client, { chainId: CHAIN, manager: dm, key: KEY.address, withInitCode: false })
    expect(op.sender).toBe(dm.address)
    expect(op.callData).toBe(addSignerCallData(KEY.address))
    expect(op.initCode).toBe('0x')
    expect(readContract).toHaveBeenCalledWith(expect.objectContaining({ address: dm.address, functionName: 'getNonce' }))
  })

  it('carries the manager’s initCode: the SimpleFactory, then its deploy calldata', async () => {
    const { dm } = await addresses()
    const { client, readContract } = clientOf({})
    const op = await buildAddSignerUserOp(client, { chainId: CHAIN, manager: dm, key: KEY.address, withInitCode: true })
    expect(op.sender).toBe(dm.address)
    expect(op.callData).toBe(addSignerCallData(KEY.address))
    expect(op.initCode).toBe(concatHex([FRAMEWORK.simpleFactory, buildDeployManagerCall(dm).data]))
    expect(readContract).toHaveBeenCalledWith(
      expect.objectContaining({ address: FRAMEWORK.entryPoint, functionName: 'getNonce', args: [dm.address, 0n] }),
    )
  })

  it('is signed by the wallet on the MultiSigDeleGator domain', async () => {
    const { dm } = await addresses()
    const { client } = clientOf({})
    const op = await buildAddSignerUserOp(client, { chainId: CHAIN, manager: dm, key: KEY.address, withInitCode: true })
    const signed = await signAddSignerUserOp(walletClient, op, CHAIN)
    const expected = await signUserOpWithWallet(walletClient, op, { chainId: CHAIN, accountName: 'MultiSigDeleGator' })
    expect(signed.signature).toBe(expected.signature)
  })

  it('is submitted as signed, by the submitter given', async () => {
    const { dm } = await addresses()
    const { client } = clientOf({})
    const op = await buildAddSignerUserOp(client, { chainId: CHAIN, manager: dm, key: KEY.address, withInitCode: false })
    const signed = await signAddSignerUserOp(walletClient, op, CHAIN)
    const send = vi.fn(async () => ({
      hash: '0xabc' as Hex,
      // a reverted handleOps: the outcome needs no log
      receipt: { status: 'reverted', logs: [] } as unknown as TransactionReceipt,
    }))
    const submitter: Submitter = { address: KEY.address, send }
    const result = await submitAddSigner({ chainId: CHAIN, op: signed, submitter })
    expect(send).toHaveBeenCalledWith(buildHandleOpsCall(signed, KEY.address))
    expect(result).toMatchObject({ ok: false, hash: '0xabc' })
  })
})
