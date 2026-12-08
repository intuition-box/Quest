import { useCallback } from 'react'

import { liveRelaysOf, type CarriedVoice, type SignedRelay } from '@lib/delegation/carried-voices'
import { findCycle } from '@lib/delegation/cycles'
import { planDelegateChanges, type CurrentDelegation, type DelegateRow } from '@lib/delegation/delegate-split'
import { buildDelegation, buildRelay, delegationTerms } from '@lib/delegation/delegations'
import { signDelegationWithKey } from '@lib/delegation/browser-key'
import { encodePublication, preparePublication } from '@lib/delegation/publication'
import { delegationEdges, listPublishedBy, type PublishedContext, type PublishedDelegation } from '@lib/delegation/published-delegations'
import { currentShares, planRelayChanges, planSave, skippedLine, type RelayChanges, type RelayToSign } from '@lib/delegation/relay-plan'
import { buildRevocationUserOp, buildRevokeRelayCall, preflightRevocation } from '@lib/delegation/revocation'
import { adoptSigned } from '@lib/delegation/save-resume'
import type { SaveProgress, SaveProgressEvent, SaveStepId, TxPart } from '@lib/delegation/save-steps'
import { signDelegation, type SignedDelegation } from '@lib/delegation/signing'
import { deriveVotingAccount, readVotingAccountState, setupStep } from '@lib/delegation/voting-account'
import { refreshAfterTx } from '@lib/intuition/indexer'
import { INTUITION } from '@lib/intuition/network'
import { hashDataToIPFS } from '@lib/utils/ipfs-utils'
import type { Delegation } from '@metamask/smart-accounts-kit'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getAddress, isAddressEqual, type Address, type Hex } from 'viem'

import { useBrowserKey } from './useBrowserKey'
import { carriedVoicesQuery } from './useCarriedVoices'
import { DELEGATION_CHAIN_ID, DELEGATION_KEY, DELEGATION_QUERY, useDelegationEnv, type TxProgress } from './useDelegationEnv'

/** Progress of the step being run. */
type StepReport = (event: SaveProgressEvent) => void

const reporter = (onProgress: SaveProgress | undefined, id: SaveStepId): StepReport | undefined =>
  onProgress && ((event) => onProgress(id, event))

/** One transaction of a step: its popup, then its broadcast. */
const txProgress = (report: StepReport | undefined, part: TxPart): TxProgress => ({
  prompt: () => report?.({ phase: 'transaction', part }),
  submitted: (hash) => report?.({ phase: 'confirming', part, hash }),
})

/** What the Quest publisher answers (`/resources/publish-delegation`, ADR 0027). */
type PublisherAnswer = {
  atoms: Array<'delegation' | 'account'> | null
  triple: boolean
  transactions: Array<{ part: 'atoms' | 'triple' | 'stake'; hash: Hex }>
}

/** Thrown when the publisher refuses a delegation: publishing it from the wallet would not help. */
class PublisherRefusal extends Error {}

/**
 * Asks the Quest publisher to share `signed`; null when it is unavailable
 * here (not configured, out of funds, down), so the wallet publishes it.
 */
async function publishThroughServer(signed: SignedDelegation): Promise<PublisherAnswer | null> {
  const { description } = encodePublication({ chainId: DELEGATION_CHAIN_ID, delegation: signed })
  let res: Response
  try {
    res = await fetch('/resources/publish-delegation', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ payload: description }),
    })
  } catch {
    return null
  }
  const body = (await res.json().catch(() => null)) as (PublisherAnswer & { error?: string }) | null
  if (res.ok && body) return body
  // a refusal (bad signature, not the signer, rate limit) stands; anything else falls back to the wallet
  if (res.status === 400 || res.status === 403 || res.status === 422 || res.status === 429) {
    throw new PublisherRefusal(body?.error ?? `The Quest publisher refused it (HTTP ${res.status}).`)
  }
  return null
}

/** After a revocation: the Quest publisher withdraws its position from these claims. Best effort. */
function unpublish(tripleIds: Array<Hex | undefined>) {
  const ids = tripleIds.filter((id): id is Hex => !!id)
  if (ids.length === 0) return
  void fetch('/resources/unpublish-delegations', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tripleIds: ids }),
  }).catch(() => undefined)
}

/**
 * The delegations the connected wallet gives (spec/plan/profile.md, ADRs
 * 0012, 0014, 0015): read from what it published on the graph, each verified
 * on chain, revoked ones left out; under each, the relays its delegate
 * published. Saving the edited delegates revokes the removed or changed ones
 * in one user operation, then signs and publishes each new one; and passes on
 * every voice the wallet carries, one relay per delegate at the same split
 * (ADR 0017): changed relays revoked from the wallet, new ones signed and
 * published.
 */

/** A relay of a given voice, one line under its delegate: "relayed to C, quest 5, cap 2". */
export type RelayLine = { hash: Hex; carrier: Address; delegate: Address; domainId: Hex; cap: bigint }

export type GivenDelegation = CurrentDelegation & {
  delegation: SignedDelegation
  relays: RelayLine[]
  /** Its published claim: the Quest publisher withdraws from it once revoked (ADR 0027). */
  tripleId: Hex
}

/** What a save still has to do after it stopped: the counts of each kind of step. */
export type SaveLeft = { revoke: number; sign: number; revokeRelays: number; signRelays: number }

/**
 * How a save ended (PR #21 review, finding 5). A save that stopped after some
 * steps landed re-reads the chain and says how many landed, what is left, and
 * the rows to save again: those rows plan only the steps left.
 */
export type SaveOutcome =
  | { kind: 'saved' }
  | { kind: 'interrupted'; message: string; done: number; left: SaveLeft; rows: DelegateRow[] }

/** What the steps of one save have sent and finished so far. */
type SaveRun = { hashes: Hex[]; done: number }

export type MyDelegations =
  | { kind: 'predicate-missing'; label: string }
  | {
      kind: 'found'
      delegations: GivenDelegation[]
      totalPerQuest: bigint
      /** The relays the wallet signed, live: how it passed on the voices it carries. */
      relays: SignedRelay[]
      /** The voices the wallet carries, to pass on. */
      voices: CarriedVoice[]
    }

/** Relay levels read under a delegate; the chain verification allows 8 links in all. */
const RELAY_DEPTH = 3

/** The live relays of `parent`, published by its delegate, and theirs below them. */
async function relaysOf(ctx: PublishedContext, parent: SignedDelegation, depth: number): Promise<RelayLine[]> {
  if (depth >= RELAY_DEPTH) return []
  const published = await listPublishedBy(ctx, parent.delegate)
  const children = published.flatMap((p) =>
    p.usable && p.chain.length >= 2 && p.chain[1].hash.toLowerCase() === parent.hash.toLowerCase() ? [p.chain[0]] : [],
  )
  const lines = await Promise.all(
    children.map(async (relay) => {
      const terms = delegationTerms(relay, ctx.config)
      if (!terms) return []
      const line: RelayLine = {
        hash: relay.hash,
        carrier: getAddress(relay.delegator),
        delegate: getAddress(relay.delegate),
        domainId: terms.domainId,
        cap: terms.capPerQuest,
      }
      return [line, ...(await relaysOf(ctx, relay, depth + 1))]
    }),
  )
  return lines.flat()
}

async function readGiven(ctx: PublishedContext, wallet: Address, published: PublishedDelegation[]): Promise<GivenDelegation[]> {
  const votingAccount = (await deriveVotingAccount(DELEGATION_CHAIN_ID, wallet)).address
  const seen = new Set<string>()
  const given: GivenDelegation[] = []
  for (const p of published) {
    // a delegation of this wallet's voice: one link, from its voting account; a revoked one fails verification
    if (!p.usable || p.chain.length !== 1 || !isAddressEqual(p.chain[0].delegator, votingAccount)) continue
    const delegation = p.chain[0]
    const terms = delegationTerms(delegation, ctx.config)
    if (!terms || seen.has(delegation.hash.toLowerCase())) continue
    seen.add(delegation.hash.toLowerCase())
    given.push({
      hash: delegation.hash,
      delegate: getAddress(delegation.delegate),
      domainId: terms.domainId,
      cap: terms.capPerQuest,
      delegation,
      tripleId: p.tripleId,
      relays: await relaysOf(ctx, delegation, 0),
    })
  }
  return given
}

export function useMyDelegations() {
  const { wallet, client, deployment, scanFrom, published, ready, send, runAccountOp, refresh } = useDelegationEnv()
  const queryClient = useQueryClient()
  // this browser's key signs for the voting account when registered (ADR 0028)
  const { activeKey } = useBrowserKey()

  const query = useQuery({
    queryKey: [...DELEGATION_KEY, 'given', wallet ?? null],
    queryFn: async (): Promise<MyDelegations> => {
      if (!wallet) throw new Error('Connect a wallet first')
      const reads = await published()
      if (reads.kind === 'predicate-missing') return reads
      // the carried voices come from "Voices I carry"'s own query: one read for both sections
      const [mine, carried] = await Promise.all([
        listPublishedBy(reads.ctx, wallet),
        queryClient.fetchQuery(carriedVoicesQuery({ wallet, client, published })),
      ])
      const voices = carried.kind === 'found' ? carried.voices : []
      const delegations = await readGiven(reads.ctx, wallet, mine)
      return {
        kind: 'found',
        delegations,
        totalPerQuest: delegations.reduce((sum, d) => sum + d.cap, 0n),
        relays: liveRelaysOf(mine, wallet, reads.ctx.config),
        voices,
      }
    },
    enabled: !!wallet && !!client && deployment.kind === 'deployed',
    ...DELEGATION_QUERY,
  })
  const { refetch } = query

  /** One user operation from the voting account disables every listed delegation (ADR 0012). */
  const revokeAll = useCallback(
    async (delegations: SignedDelegation[], report?: StepReport) => {
      const { wallet: owner, client: c } = await ready()
      const votingAccount = (await deriveVotingAccount(DELEGATION_CHAIN_ID, owner)).address
      const check = await preflightRevocation(c, { delegator: votingAccount, delegations })
      if (!check.ok) throw new Error(check.message)
      const userOperation = await buildRevocationUserOp(c, { chainId: DELEGATION_CHAIN_ID, votingAccount, delegations })
      if (activeKey) report?.({ phase: 'signature', by: 'browser' })
      return runAccountOp(
        userOperation,
        { signature: () => report?.({ phase: 'signature' }), ...txProgress(report, 'handle-ops') },
        activeKey,
      )
    },
    [ready, runAccountOp, activeKey],
  )

  const revoke = useCallback(
    async (given: GivenDelegation) => {
      await revokeAll([given.delegation])
      unpublish([given.tripleId])
      await refresh()
    },
    [revokeAll, refresh],
  )

  /** The predicate's context, or a refusal naming why nothing can be published. */
  const publishable = useCallback(async () => {
    const reads = await published()
    if (reads.kind === 'predicate-missing') {
      throw new Error(`No “${reads.label}” predicate on this network: delegations cannot be published yet.`)
    }
    return reads.ctx
  }, [published])

  /**
   * Signs one delegation or relay, then has it published: by the Quest
   * publisher when there is one (ADR 0027), else by the wallet, which pins
   * it and sends the transactions. Returns the transactions' hashes.
   */
  const signAndPublish = useCallback(
    async (ctx: PublishedContext, unsigned: Delegation, report?: StepReport): Promise<Hex[]> => {
      const { wallet: owner, client: c, walletClient } = await ready()
      // a delegation the voting account gives: this browser's key signs it when registered; a relay is the wallet's
      const votingAccount = (await deriveVotingAccount(DELEGATION_CHAIN_ID, owner)).address
      const byKey = activeKey && isAddressEqual(unsigned.delegator, votingAccount) ? activeKey : null
      report?.({ phase: 'signature', ...(byKey ? { by: 'browser' as const } : {}) })
      const signed = byKey
        ? await signDelegationWithKey(byKey, unsigned, DELEGATION_CHAIN_ID)
        : await signDelegation(walletClient, unsigned, DELEGATION_CHAIN_ID)
      if (ctx.publisher) {
        report?.({ phase: 'publisher' })
        let answer: PublisherAnswer | null
        try {
          answer = await publishThroughServer(signed)
        } catch (e) {
          if (e instanceof PublisherRefusal) {
            throw new Error(`The delegation to ${unsigned.delegate} is signed but the Quest publisher refused it: ${e.message}`)
          }
          throw e
        }
        if (answer) {
          // the publisher's position on an existing claim shows on the claim's line
          report?.({ phase: 'publish-plan', atoms: answer.atoms, triple: answer.triple || answer.transactions.some((t) => t.part === 'stake') })
          for (const t of answer.transactions) {
            report?.({ phase: 'confirming', part: t.part === 'atoms' ? 'atoms' : 'triple', hash: t.hash })
          }
          return answer.transactions.map((t) => t.hash)
        }
        report?.({ phase: 'self-publish', reason: 'The Quest publisher is unavailable: your wallet shares it.' })
      }
      report?.({ phase: 'pin' })
      const publication = await preparePublication({
        client: c,
        pin: async (thing) => (await hashDataToIPFS(thing)).ipfsHash,
        multivault: ctx.config.multivault,
        predicateId: ctx.predicateId,
        publication: { chainId: DELEGATION_CHAIN_ID, delegation: signed },
      })
      if (publication.kind === 'pin-failed') {
        throw new Error(`The delegation to ${unsigned.delegate} is signed but could not be published: ${publication.reason}`)
      }
      const atoms = publication.parts.find((p) => p.kind === 'atoms')
      report?.({
        phase: 'publish-plan',
        atoms: atoms?.kind === 'atoms' ? atoms.atoms : null,
        triple: publication.parts.some((p) => p.kind === 'triple'),
      })
      const hashes: Hex[] = []
      for (const [i, call] of publication.calls.entries()) {
        hashes.push((await send(call, txProgress(report, publication.parts[i].kind === 'atoms' ? 'atoms' : 'triple'))).hash)
      }
      return hashes
    },
    [ready, send, activeKey],
  )

  /**
   * Revokes the wallet's changed relays, one `disableDelegation` transaction
   * each (the wallet is their delegator, ADR 0012), then signs and publishes
   * the new ones, each standing on the voice it passes on.
   */
  const applyRelays = useCallback(
    async (
      ctx: PublishedContext,
      voices: CarriedVoice[],
      revoke: SignedRelay[],
      sign: RelayToSign[],
      onProgress?: SaveProgress,
      saveRun: SaveRun = { hashes: [], done: 0 },
    ): Promise<Hex[]> => {
      const { wallet: carrier } = await ready()
      const { hashes } = saveRun
      for (const [i, { relay }] of revoke.entries()) {
        const report = reporter(onProgress, `revoke-relay:${i}`)
        hashes.push((await send(buildRevokeRelayCall({ carrierWallet: carrier, relay }), txProgress(report, 'disable'))).hash)
        unpublish([revoke[i].tripleId])
        saveRun.done += 1
        report?.({ phase: 'done' })
      }
      for (const [i, { parent, delegate, domainId, cap }] of sign.entries()) {
        const report = reporter(onProgress, `relay:${i}`)
        const voice = voices.find((v) => v.hash.toLowerCase() === parent.toLowerCase())
        if (!voice) throw new Error(`The voice ${parent} is no longer carried: reload the page.`)
        const unsigned = buildRelay({ config: ctx.config, parent: voice.leaf, carrierWallet: carrier, nextWallet: delegate, domainId, capPerQuest: cap })
        hashes.push(...(await signAndPublish(ctx, unsigned, report)))
        saveRun.done += 1
        report?.({ phase: 'done' })
      }
      return hashes
    },
    [ready, send, signAndPublish],
  )

  /**
   * After a save stopped midway: waits for the indexer to see what landed,
   * reads the delegations again, and plans the same edit against them.
   */
  const interrupted = useCallback(
    async ({
      total,
      rows,
      before,
      message,
      saveRun,
    }: {
      total: bigint
      rows: DelegateRow[]
      before: Hex[]
      message: string
      saveRun: SaveRun
    }): Promise<SaveOutcome> => {
      await refreshAfterTx(queryClient, saveRun.hashes)
      await refresh()
      const { data } = await refetch()
      if (data?.kind !== 'found') throw new Error(`${message}. Your delegations could not be read again: reload the page.`)
      const adopted = adoptSigned({ total, rows, before, current: data.delegations })
      const plan = planSave({ total, rows: adopted, current: data.delegations, voices: data.voices, relays: data.relays })
      if (plan.kind === 'invalid') throw new Error(`${message}. ${plan.reason}`)
      const left = { revoke: plan.revoke.length, sign: plan.sign.length, revokeRelays: plan.revokeRelays.length, signRelays: plan.signRelays.length }
      if (left.revoke + left.sign + left.revokeRelays + left.signRelays === 0) return { kind: 'saved' }
      return { kind: 'interrupted', message, done: saveRun.done, left, rows: adopted }
    },
    [queryClient, refresh, refetch],
  )

  /**
   * Saves the edited delegates: refuses an invalid split, a delegation before
   * the budget is funded (spec/plan/voting-account.md "Decided" 1), one that
   * would close a cycle (ADR 0017); then
   * revokes, signs and publishes the delegations, then the relays. A step
   * that fails after others landed ends the save `interrupted`: the chain and
   * the indexer are read again and the steps left are counted (finding 5); a
   * failure before any step landed is thrown.
   */
  const save = useCallback(
    async (
      { total, rows }: { total: bigint; rows: DelegateRow[] },
      /** Progress per step, ids as `saveSteps` names them (the profile's live panel). */
      onProgress?: SaveProgress,
    ): Promise<SaveOutcome> => {
      const found = query.data?.kind === 'found' ? query.data : null
      const current = found?.delegations ?? []
      const own = planDelegateChanges({ total, rows, current })
      if (own.kind === 'invalid') throw new Error(own.reason)
      const ctx = await publishable()
      const { wallet: owner, client: c } = await ready()
      const account = await deriveVotingAccount(DELEGATION_CHAIN_ID, owner)

      if (own.sign.length > 0) {
        if (scanFrom === null) throw new Error('QuestVoteEnforcer is not deployed on this network')
        const state = await readVotingAccountState(c, {
          wallet: owner,
          votingAccount: account.address,
          multivault: INTUITION.multivault,
          fromBlock: scanFrom,
        })
        if (setupStep(state) !== 'ready') throw new Error('Set up and fund your voting account before you sign a delegation.')
        const edges = await delegationEdges(ctx)
        for (const { delegate } of own.sign) {
          const cycle = findCycle(edges, { from: owner, to: delegate })
          if (cycle.cycle) throw new Error(`This delegation would close a loop: ${cycle.path.join(' → ')}.`)
        }
      }
      const voices = found?.voices ?? []
      const plan = planSave({ total, rows, current, voices, relays: found?.relays ?? [] })
      if (plan.kind === 'invalid') throw new Error(plan.reason)
      if (plan.signatures === 0 && plan.transactions === 0) throw new Error('Nothing changed.')

      const saveRun: SaveRun = { hashes: [], done: 0 }
      try {
        if (plan.revoke.length > 0) {
          const report = reporter(onProgress, 'revoke')
          saveRun.hashes.push(await revokeAll(plan.revoke.map((d) => d.delegation), report))
          unpublish(plan.revoke.map((d) => d.tripleId))
          saveRun.done += 1
          report?.({ phase: 'done' })
        }
        for (const [i, { delegate, domainId, cap }] of plan.sign.entries()) {
          const report = reporter(onProgress, `sign:${i}`)
          const unsigned = buildDelegation({
            config: ctx.config,
            ownerVotingAccount: account.address,
            ownerWallet: owner,
            delegateWallet: delegate,
            domainId,
            capPerQuest: cap,
          })
          saveRun.hashes.push(...(await signAndPublish(ctx, unsigned, report)))
          saveRun.done += 1
          report?.({ phase: 'done' })
        }
        await applyRelays(ctx, voices, plan.revokeRelays, plan.signRelays, onProgress, saveRun)
      } catch (error) {
        if (saveRun.done === 0) throw error
        const message = error instanceof Error ? error.message.split('\n')[0] : String(error)
        return interrupted({ total, rows, before: current.map((d) => d.hash), message, saveRun })
      }
      await refreshAfterTx(queryClient, saveRun.hashes)
      await refresh()
      return { kind: 'saved' }
    },
    [query.data, publishable, ready, scanFrom, revokeAll, signAndPublish, applyRelays, queryClient, refresh, interrupted],
  )

  /**
   * What "Pass on to my delegates" does for the carried voice `hash` (ADR
   * 0017): its relays at the current shares, as `planRelayChanges` plans them;
   * null without a delegate or when the voice is not carried.
   */
  const passOnPlan = useCallback(
    (hash: Hex): RelayChanges<SignedRelay> | null => {
      if (query.data?.kind !== 'found' || query.data.delegations.length === 0) return null
      const voice = query.data.voices.find((v) => v.hash.toLowerCase() === hash.toLowerCase())
      if (!voice) return null
      return planRelayChanges({ voices: [voice], shares: currentShares(query.data.delegations), live: query.data.relays })
    },
    [query.data],
  )

  /** Passes the carried voice `hash` on to the wallet's delegates: one signature per missing relay. */
  const passOn = useCallback(
    async (hash: Hex) => {
      const plan = passOnPlan(hash)
      if (!plan) throw new Error('You have no delegate to pass it on to.')
      if (plan.skipped.length > 0) throw new Error(skippedLine(plan.skipped[0]))
      const ctx = await publishable()
      const voices = query.data?.kind === 'found' ? query.data.voices : []
      const hashes = await applyRelays(ctx, voices, plan.revoke, plan.sign)
      await refreshAfterTx(queryClient, hashes)
      await refresh()
    },
    [passOnPlan, publishable, query.data, applyRelays, queryClient, refresh],
  )

  return {
    /** The domain "every quest": the collection the enforcer was deployed with. */
    collectionId: deployment.kind === 'deployed' ? deployment.config.collectionId : null,
    /** A Quest publisher shares new delegations: they ask for a signature only (ADR 0027). */
    publisher: deployment.kind === 'deployed' ? deployment.publisher : null,
    /** This browser signs for the voting account: delegations and revocations ask for no signature (ADR 0028). */
    browserKey: !!activeKey,
    data: query.data,
    isLoading: query.isLoading,
    error: query.error,
    save,
    revoke,
    passOnPlan,
    passOn,
  }
}
