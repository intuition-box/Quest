import { getUser } from '@server/auth'
import { PublisherError, publishDelegation } from '@server/publisher'
import { json, type ActionFunctionArgs } from '@remix-run/node'
import { getAddress } from 'viem'
import { z } from 'zod'

const bodySchema = z.object({
  /** The publication's JSON, as `encodePublication` writes it in the pinned Thing's description. */
  payload: z.string().min(2).max(20_000),
})

/**
 * POST { payload } → { publisher, tripleId, atoms, triple, transactions }
 * The Quest publisher shares a signed delegation or relay on the graph with
 * its own wallet (ADR 0027). 503 when it is not available here: the app then
 * publishes from the signer's wallet, as before.
 */
export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, { status: 405 })
  const user = await getUser(request)
  if (!user) return json({ error: 'Connect your wallet first.' }, { status: 401 })
  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return json({ error: 'Invalid request.' }, { status: 400 })
  try {
    return json(await publishDelegation(parsed.data.payload, getAddress(user.wallet.address)))
  } catch (e) {
    if (e instanceof PublisherError) return json({ error: e.message }, { status: e.status })
    console.error('[publisher] publish failed', e)
    return json({ error: 'The Quest publisher could not publish it.' }, { status: 500 })
  }
}
