import { useCallback } from 'react'

import { DEFAULT_SLIPPAGE_BPS, INTUITION, readProtocolConfig, useMultivault } from '@lib/intuition'
import {
  buildSelfDelegation,
  selfDelegationFits,
  signSelfDelegation,
  type SignedDelegation,
} from '@lib/delegation/self-delegation'
import { walletFailure } from '@lib/delegation/wallet-errors'
import { readQuestScopeWitness } from '@lib/delegation/quest-scope'
import { loadQuestScope } from '@lib/delegation/quest-scope-manifests'
import { clearSelfDelegation, loadSelfDelegation, saveSelfDelegation } from '@lib/delegation/storage'
import {
  buildVoteCall,
  buildVotesCall,
  checkVoteFunds,
  preflightCall,
  resolveVoteLines,
  stakeOf,
  type VotePlan,
} from '@lib/delegation/vote'
import {
  buildApproveCall,
  buildDeployCall,
  buildFundCall,
  deriveVotingAccount,
  onboardingStep,
  readVotingAccountState,
  votingAccountStatus,
  type OnboardingStep,
  type VotingAccount,
  type VotingAccountState,
  type WalletCall,
} from '@lib/delegation/voting-account'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { formatEther, type Address, type Hex, type PublicClient, type TransactionReceipt } from 'viem'
import { useAccount, useConfig, usePublicClient } from 'wagmi'
import { getWalletClient } from 'wagmi/actions'

const CHAIN_ID = INTUITION.chain.id
/** The chain's `QuestScope` (ADR 0033): once deployed, the self-delegation carries it (ADR 0051). */
const DEPLOYMENT = loadQuestScope(CHAIN_ID, INTUITION.multivault)
const QUEST_SCOPE = DEPLOYMENT.kind === 'deployed' ? DEPLOYMENT.config : undefined

/** A broken manifest is never signed against: the app stops and says why. */
const requireValidDeployment = () => {
  if (DEPLOYMENT.kind === 'invalid') throw new Error(`QuestScope manifest is invalid: ${DEPLOYMENT.reason}`)
}

/** The browser's localStorage, or nothing during server rendering. */
const browserStore = () => (typeof window === 'undefined' ? null : window.localStorage)

export type VotingAccountInfo = {
  account: VotingAccount
  state: VotingAccountState
  selfDelegation: SignedDelegation | null
  step: OnboardingStep
}

/** What the vote screen hands over: its plan, before vault reads. */
export type VoteRequest = {
  redeems: Array<{ termId: Hex; shares: bigint | 'max' }>
  deposits: Array<{ termId: Hex; assets: bigint }>
}

/** Rethrows a wallet failure under its real cause (4100, wrong network). */
const named = (error: unknown): never => {
  const cause = walletFailure(error, INTUITION.chain)
  throw cause ? new Error(cause) : error
}

const queryKeyOf = (wallet: Address | undefined) => ['voting-account', CHAIN_ID, wallet ?? null]

async function readInfo(client: PublicClient, wallet: Address): Promise<VotingAccountInfo> {
  const account = await deriveVotingAccount(CHAIN_ID, wallet)
  const state = await readVotingAccountState(client, {
    wallet,
    votingAccount: account.address,
    multivault: INTUITION.multivault,
  })
  const store = browserStore()
  // the wallet's own voice: it redeems and owns it (leaves for carried voices are step 3, ADR 0022)
  const ownKey = { chainId: CHAIN_ID, redeemer: wallet, owner: wallet }
  const stored = store ? loadSelfDelegation(store, ownKey) : null
  const selfDelegation =
    stored &&
    selfDelegationFits(stored, { votingAccount: account.address, multivault: INTUITION.multivault, questScope: QUEST_SCOPE })
      ? stored
      : null
  if (stored && !selfDelegation && store) clearSelfDelegation(store, ownKey)
  return {
    account,
    state,
    selfDelegation,
    step: onboardingStep(state, !!selfDelegation),
  }
}

/**
 * The owner's vote under `QuestScope` (ADR 0051): the same lines through the
 * self-delegation, with the quest and entries behind its term ids read on
 * chain as the caveat's args.
 */
async function scopedVoteCall(client: PublicClient, enforcer: Address, plan: VotePlan) {
  const { selfDelegation, multivault, wallet, curveId, redeems, deposits } = plan
  const termIds = [...redeems, ...deposits].map((line) => line.termId)
  const witness = await readQuestScopeWitness(client, { multivault, termIds })
  if (witness.kind === 'empty') throw new Error('Nothing to vote')
  if (witness.kind === 'not-a-triple') throw new Error(`Term ${witness.termId} is not a quest entry`)
  if (witness.kind === 'mixed-quests') throw new Error('One vote covers the entries of one quest')
  return buildVotesCall({
    multivault,
    curveId,
    voices: [{ chain: [selfDelegation], wallet, redeems, deposits }],
    questScope: { enforcer, questId: witness.questId, entryOf: witness.entryOf },
  })
}

/**
 * The connected wallet's voting account (spec ch. 5.1-5.2): where it stands,
 * the onboarding actions, and the vote through it. Every transaction and the
 * signature go through the connected wagmi wallet.
 */
export function useVotingAccount() {
  const { address: wallet } = useAccount()
  // wagmi types the client per configured chain; the delegation services take viem's PublicClient
  const client = usePublicClient({ chainId: CHAIN_ID }) as PublicClient | undefined
  const config = useConfig()
  const { requireAccount } = useMultivault()
  const queryClient = useQueryClient()

  const query = useQuery({
    queryKey: queryKeyOf(wallet),
    queryFn: () => {
      if (!client || !wallet) throw new Error('Connect a wallet first')
      return readInfo(client, wallet)
    },
    enabled: !!client && !!wallet,
    staleTime: 15_000,
  })

  const refresh = useCallback(
    () => queryClient.invalidateQueries({ queryKey: queryKeyOf(wallet) }),
    [queryClient, wallet],
  )

  /**
   * Re-authorizes the site and moves the wallet to the Intuition chain, as
   * every other write of the app does, then takes the wallet client for that
   * chain: read after the switch, never from a render before it.
   */
  const ready = useCallback(async () => {
    if (!wallet || !client) throw new Error('Connect a wallet first')
    await requireAccount().catch(named)
    const walletClient = await getWalletClient(config, { chainId: CHAIN_ID, account: wallet }).catch(named)
    return { wallet, client, walletClient }
  }, [wallet, client, config, requireAccount])

  /** Simulates, then sends from the wallet and waits; a revert carries its reason. */
  const send = useCallback(
    async (call: WalletCall, onSubmitted?: (hash: Hex) => void): Promise<{ hash: Hex; receipt: TransactionReceipt }> => {
      const { wallet: from, client: c, walletClient: w } = await ready()
      const check = await preflightCall(c, from, call)
      if (!check.ok) throw new Error(`Transaction would revert: ${check.reason}`)
      const hash = await w
        .sendTransaction({
          account: w.account,
          chain: INTUITION.chain,
          to: call.to,
          data: call.data,
          value: call.value,
        })
        .catch(named)
      onSubmitted?.(hash)
      const receipt = await c.waitForTransactionReceipt({ hash })
      if (receipt.status !== 'success') throw new Error(`Transaction reverted: ${hash}`)
      return { hash, receipt }
    },
    [ready],
  )

  const info = query.data
  const requireInfo = useCallback(() => {
    if (!info) throw new Error('Voting account not loaded yet')
    return info
  }, [info])

  const deploy = useCallback(async () => {
    await send(buildDeployCall(requireInfo().account))
    await refresh()
  }, [send, refresh, requireInfo])

  const fund = useCallback(
    async (amount: bigint) => {
      await send(buildFundCall(requireInfo().account.address, amount))
      await refresh()
    },
    [send, refresh, requireInfo],
  )

  const approve = useCallback(async () => {
    await send(buildApproveCall(INTUITION.multivault, requireInfo().account.address))
    await refresh()
  }, [send, refresh, requireInfo])

  const sign = useCallback(async () => {
    requireValidDeployment()
    const { wallet: owner, walletClient: w } = await ready()
    const unsigned = buildSelfDelegation({
      chainId: CHAIN_ID,
      votingAccount: requireInfo().account.address,
      wallet: owner,
      multivault: INTUITION.multivault,
      questScope: QUEST_SCOPE,
    })
    const signed = await signSelfDelegation(w, unsigned, CHAIN_ID).catch(named)
    const store = browserStore()
    if (!store) throw new Error('This browser has no local storage to keep the signature in')
    saveSelfDelegation(store, { chainId: CHAIN_ID, redeemer: owner, owner }, signed)
    await refresh()
  }, [ready, refresh, requireInfo])

  /**
   * One `redeemDelegations` from the wallet for the whole split (G1, ADR 0013).
   * Refuses before the popup when the voting account cannot pay, naming the
   * shortfall.
   */
  const vote = useCallback(
    async (request: VoteRequest, opts?: { onSubmitted?: (hash: Hex) => void }) => {
      requireValidDeployment()
      const current = requireInfo()
      if (current.step !== 'ready' || !current.selfDelegation) throw new Error('Set up your voting account first')
      const { wallet: owner, client: c } = await ready()
      const { curveId } = await readProtocolConfig(c)
      const lines = await resolveVoteLines(c, {
        multivault: INTUITION.multivault,
        wallet: owner,
        curveId,
        slippageBps: DEFAULT_SLIPPAGE_BPS,
        ...request,
      })
      const funds = checkVoteFunds({
        balance: await c.getBalance({ address: current.account.address }),
        stake: stakeOf(lines.deposits),
      })
      if (!funds.ok) {
        throw new Error(
          `Your voting account is ${formatEther(funds.missing)} ${INTUITION.currencySymbol} short. Add funds, then vote again.`,
        )
      }
      const plan = { selfDelegation: current.selfDelegation, multivault: INTUITION.multivault, wallet: owner, curveId, ...lines }
      const call = QUEST_SCOPE ? await scopedVoteCall(c, QUEST_SCOPE.questScope, plan) : buildVoteCall(plan)
      try {
        return await send(call, opts?.onSubmitted)
      } finally {
        await refresh()
      }
    },
    [ready, send, refresh, requireInfo],
  )

  // the one status the setup card and the quest vote gate read: a disabled
  // query (no wallet, no client) is a status of its own, never a load
  const status = votingAccountStatus({
    wallet,
    hasClient: !!client,
    isLoading: query.isLoading,
    error: query.error,
    step: info?.step,
  })

  return {
    info,
    status,
    refresh,
    deploy,
    fund,
    approve,
    sign,
    vote,
  }
}
