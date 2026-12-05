import { MEMBER_ORGS, MEMBER_PREDICATES } from '@consts/general'
import { QUEST_TRIPLES_ORDER_BY } from '@lib/hooks/useQuestTriples'
import {
  GET_TRIPLES_WITH_POSITIONS,
  positionsAddress,
  useCurveId,
  useIntuitionQuery,
  type GetTriplesWithPositionsData,
  type GetTriplesWithPositionsVars,
} from '@lib/intuition'
import { findCanonicalAtomByLabel } from '@lib/intuition/atoms'
import { useMultivault } from '@lib/intuition/multivault'
import { hashDataToIPFS } from '@lib/utils/ipfs-utils'
import { useCallback } from 'react'
import { getAddress, type Hex } from 'viem'

/** Every membership claim: (account, is member of, intuition.box), from anyone. */
export const MEMBERSHIP_WHERE = {
  predicate: { label: { _in: MEMBER_PREDICATES } },
  object: { label: { _in: MEMBER_ORGS } },
  subject: { type: { _eq: 'Account' } },
}

/** Membership claims with stakes (and the visitor's own positions), for voting. */
export function useMembershipClaims(userAddress?: string) {
  const curveId = useCurveId()
  return useIntuitionQuery<GetTriplesWithPositionsData, GetTriplesWithPositionsVars>(
    ['membership-claims'],
    GET_TRIPLES_WITH_POSITIONS,
    {
      where: MEMBERSHIP_WHERE,
      address: positionsAddress(userAddress),
      curveId,
      limit: 500,
      orderBy: QUEST_TRIPLES_ORDER_BY,
    },
    { live: true },
  )
}

/** Existing atom for a label, or a newly pinned Thing to create. */
async function labelUri(label: string): Promise<{ id?: Hex; uri?: string }> {
  const atom = await findCanonicalAtomByLabel(label)
  if (atom) return { id: atom.term_id as Hex }
  return { uri: (await hashDataToIPFS({ name: label })).ipfsHash }
}

/**
 * Anyone: claims (account, is member of, intuition.box) and stakes FOR on it.
 * - New claim: one createTriples transaction paying the fee + `stake`; the
 *   excess is deposited on the FOR side.
 * - Existing claim: a FOR deposit of `stake`.
 * A missing account atom costs one more transaction before that.
 * The account atom's data is the checksummed address, like the indexer's
 * Account atoms. Approval is separate: an approver still has to stake FOR.
 */
export function useNominate() {
  const { ensureAtoms, ensureTriples, deposit } = useMultivault()
  return useCallback(
    async (address: string, stake: bigint) => {
      const account = getAddress(address)
      const [pred, org] = await Promise.all([
        labelUri(MEMBER_PREDICATES[0]),
        labelUri(MEMBER_ORGS[0]),
      ])
      const uris = [account, pred.uri, org.uri].filter(Boolean) as string[]
      const atoms = await ensureAtoms(uris)
      const ids = atoms.ids
      let i = 0
      const accountId = ids[i++]
      const predId = pred.id ?? ids[i++]
      const orgId = org.id ?? ids[i++]
      const res = await ensureTriples(
        [{ subjectId: accountId, predicateId: predId, objectId: orgId }],
        { stake },
      )
      const tripleId = res.ids[0]
      let hash: Hex | undefined = res.hash ?? atoms.hash
      if (!res.created.includes(tripleId) && stake > 0n) hash = (await deposit(tripleId, stake)).hash
      return { tripleId, created: res.created.includes(tripleId), hash }
    },
    [ensureAtoms, ensureTriples, deposit],
  )
}
