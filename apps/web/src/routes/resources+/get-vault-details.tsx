import logger from '@/lib/logger'
import { json, LoaderFunctionArgs } from '@remix-run/node'
import { requireUserWallet } from '@/lib/auth.server'
import { getVaultDetails, isTermId } from '@/intuition/multivault.server'

export async function loader({ request }: LoaderFunctionArgs) {
  logger('request', request)
  const userWallet = await requireUserWallet(request)
  logger('userWallet', userWallet)
  const url = new URL(request.url)
  const contract = url.searchParams.get('contract')
  const vaultId = url.searchParams.get('vaultId')
  logger('vaultId', vaultId)

  if (!contract || !vaultId) {
    return json({ error: 'Missing contract or vaultId' }, { status: 400 })
  }

  // Intuition V2: vault ids are bytes32 term ids.
  if (!isTermId(vaultId)) {
    return json(
      { error: 'Invalid vaultId: expected a bytes32 term id' },
      { status: 400 },
    )
  }

  try {
    const vaultDetails = await getVaultDetails(
      contract,
      vaultId,
      userWallet as `0x${string}`,
    )
    logger('vaultDetails', vaultDetails)
    // return json({ vaultDetails })
    return json(vaultDetails)
  } catch (error) {
    logger('Failed to fetch vaultDetails', error)
    return json({ error: 'Failed to fetch vault details' }, { status: 500 })
  }
}
