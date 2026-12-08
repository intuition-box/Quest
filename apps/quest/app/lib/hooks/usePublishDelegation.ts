import { useCallback } from 'react'

import { encodePublication, preparePublication, type Publication } from '@lib/delegation/publication'
import type { PublishedContext } from '@lib/delegation/published-delegations'
import type { SaveProgressEvent, TxPart } from '@lib/delegation/save-steps'
import { hashDataToIPFS } from '@lib/utils/ipfs-utils'
import type { Hex } from 'viem'

import { useDelegationEnv, type TxProgress } from './useDelegationEnv'

/** Progress of the step being run. */
export type StepReport = (event: SaveProgressEvent) => void

/** One transaction of a step: its popup, then its broadcast. */
export const txProgress = (report: StepReport | undefined, part: TxPart): TxProgress => ({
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
 * Asks the Quest publisher to share `publication`; null when it is unavailable
 * here (not configured, out of funds, down), so the wallet publishes it.
 */
async function publishThroughServer(publication: Publication): Promise<PublisherAnswer | null> {
  const { description } = encodePublication(publication)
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

/**
 * Publishes a signed delegation, relay or manager link: by the Quest publisher
 * when there is one (ADR 0027), else by the wallet, which pins it and sends
 * the transactions. Returns the transactions' hashes.
 */
export function usePublishDelegation() {
  const { ready, send } = useDelegationEnv()
  return useCallback(
    async (ctx: PublishedContext, publication: Publication, report?: StepReport): Promise<Hex[]> => {
      const { client: c } = await ready()
      if (ctx.publisher) {
        report?.({ phase: 'publisher' })
        let answer: PublisherAnswer | null
        try {
          answer = await publishThroughServer(publication)
        } catch (e) {
          if (e instanceof PublisherRefusal) {
            throw new Error(`The delegation to ${publication.delegateWallet} is signed but the Quest publisher refused it: ${e.message}`)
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
      const plan = await preparePublication({
        client: c,
        pin: async (thing) => (await hashDataToIPFS(thing)).ipfsHash,
        multivault: ctx.config.multivault,
        predicateId: ctx.predicateId,
        publication,
      })
      if (plan.kind === 'pin-failed') {
        throw new Error(`The delegation to ${publication.delegateWallet} is signed but could not be published: ${plan.reason}`)
      }
      const atoms = plan.parts.find((p) => p.kind === 'atoms')
      report?.({ phase: 'publish-plan', atoms: atoms?.kind === 'atoms' ? atoms.atoms : null, triple: plan.parts.some((p) => p.kind === 'triple') })
      const hashes: Hex[] = []
      for (const [i, call] of plan.calls.entries()) {
        hashes.push((await send(call, txProgress(report, plan.parts[i].kind === 'atoms' ? 'atoms' : 'triple'))).hash)
      }
      return hashes
    },
    [ready, send],
  )
}
