import { findCanonicalAtomByLabel } from '@lib/intuition/atoms'
import { useMultivault, type TripleInput } from '@lib/intuition/multivault'
import type { TripleToCreate } from '@routes/app+/submit-hackathon/utils/types'
import { TAG_PREDICATE_LABEL } from 'app/consts'
import type { Hex } from 'viem'

const REQUIRED_ROLES = [
  'hackathon',
  'starts_on',
  'starts_on_date',
  'ends_on',
  'ends_on_date',
  'total_cash_prize',
  'total_cash_prize_amount',
  'buildproof_test',
] as const

const PRIZE_ROLES = [
  'first_place',
  'second_place',
  'third_place',
  'other_place_a',
  'other_place_b',
]

/**
 * Intuition V2 triple creation for the hackathon form.
 * The "has tag" predicate is the canonical V2 atom resolved by label on the
 * graph (V1 hard-coded vault id 3).
 */
export const useTripleCreation = () => {
  const { tripleIdOf, termExists, ensureTriples } = useMultivault()

  const checkTripleExists = async (
    subjectId: Hex,
    predicateId: Hex,
    objectId: Hex,
  ): Promise<Hex | null> => {
    const id = await tripleIdOf({ subjectId, predicateId, objectId })
    return (await termExists(id)) ? id : null
  }

  const resolveHasTagPredicate = async (): Promise<Hex> => {
    const atom = await findCanonicalAtomByLabel(TAG_PREDICATE_LABEL)
    if (!atom) {
      throw new Error(
        `No canonical "${TAG_PREDICATE_LABEL}" predicate found on Intuition`,
      )
    }
    return atom.term_id as Hex
  }

  const createTriples = async (
    atomIds: Record<string, Hex>,
  ): Promise<TripleToCreate[]> => {
    for (const role of REQUIRED_ROLES) {
      if (!atomIds[role]) throw new Error(`Missing required ID for ${role}`)
    }

    const hasTag = await resolveHasTagPredicate()
    const hackathon = atomIds['hackathon']

    const triples: TripleToCreate[] = [
      // Hackathon has tag "BuildProof test" → listed on the home page
      { subjectId: hackathon, predicateId: hasTag, objectId: atomIds['buildproof_test'] },
      { subjectId: hackathon, predicateId: atomIds['starts_on'], objectId: atomIds['starts_on_date'] },
      { subjectId: hackathon, predicateId: atomIds['ends_on'], objectId: atomIds['ends_on_date'] },
      {
        subjectId: hackathon,
        predicateId: atomIds['total_cash_prize'],
        objectId: atomIds['total_cash_prize_amount'],
      },
    ]

    for (const role of PRIZE_ROLES) {
      if (atomIds[role] && atomIds[`${role}_amount`]) {
        triples.push({
          subjectId: hackathon,
          predicateId: atomIds[role],
          objectId: atomIds[`${role}_amount`],
        })
      }
    }

    return triples
  }

  /** Creates every missing triple in one `createTriples` transaction (waits for it). */
  const batchCreateTriple = async (triples: TripleToCreate[]) => {
    const { ids, hash } = await ensureTriples(triples as TripleInput[])
    return { ids, hash }
  }

  return {
    checkTripleExists,
    createTriples,
    writeBatchCreateTriple: batchCreateTriple,
  }
}
