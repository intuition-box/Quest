import { concatHex, type Account, type Address, type Chain, type PublicClient, type Transport, type WalletClient } from 'viem'

import { activeManager, type ManagerLinkReader } from './active-manager'
import { addSignerCallData, buildDeployManagerCall, readManagerState, type DelegationManager } from './delegation-manager'
import { FRAMEWORK } from './framework'
import { createManagerKey, type ManagerKey } from './manager-key'
import { loadManagerKey, saveManagerKey, type KeyStorage } from './manager-key-store'
import type { QuestVoteEnforcerConfig } from './quest-vote-enforcer'
import { buildUserOp, runUserOp, signUserOpWithWallet, type PackedUserOp, type Submitter, type UserOpResult } from './user-operation'
import {
  buildApproveCall,
  buildDeployCall,
  buildFundCall,
  deriveVotingAccount,
  readVotingAccountState,
  type WalletCall,
} from './voting-account'

/**
 * The one-time setup (spec/plan/delegation-manager.md "Setup"): the voting
 * account (deploy, approve DEPOSIT, fund the budget), the delegation manager
 * (deploy, `addSigner(browser key)` signed by the wallet), the key's gas
 * float, the manager link. It runs as one guided sequence at the first action
 * (ADR 0042); `readSetupState` says which parts are done and `planSetup` lists
 * the rest, so an interrupted sequence resumes where it stopped.
 *
 * This module sends no wallet transaction: it returns the calls the wallet
 * sends. The manager link is built and signed by `buildManagerLink` and
 * `signManagerLink` (manager-link.ts), its cap per quest typed by the user.
 */

export type SetupContext = {
  config: QuestVoteEnforcerConfig
  /** Code, balances, the approval logs, the manager's signers, the link's signature and liveness. */
  client: PublicClient
  /** Where this browser keeps its manager key. */
  keys: KeyStorage
  /** The wallet's published manager links, as `activeManager` reads them. */
  links: ManagerLinkReader
  /** First block of the approval scan: the enforcer's deployment block (`readVotingAccountState`). */
  fromBlock: bigint
}

export type SetupState = {
  wallet: Address
  votingAccount: Address
  /** The DM the live manager link names, DM v1 when there is none (ADR 0036). */
  manager: DelegationManager
  votingAccountDeployed: boolean
  /** The wallet's latest approval of its voting account is DEPOSIT only (ADR 0012). */
  depositApproved: boolean
  budget: bigint
  managerDeployed: boolean
  walletIsManagerSigner: boolean
  /** The key this browser keeps for the wallet, null when none. */
  key: Address | null
  keyIsManagerSigner: boolean
  keyFloat: bigint
  /** `ambiguous`: two or more distinct live links, no DM picked (`activeManager`). */
  managerLink: 'live' | 'missing' | 'ambiguous'
}

/** Reads which parts of the setup are done, from the chain, this browser's key store and the published links. */
export async function readSetupState(ctx: SetupContext, wallet: Address): Promise<SetupState> {
  const { chainId, multivault } = ctx.config
  const [votingAccount, active, key] = await Promise.all([
    deriveVotingAccount(chainId, wallet),
    activeManager({ config: ctx.config, client: ctx.client, links: ctx.links }, wallet),
    loadManagerKey(chainId, wallet, ctx.keys),
  ])
  // an ambiguous result picks no DM: the state reads the first link’s, and the plan stops before any step
  const manager = active.kind === 'ambiguous' ? active.links[0].manager : active.manager
  const [account, managerState, keyFloat] = await Promise.all([
    readVotingAccountState(ctx.client, { wallet, votingAccount: votingAccount.address, multivault, fromBlock: ctx.fromBlock }),
    readManagerState(ctx.client, { dm: manager.address, wallet, key: key?.address }),
    key ? ctx.client.getBalance({ address: key.address }) : Promise.resolve(0n),
  ])
  return {
    wallet,
    votingAccount: votingAccount.address,
    manager,
    votingAccountDeployed: account.deployed,
    depositApproved: account.approval === 'deposit',
    budget: account.balance,
    managerDeployed: managerState.deployed,
    walletIsManagerSigner: managerState.walletIsSigner,
    key: key?.address ?? null,
    keyIsManagerSigner: managerState.keyIsSigner,
    keyFloat,
    managerLink: active.kind === 'linked' ? 'live' : active.kind === 'default' ? 'missing' : 'ambiguous',
  }
}

/**
 * Who acts in a step: a wallet transaction (a popup), a wallet signature (a
 * popup), or this browser's key (no popup).
 */
export type SetupSigner = 'wallet-tx' | 'wallet-signature' | 'key'

export type SetupPlanStep =
  | { id: 'deploy-voting-account' | 'approve-deposit' | 'fund-budget' | 'deploy-manager' | 'send-float'; signer: 'wallet-tx' }
  /** The key is generated and kept in this browser. */
  | { id: 'create-key'; signer: 'key' }
  /** The wallet signs the DM's `addSigner(key)` user operation; with `withInitCode`, the operation also deploys the DM. */
  | { id: 'sign-add-signer'; signer: 'wallet-signature'; withInitCode: boolean }
  /** The signed operation goes to `handleOps`, sent by the wallet or, once it holds its float, by the key. */
  | { id: 'submit-add-signer'; signer: 'wallet-tx' | 'key' }
  | { id: 'sign-manager-link'; signer: 'wallet-signature' }

export type SetupStepId = SetupPlanStep['id']

export type SetupPlan =
  | { kind: 'steps'; steps: SetupPlanStep[] }
  | {
      kind: 'blocked'
      reason:
        /** The DM exists and the wallet is no longer its signer: a key took it over (manager recovery, ADR 0036). */
        | 'manager-taken-over'
        /** Two or more live manager links: the tie rule is open (step 4 plan, Q4). */
        | 'ambiguous-manager-link'
    }

/** The two popup savers of ADR 0045. */
export type SetupOptions = {
  /** The float is sent before `addSigner`, and the key submits the wallet-signed `addSigner` operation. */
  floatFirst: boolean
  /** The `addSigner` operation carries the DM's initCode, in place of a SimpleFactory deploy transaction. */
  deployByInitCode: boolean
}

/** Both on: the fork suite confirmed each (ADRs 0045, 0056), 6 popups for a fresh wallet instead of 8. */
export const DEFAULT_SETUP_OPTIONS: SetupOptions = { floatFirst: true, deployByInitCode: true }

/**
 * The steps left, in the plan's order (ADR 0042), each part skipped when done.
 * The budget and the float count as done once above zero; their amounts are
 * the user's (`buildSetupCall`).
 */
export function planSetup(state: SetupState, options: SetupOptions = DEFAULT_SETUP_OPTIONS): SetupPlan {
  if (state.managerLink === 'ambiguous') return { kind: 'blocked', reason: 'ambiguous-manager-link' }
  if (state.managerDeployed && !state.walletIsManagerSigner) return { kind: 'blocked', reason: 'manager-taken-over' }

  const steps: SetupPlanStep[] = []
  if (!state.votingAccountDeployed) steps.push({ id: 'deploy-voting-account', signer: 'wallet-tx' })
  if (!state.depositApproved) steps.push({ id: 'approve-deposit', signer: 'wallet-tx' })
  if (state.budget === 0n) steps.push({ id: 'fund-budget', signer: 'wallet-tx' })
  if (state.key === null) steps.push({ id: 'create-key', signer: 'key' })

  const addKey = !state.keyIsManagerSigner
  const withInitCode = options.deployByInitCode && !state.managerDeployed
  if (!state.managerDeployed && !withInitCode) steps.push({ id: 'deploy-manager', signer: 'wallet-tx' })
  const float: SetupPlanStep[] = state.keyFloat === 0n ? [{ id: 'send-float', signer: 'wallet-tx' }] : []
  if (options.floatFirst) steps.push(...float)
  if (addKey) {
    steps.push({ id: 'sign-add-signer', signer: 'wallet-signature', withInitCode })
    steps.push({ id: 'submit-add-signer', signer: options.floatFirst ? 'key' : 'wallet-tx' })
  }
  if (!options.floatFirst) steps.push(...float)
  if (state.managerLink === 'missing') steps.push({ id: 'sign-manager-link', signer: 'wallet-signature' })
  return { kind: 'steps', steps }
}

/** How many wallet popups the steps open: each transaction and each signature. */
export function popupCount(steps: readonly SetupPlanStep[]): number {
  return steps.filter((step) => step.signer !== 'key').length
}

/** The amounts the user typed for this setup, in wei (spec "Setup": never a constant). */
export type SetupAmounts = { budget: bigint; float: bigint }

/** The wallet's transaction for a plain call step. */
export async function buildSetupCall(
  config: QuestVoteEnforcerConfig,
  state: SetupState,
  id: 'deploy-voting-account' | 'approve-deposit' | 'fund-budget' | 'deploy-manager' | 'send-float',
  amounts: SetupAmounts,
): Promise<WalletCall> {
  switch (id) {
    case 'deploy-voting-account':
      return buildDeployCall(await deriveVotingAccount(config.chainId, state.wallet))
    case 'approve-deposit':
      return buildApproveCall(config.multivault, state.votingAccount)
    case 'fund-budget':
      return buildFundCall(state.votingAccount, amounts.budget)
    case 'deploy-manager':
      return buildDeployManagerCall(state.manager)
    case 'send-float':
      if (state.key === null) throw new Error('No key to send the float to: create the key first')
      if (amounts.float <= 0n) throw new Error('The float must be positive')
      return { to: state.key, value: amounts.float }
  }
}

/** Generates this browser's key for `wallet` and keeps it. */
export async function createAndKeepManagerKey(chainId: number, wallet: Address, keys: KeyStorage): Promise<ManagerKey> {
  const key = createManagerKey()
  await saveManagerKey(chainId, wallet, key, keys)
  return key
}

/** Call gas of `addSigner`, as run on 13579 (step 4 stress test). */
const ADD_SIGNER_CALL_GAS = 300_000n
/**
 * Verification gas when the EntryPoint first deploys the DM (proxy creation
 * and `initialize`) then validates: a margin to be measured on the fork (ADR
 * 0045). The operation asks no fee, so the margin costs nothing.
 */
const DEPLOY_VERIFICATION_GAS = 1_000_000n

/**
 * The DM's unsigned `addSigner(key)` operation. With `withInitCode` it carries
 * the EntryPoint v0.7 initCode: the SimpleFactory's address then its
 * `deploy(initCode, salt)` calldata, the same deployment `buildDeployManagerCall`
 * sends.
 */
export async function buildAddSignerUserOp(
  client: Pick<PublicClient, 'readContract'>,
  { chainId, manager, key, withInitCode }: { chainId: number; manager: DelegationManager; key: Address; withInitCode: boolean },
): Promise<PackedUserOp> {
  return buildUserOp(client, {
    chainId,
    sender: manager.address,
    callData: addSignerCallData(key),
    callGasLimit: ADD_SIGNER_CALL_GAS,
    ...(withInitCode
      ? {
          initCode: concatHex([FRAMEWORK.simpleFactory, buildDeployManagerCall(manager).data]),
          verificationGasLimit: DEPLOY_VERIFICATION_GAS,
        }
      : {}),
  })
}

/** The wallet, the DM's first signer, signs the `addSigner` operation (EIP-712 on the MultiSigDeleGator domain). */
export function signAddSignerUserOp(
  wallet: WalletClient<Transport, Chain | undefined, Account>,
  op: PackedUserOp,
  chainId: number,
): Promise<PackedUserOp> {
  return signUserOpWithWallet(wallet, op, { chainId, accountName: 'MultiSigDeleGator' })
}

/**
 * Submits the signed `addSigner` operation and reads its outcome. The key
 * submits it through `keySubmitter` (with ADR 0045's float first); a wallet
 * submitter sends the same `handleOps` call.
 */
export function submitAddSigner({
  chainId,
  op,
  submitter,
}: {
  chainId: number
  op: PackedUserOp
  submitter: Submitter
}): Promise<UserOpResult> {
  return runUserOp({ chainId, op, sign: async (signed) => signed, submitter })
}
