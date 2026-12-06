import { Implementation } from '@metamask/smart-accounts-kit'
import { getCounterfactualAccountData } from '@metamask/smart-accounts-kit/utils'
import {
  encodeFunctionData,
  parseAbiItem,
  parseEther,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem'

import { multivaultV2Abi } from '../intuition/abi'
import { FRAMEWORK, votingEnvironment } from './framework'

/**
 * The voting account: a HybridDeleGator owned by the wallet, holding the TRUST
 * it votes with and depositing in the wallet's name (spec/plan/quest-delegation.md, ADR 0003).
 *
 * Every write here is built as a plain call for the wallet itself to send: no
 * bundler, no user operation, no second key (ADR 0003).
 */

/** A call the connected wallet sends as an ordinary transaction. */
export type WalletCall = { to: Address; data?: Hex; value: bigint }

/** MultiVault v1.1.0 approval type: DEPOSIT | REDEMPTION. */
export const APPROVAL_BOTH = 3

/** Onboarding funds at least this much; below it the app warns (spec/plan/quest-delegation.md step 2). */
export const LOW_BALANCE = parseEther('1')

/**
 * One voting account per wallet: the deploy salt is fixed, so the address
 * follows from the owner alone and can be recomputed anywhere (ADR 0003).
 */
const DEPLOY_SALT: Hex = '0x'

export type VotingAccount = {
  owner: Address
  address: Address
  /** SimpleFactory calldata that deploys this account at `address`. */
  factoryData: Hex
}

/** Counterfactual HybridDeleGator of `owner`: its address before any code exists. */
export async function deriveVotingAccount(chainId: number, owner: Address): Promise<VotingAccount> {
  const env = votingEnvironment(chainId)
  const { address, factoryData } = await getCounterfactualAccountData({
    factory: env.SimpleFactory,
    implementations: env.implementations,
    implementation: Implementation.Hybrid,
    // owner EOA, no passkeys
    deployParams: [owner, [], [], []],
    deploySalt: DEPLOY_SALT,
  })
  return { owner, address, factoryData }
}

/** Deploys the voting account through the framework's SimpleFactory. */
export function buildDeployCall(account: VotingAccount): WalletCall & { data: Hex } {
  return { to: FRAMEWORK.simpleFactory, data: account.factoryData, value: 0n }
}

/** Moves TRUST from the wallet to its voting account. */
export function buildFundCall(votingAccount: Address, amount: bigint): WalletCall {
  if (amount <= 0n) throw new Error('The funding amount must be positive')
  return { to: votingAccount, value: amount }
}

/** `approve(votingAccount, BOTH)`, sent by the wallet: the receiver approves its sender. */
export function buildApproveCall(multivault: Address, votingAccount: Address): WalletCall & { data: Hex } {
  return {
    to: multivault,
    data: encodeFunctionData({
      abi: multivaultV2Abi,
      functionName: 'approve',
      args: [votingAccount, APPROVAL_BOTH],
    }),
    value: 0n,
  }
}

const APPROVAL_EVENT = parseAbiItem(
  'event ApprovalTypeUpdated(address indexed sender, address indexed receiver, uint8 approvalType)',
)

export type VotingAccountState = {
  deployed: boolean
  balance: bigint
  /** Holds at least 1 TRUST. */
  funded: boolean
  /** Below 1 TRUST: the app warns. */
  lowBalance: boolean
  /** The wallet's latest approval of the voting account is BOTH. */
  approved: boolean
}

export type OnboardingStep = 'deploy' | 'fund' | 'approve' | 'sign' | 'ready'

/**
 * The next onboarding step (spec/plan/quest-delegation.md steps 1-4). Funding to 1 TRUST is a
 * step only before the self-delegation exists; afterwards a low balance is a
 * warning, since every vote spends from it.
 */
export function onboardingStep(state: VotingAccountState, hasSelfDelegation: boolean): OnboardingStep {
  if (!state.deployed) return 'deploy'
  if (!hasSelfDelegation && !state.funded) return 'fund'
  if (!state.approved) return 'approve'
  if (!hasSelfDelegation) return 'sign'
  return 'ready'
}

/**
 * Where the read of the connected wallet's voting account stands. It is the
 * one source the setup card and the quest vote gate both read, so they agree
 * on the wallet: the wallet connection's account, not the app login's.
 */
export type VotingAccountStatus =
  | { kind: 'no-wallet' }
  | { kind: 'no-client' }
  | { kind: 'loading' }
  | { kind: 'failed'; message: string }
  | { kind: 'read'; step: OnboardingStep }

export function votingAccountStatus({
  wallet,
  hasClient,
  isLoading,
  error,
  step,
}: {
  /** The wallet connection's account. */
  wallet: Address | undefined
  /** A public client for the Intuition chain exists. */
  hasClient: boolean
  isLoading: boolean
  error: unknown
  /** Set once the read succeeded. */
  step: OnboardingStep | undefined
}): VotingAccountStatus {
  if (!wallet) return { kind: 'no-wallet' }
  if (!hasClient) return { kind: 'no-client' }
  if (isLoading) return { kind: 'loading' }
  if (error) {
    const text = error instanceof Error ? error.message : String(error)
    return { kind: 'failed', message: text.split('\n')[0] }
  }
  if (!step) return { kind: 'failed', message: 'The read did not complete' }
  return { kind: 'read', step }
}

/** The sentence the setup card shows when the voting account cannot be read. */
export function votingAccountReadError(
  status: Extract<VotingAccountStatus, { kind: 'failed' | 'no-client' }>,
  chain: { name: string; id: number },
): string {
  const lead = 'Your voting account couldn’t be read:'
  if (status.kind === 'no-client') return `${lead} no connection to ${chain.name} (chain ${chain.id}).`
  const cause = status.message.replace(/\.+$/, '')
  return `${lead} ${cause}. Retry from the vote button.`
}

export type QuestVoteGate =
  | { kind: 'connect' }
  | { kind: 'loading' }
  /** `canRetry` is false when no client exists: a refetch could not run. */
  | { kind: 'unavailable'; canRetry: boolean }
  | { kind: 'setup'; step: Exclude<OnboardingStep, 'ready'> }
  | { kind: 'vote' }

/**
 * Whether a quest vote may be sent. The voting account is mandatory on a
 * quest (ADR 0003): there is no direct vote from the wallet, so anything short
 * of a ready voting account sends the user to its setup, a retry or the
 * wallet connection.
 */
export function questVoteGate(status: VotingAccountStatus): QuestVoteGate {
  switch (status.kind) {
    case 'no-wallet':
      return { kind: 'connect' }
    case 'loading':
      return { kind: 'loading' }
    case 'no-client':
      return { kind: 'unavailable', canRetry: false }
    case 'failed':
      return { kind: 'unavailable', canRetry: true }
    case 'read':
      return status.step === 'ready' ? { kind: 'vote' } : { kind: 'setup', step: status.step }
  }
}

/**
 * Reads where a voting account stands, from chain state only.
 *
 * The MultiVault keeps approvals in an internal mapping with no getter, so the
 * approval in force is the last `ApprovalTypeUpdated` for this pair.
 */
export async function readVotingAccountState(
  client: PublicClient,
  { wallet, votingAccount, multivault }: { wallet: Address; votingAccount: Address; multivault: Address },
): Promise<VotingAccountState> {
  const [code, balance, logs] = await Promise.all([
    client.getCode({ address: votingAccount }),
    client.getBalance({ address: votingAccount }),
    client.getLogs({
      address: multivault,
      event: APPROVAL_EVENT,
      args: { sender: votingAccount, receiver: wallet },
      fromBlock: 0n,
      toBlock: 'latest',
    }),
  ])
  const latest = [...logs].sort((a, b) =>
    a.blockNumber === b.blockNumber
      ? (a.logIndex ?? 0) - (b.logIndex ?? 0)
      : Number((a.blockNumber ?? 0n) - (b.blockNumber ?? 0n)),
  ).at(-1)
  return {
    deployed: !!code && code !== '0x',
    balance,
    funded: balance >= LOW_BALANCE,
    lowBalance: balance < LOW_BALANCE,
    approved: latest?.args.approvalType === APPROVAL_BOTH,
  }
}
