// @vitest-environment node
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { getDelegationHashOffchain } from '@metamask/smart-accounts-kit/utils'
import {
  createWalletClient,
  custom,
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  hashTypedData,
  isAddressEqual,
  parseEther,
  recoverAddress,
  verifyTypedData,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
} from 'viem'
import { entryPoint07Abi } from 'viem/account-abstraction'
import { privateKeyToAccount } from 'viem/accounts'
import { describe, expect, it, vi } from 'vitest'

import type { ManagerLinkReader } from './active-manager'
import { addSignerCallData, deriveDelegationManager, multiSigDeleGatorAbi, replaceSignerCallData } from './delegation-manager'
import { buildDelegation, buildRelay, expiryOf } from './delegations'
import { FRAMEWORK } from './framework'
import { createManagerKey, signDelegationWithKey, type ManagerKey } from './manager-key'
import { loadManagerKey, loadPendingManagerKey, saveManagerKey, savePendingManagerKey, type KeyStorage } from './manager-key-store'
import { buildManagerLink, delegateLinkOf, signManagerLink } from './manager-link'
import {
  buildKeyReplacementUserOp,
  detectRecovery,
  KEY_REPLACEMENT_GAS,
  planKeyReplacement,
  planResign,
  prepareNewKey,
  recoverKey,
  runResign,
  type RecoverableState,
} from './manager-recovery'
import type { QuestVoteEnforcerConfig } from './quest-vote-enforcer'
import { delegationTypedData, type SignedDelegation } from './signing'
import { signUserOpWithWallet, userOpHash, type PackedUserOp, type Submitter } from './user-operation'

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
const DELEGATE = privateKeyToAccount('0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a').address
const OLD_KEY = createManagerKey()
const NEW_KEY = createManagerKey()
const ERC1271_MAGIC = '0x1626ba7e'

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

/** What the chain holds. */
type ChainState = {
  code?: Address[]
  signers?: Address[]
  disabled?: Hex[]
  balances?: [Address, bigint][]
  /** Unix seconds of the latest block. */
  now?: bigint
}

const has = (list: Address[] | undefined, addr: Address) => (list ?? []).some((a) => isAddressEqual(a, addr))

/**
 * The DMs at the network boundary: `isValidSignature` answers as a threshold-1
 * MultiSigDeleGator does, recovering the raw digest's signer against its signers.
 */
function clientOf(chain: ChainState) {
  const readContract = vi.fn(async ({ functionName, args }: { functionName: string; args?: readonly unknown[] }) => {
    // the arguments are the ones each read encodes: an address, a hash, a signature
    if (functionName === 'isSigner') return has(chain.signers, args?.[0] as Address)
    if (functionName === 'disabledDelegations') return (chain.disabled ?? []).includes(args?.[0] as Hex)
    if (functionName === 'getNonce') return 3n
    if (functionName === 'isValidSignature') {
      // a signature as the hook hands it in, hex bytes
      const signer = await recoverAddress({ hash: args?.[0] as Hex, signature: args?.[1] as Hex })
      return has(chain.signers, signer) ? ERC1271_MAGIC : '0xffffffff'
    }
    throw new Error(`unexpected read ${functionName}`)
  })
  const client = {
    getCode: vi.fn(async ({ address }: { address: Address }) => (has(chain.code, address) ? '0x6080' : undefined)),
    getBalance: vi.fn(
      async ({ address }: { address: Address }) => chain.balances?.find(([a]) => isAddressEqual(a, address))?.[1] ?? 0n,
    ),
    estimateFeesPerGas: vi.fn(async () => ({ maxFeePerGas: 1_000_000_000n, maxPriorityFeePerGas: 0n })),
    getBlock: vi.fn(async () => ({ timestamp: chain.now ?? 1_800_000_000n })),
    readContract,
    verifyTypedData: vi.fn(verifyTypedData),
  }
  // the recovery reads only these: code, balances, fees, the latest block, contract views and the link's signature
  return { client: client as unknown as PublicClient, readContract }
}

const readerOf = (links: SignedDelegation[]): ManagerLinkReader => ({ managerLinksOf: vi.fn(async () => links) })

const dmOf = () => deriveDelegationManager(CHAIN, OWNER, 1)

async function signedLink(salt: Hex = '0x01'): Promise<SignedDelegation> {
  const link = await buildManagerLink({ config: CONFIG, wallet: OWNER, capPerQuest: parseEther('1'), manager: await dmOf(), salt })
  return signManagerLink(walletClient, link, CHAIN)
}

async function detect(
  chain: ChainState,
  { key, pending, links, lostKey }: { key?: ManagerKey; pending?: ManagerKey; links?: SignedDelegation[]; lostKey?: Address } = {},
) {
  const keys = memoryStorage()
  if (key) await saveManagerKey(CHAIN, OWNER, key, keys)
  if (pending) await savePendingManagerKey(CHAIN, OWNER, pending, keys)
  const { client } = clientOf(chain)
  return detectRecovery({ config: CONFIG, client, keys, links: readerOf(links ?? [await signedLink()]) }, OWNER, { lostKey })
}

describe('detectRecovery', () => {
  it('is healthy when the stored key signs for the DM', async () => {
    const dm = await dmOf()
    expect(await detect({ code: [dm.address], signers: [OWNER, OLD_KEY.address] }, { key: OLD_KEY })).toEqual({
      kind: 'healthy',
      manager: dm,
      key: OLD_KEY.address,
    })
  })

  it('finds no key in this browser while the wallet still signs', async () => {
    const dm = await dmOf()
    expect(await detect({ code: [dm.address], signers: [OWNER, OLD_KEY.address] })).toEqual({
      kind: 'no-key',
      manager: dm,
      lostKey: null,
    })
  })

  it('reads whether a lost key the user named is still a signer', async () => {
    const dm = await dmOf()
    expect(await detect({ code: [dm.address], signers: [OWNER, OLD_KEY.address] }, { lostKey: OLD_KEY.address })).toMatchObject({
      kind: 'no-key',
      lostKey: { address: OLD_KEY.address, isSigner: true },
    })
    expect(await detect({ code: [dm.address], signers: [OWNER] }, { lostKey: OLD_KEY.address })).toMatchObject({
      kind: 'no-key',
      lostKey: { address: OLD_KEY.address, isSigner: false },
    })
  })

  it('finds a stored key the DM does not count a signer', async () => {
    const dm = await dmOf()
    expect(await detect({ code: [dm.address], signers: [OWNER] }, { key: OLD_KEY, lostKey: NEW_KEY.address })).toEqual({
      kind: 'key-not-signer',
      manager: dm,
      lostKey: { address: OLD_KEY.address, isSigner: false },
    })
  })

  it('finds a pending key already a signer, from a recovery whose promotion did not run', async () => {
    const dm = await dmOf()
    expect(await detect({ code: [dm.address], signers: [OWNER, NEW_KEY.address] }, { key: OLD_KEY, pending: NEW_KEY })).toEqual({
      kind: 'pending-key-signer',
      manager: dm,
      key: NEW_KEY,
    })
    expect(await detect({ code: [dm.address], signers: [OWNER, NEW_KEY.address] }, { pending: NEW_KEY })).toMatchObject({
      kind: 'pending-key-signer',
    })
  })

  it('ignores a pending key that is not a signer yet', async () => {
    const dm = await dmOf()
    expect(await detect({ code: [dm.address], signers: [OWNER] }, { key: OLD_KEY, pending: NEW_KEY })).toMatchObject({
      kind: 'key-not-signer',
    })
  })

  it('reports a DM whose wallet is no longer a signer as taken over', async () => {
    const dm = await dmOf()
    expect(await detect({ code: [dm.address], signers: [OLD_KEY.address] }, { key: OLD_KEY })).toEqual({
      kind: 'taken-over',
      manager: dm,
    })
  })

  it('leaves a wallet with no live manager link, or no DM, to the setup', async () => {
    const dm = await dmOf()
    expect(await detect({ code: [dm.address], signers: [OWNER] }, { links: [] })).toEqual({ kind: 'not-set-up', manager: dm })
    expect(await detect({}, {})).toEqual({ kind: 'not-set-up', manager: dm })
  })

  it('picks no DM between two live manager links', async () => {
    const dm = await dmOf()
    const links = [await signedLink('0x01'), await signedLink('0x02')]
    expect(await detect({ code: [dm.address], signers: [OWNER] }, { links })).toEqual({ kind: 'ambiguous-manager-link' })
  })
})

async function noKeyState(lostKey: RecoverableState['lostKey']): Promise<RecoverableState> {
  return { kind: 'no-key', manager: await dmOf(), lostKey }
}

describe('planKeyReplacement', () => {
  it('replaces the old key when it is known and still a signer', async () => {
    const plan = planKeyReplacement(await noKeyState({ address: OLD_KEY.address, isSigner: true }), NEW_KEY.address)
    expect(plan).toEqual({ kind: 'replace-signer', callData: replaceSignerCallData(OLD_KEY.address, NEW_KEY.address) })
  })

  it('adds the new key when the old one is unknown or no longer a signer', async () => {
    const added = { kind: 'add-signer', callData: addSignerCallData(NEW_KEY.address) }
    expect(planKeyReplacement(await noKeyState(null), NEW_KEY.address)).toEqual(added)
    expect(planKeyReplacement(await noKeyState({ address: OLD_KEY.address, isSigner: false }), NEW_KEY.address)).toEqual(added)
    const notSigner: RecoverableState = { kind: 'key-not-signer', manager: await dmOf(), lostKey: { address: OLD_KEY.address, isSigner: false } }
    expect(planKeyReplacement(notSigner, NEW_KEY.address)).toEqual(added)
  })

  it('refuses the lost key as the new one', async () => {
    const state = await noKeyState({ address: OLD_KEY.address, isSigner: true })
    expect(() => planKeyReplacement(state, OLD_KEY.address)).toThrow(/lost/)
  })

  it('is the DM’s own user operation, with no initCode', async () => {
    const dm = await dmOf()
    const { client } = clientOf({})
    const replacement = planKeyReplacement(await noKeyState(null), NEW_KEY.address)
    const op = await buildKeyReplacementUserOp(client, { chainId: CHAIN, manager: dm, replacement })
    expect(op).toMatchObject({ sender: dm.address, nonce: 3n, initCode: '0x', callData: replacement.callData })
  })
})

/** A `handleOps` receipt whose operation succeeded or not, as the EntryPoint logs it. */
function receiptFor(op: PackedUserOp, success: boolean): TransactionReceipt {
  const args = {
    userOpHash: userOpHash(CHAIN, op),
    sender: op.sender,
    paymaster: zeroAddress,
    nonce: op.nonce,
    success,
    actualGasCost: 0n,
    actualGasUsed: 100_000n,
  }
  const topics = encodeEventTopics({ abi: entryPoint07Abi, eventName: 'UserOperationEvent', args })
  const data = encodeAbiParameters(
    [{ type: 'uint256' }, { type: 'bool' }, { type: 'uint256' }, { type: 'uint256' }],
    [args.nonce, success, args.actualGasCost, args.actualGasUsed],
  )
  // the outcome reads status and the EntryPoint's logs (address, topics, data)
  return { status: 'success', logs: [{ address: FRAMEWORK.entryPoint, topics, data }] } as unknown as TransactionReceipt
}

type Sent = { to: Address; data: Hex }

function submitterOf(address: Address, success: boolean) {
  const sent: Sent[] = []
  const submitter: Submitter = {
    address,
    send: vi.fn(async (call) => {
      sent.push(call)
      const { args } = decodeFunctionData({ abi: entryPoint07Abi, data: call.data })
      // handleOps(ops, beneficiary): the first op is the one sent
      const [ops] = args as readonly [readonly PackedUserOp[], Address]
      return { hash: '0xfeed' as Hex, receipt: receiptFor(ops[0], success) }
    }),
  }
  return { submitter, sent }
}

async function recover(
  { success = true, submitterAddress = OWNER, float = 0n, keys = memoryStorage(), pending = true } = {},
  state?: RecoverableState,
) {
  const dm = await dmOf()
  if (pending) await savePendingManagerKey(CHAIN, OWNER, NEW_KEY, keys)
  const { client } = clientOf({ code: [dm.address], signers: [OWNER, OLD_KEY.address], balances: [[NEW_KEY.address, float]] })
  const { submitter, sent } = submitterOf(submitterAddress, success)
  const result = await recoverKey({
    ctx: { config: CONFIG, keys },
    client,
    wallet: walletClient,
    state: state ?? (await noKeyState({ address: OLD_KEY.address, isSigner: true })),
    newKey: NEW_KEY,
    submitter,
  })
  return { result, sent, keys, dm }
}

describe('recoverKey', () => {
  it('sends the wallet-signed replaceSigner operation to the EntryPoint and keeps the new key', async () => {
    const { result, sent, keys, dm } = await recover()
    expect(result).toEqual({ ok: true, hash: '0xfeed' })
    expect(sent).toHaveLength(1)
    expect(isAddressEqual(sent[0].to, FRAMEWORK.entryPoint)).toBe(true)
    const [[op], beneficiary] = decodeFunctionData({ abi: entryPoint07Abi, data: sent[0].data }).args as readonly [
      readonly PackedUserOp[],
      Address,
    ] // handleOps(ops, beneficiary)
    expect(beneficiary).toBe(OWNER)
    expect(op.sender).toBe(dm.address)
    expect(op.callData).toBe(replaceSignerCallData(OLD_KEY.address, NEW_KEY.address))
    // the wallet signs on the MultiSigDeleGator domain of the DM
    const expected = await signUserOpWithWallet(walletClient, { ...op, signature: '0x' }, { chainId: CHAIN, accountName: 'MultiSigDeleGator' })
    expect(op.signature).toBe(expected.signature)
    expect(await loadManagerKey(CHAIN, OWNER, keys)).toEqual(NEW_KEY)
    expect(await loadPendingManagerKey(CHAIN, OWNER, keys)).toBeNull()
  })

  it('promotes nothing when the operation fails: the old key stays in use, the new one stays pending', async () => {
    const keys = memoryStorage()
    await saveManagerKey(CHAIN, OWNER, OLD_KEY, keys)
    const { result } = await recover({ success: false, keys })
    expect(result).toMatchObject({ ok: false })
    expect(await loadManagerKey(CHAIN, OWNER, keys)).toEqual(OLD_KEY)
    expect(await loadPendingManagerKey(CHAIN, OWNER, keys)).toEqual(NEW_KEY)
  })

  it('refuses a new key that is not the pending one, before anything is signed or sent', async () => {
    const { result, sent } = await recover({ pending: false })
    expect(result).toMatchObject({ ok: false, reason: 'key-not-pending' })
    expect(sent).toHaveLength(0)
  })

  it('leaves the key pending when the operation landed but the promotion failed', async () => {
    const base = memoryStorage()
    // the pending slot writes; the key in use cannot be written
    const keys: KeyStorage = { ...base, set: async (id, value) => (id.startsWith('pending:') ? base.set(id, value) : Promise.reject(new Error('quota'))) }
    const { result } = await recover({ keys })
    expect(result).toMatchObject({ ok: false, reason: 'key-not-saved', hash: '0xfeed', key: NEW_KEY })
    expect(await loadPendingManagerKey(CHAIN, OWNER, keys)).toEqual(NEW_KEY)
    expect(await loadManagerKey(CHAIN, OWNER, keys)).toBeNull()
  })

  it('lets the new key submit once its float covers the gas', async () => {
    const { result, sent } = await recover({ submitterAddress: NEW_KEY.address, float: KEY_REPLACEMENT_GAS * 1_000_000_000n })
    expect(result).toEqual({ ok: true, hash: '0xfeed' })
    expect(sent).toHaveLength(1)
  })

  it('refuses a key submitter short of float before the wallet signs', async () => {
    const keys = memoryStorage()
    const { result, sent } = await recover({ submitterAddress: NEW_KEY.address, float: 1n, keys })
    expect(result).toMatchObject({ ok: false, reason: 'float-too-low' })
    expect(sent).toHaveLength(0)
    expect(await loadManagerKey(CHAIN, OWNER, keys)).toBeNull()
  })

  it('creates the new key in the pending slot, and resumes with it after an interruption', async () => {
    const keys = memoryStorage()
    await saveManagerKey(CHAIN, OWNER, OLD_KEY, keys)
    const key = await prepareNewKey(CHAIN, OWNER, keys)
    expect(await loadPendingManagerKey(CHAIN, OWNER, keys)).toEqual(key)
    expect(await loadManagerKey(CHAIN, OWNER, keys)).toEqual(OLD_KEY)
    expect(await prepareNewKey(CHAIN, OWNER, keys)).toEqual(key)
  })

  it('adds the key when the old one is unknown', async () => {
    const { sent } = await recover({}, await noKeyState(null))
    const [[op]] = decodeFunctionData({ abi: entryPoint07Abi, data: sent[0].data }).args as readonly [readonly PackedUserOp[], Address] // handleOps(ops, beneficiary)
    expect(decodeFunctionData({ abi: multiSigDeleGatorAbi, data: op.callData })).toEqual({
      functionName: 'addSigner',
      args: [NEW_KEY.address],
    })
  })
})

/** A delegation from the owner's DM, signed by `key` (the old browser key). */
async function dmDelegation(key: ManagerKey, { expiresAt }: { expiresAt?: bigint } = {}): Promise<SignedDelegation> {
  const delegateDm = await deriveDelegationManager(CHAIN, DELEGATE, 1)
  const delegation = buildDelegation({
    config: CONFIG,
    managerLink: await signedLink(),
    delegateManager: delegateDm.address,
    delegateLink: null,
    domainId: CONFIG.collectionId,
    capPerQuest: parseEther('0.5'),
    expiresAt,
  })
  return signDelegationWithKey(key, delegation, CHAIN)
}

/** A relay the owner's DM gives of a voice another DM delegated to it. */
async function dmRelay(key: ManagerKey): Promise<SignedDelegation> {
  const dm = await dmOf()
  const parent = { ...(await dmDelegation(createManagerKey())), delegate: dm.address, delegator: (await deriveDelegationManager(CHAIN, DELEGATE, 1)).address }
  const nextDm = await deriveDelegationManager(CHAIN, '0x00000000000000000000000000000000000000aa', 1)
  const relay = buildRelay({ config: CONFIG, parent, carrierManager: dm.address, nextManager: nextDm.address, delegateLink: null })
  return signDelegationWithKey(key, relay, CHAIN)
}

describe('planResign and runResign', () => {
  const resignCtx = (chain: ChainState) => ({ config: CONFIG, client: clientOf(chain).client })

  it('copies each void delegation and relay whole, salt included: same hash, a new signature by the new key', async () => {
    const dm = await dmOf()
    const delegation = await dmDelegation(OLD_KEY, { expiresAt: 1_900_000_000n })
    const relay = await dmRelay(OLD_KEY)
    // the old key is gone: only the wallet and the new key sign
    const plan = await planResign(resignCtx({ signers: [OWNER, NEW_KEY.address] }), { manager: dm.address, signed: [delegation, relay] })
    expect(plan.skipped).toEqual([])
    expect(plan.replacements.map((r) => r.old)).toEqual([delegation, relay])
    for (const { old, unsigned } of plan.replacements) {
      expect(unsigned.delegate).toBe(old.delegate)
      expect(unsigned.delegator).toBe(old.delegator)
      expect(unsigned.authority).toBe(old.authority)
      expect(unsigned.caveats).toEqual(old.caveats)
      expect(expiryOf(unsigned)).toBe(expiryOf(old))
      expect(unsigned.salt).toBe(old.salt)
      expect(unsigned.signature).toBe('0x')
      expect(getDelegationHashOffchain(unsigned)).toBe(old.hash)
    }

    const resigned = await runResign(NEW_KEY, CHAIN, plan)
    for (const [i, signed] of resigned.entries()) {
      const digest = hashTypedData(delegationTypedData(plan.replacements[i].unsigned, CHAIN))
      expect(await recoverAddress({ hash: digest, signature: signed.signature })).toBe(NEW_KEY.address)
      expect(signed.hash).toBe(plan.replacements[i].old.hash)
      expect(signed.signature).not.toBe(plan.replacements[i].old.signature)
    }
  })

  it('skips the ones it should not re-sign: another delegator, expired, disabled, still valid', async () => {
    const dm = await dmOf()
    const other = { ...(await dmDelegation(OLD_KEY)), delegator: DELEGATE }
    const expired = await dmDelegation(OLD_KEY, { expiresAt: 1_700_000_000n })
    const disabled = await dmDelegation(OLD_KEY)
    const stillValid = await dmDelegation(NEW_KEY)
    const plan = await planResign(
      resignCtx({ signers: [OWNER, NEW_KEY.address], disabled: [getDelegationHashOffchain(disabled)], now: 1_800_000_000n }),
      { manager: dm.address, signed: [other, expired, disabled, stillValid] },
    )
    expect(plan.replacements).toEqual([])
    expect(plan.skipped.map((s) => s.reason)).toEqual(['other-delegator', 'expired', 'disabled', 'still-valid'])
    expect(plan.skipped[2].hash).toBe(getDelegationHashOffchain(disabled))
  })

  it('reads the hash from the delegation, not from its hash field', async () => {
    const dm = await dmOf()
    const real = await dmDelegation(OLD_KEY)
    const lying = { ...real, hash: `0x${'00'.repeat(32)}` as Hex } // a hex literal of 32 bytes
    const plan = await planResign(resignCtx({ signers: [OWNER], disabled: [getDelegationHashOffchain(real)] }), {
      manager: dm.address,
      signed: [lying],
    })
    expect(plan.skipped).toEqual([{ hash: getDelegationHashOffchain(real), reason: 'disabled' }])
  })
})

describe('the manager link is kept', () => {
  it('names no manager-link builder and no DelegationManager write', () => {
    const source = readFileSync(fileURLToPath(new URL('./manager-recovery.ts', import.meta.url)), 'utf8')
    const code = source.replace(/\/\*\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    for (const name of ['buildManagerLink', 'signManagerLink', 'revokeManagerLink', 'disableDelegation', 'enableDelegation', 'signDelegation(']) {
      expect(code).not.toContain(name)
    }
  })

  it('sends one transaction, to the EntryPoint, whose operation only changes the DM’s signers', async () => {
    const link = await signedLink()
    expect((await delegateLinkOf(CONFIG, OWNER, link)).ok).toBe(true)
    const { sent } = await recover()
    expect(sent.every((call) => isAddressEqual(call.to, FRAMEWORK.entryPoint))).toBe(true)
    const [[op]] = decodeFunctionData({ abi: entryPoint07Abi, data: sent[0].data }).args as readonly [readonly PackedUserOp[], Address] // handleOps(ops, beneficiary)
    expect(['addSigner', 'replaceSigner']).toContain(decodeFunctionData({ abi: multiSigDeleGatorAbi, data: op.callData }).functionName)
  })
})
