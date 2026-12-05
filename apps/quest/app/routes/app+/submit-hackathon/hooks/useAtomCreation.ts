import { useMultivault } from '@lib/intuition/multivault'
import type { Hex } from 'viem'

export type IpfsAtom = {
  '@context': string
  '@type': string
  name: string
  description?: string
  image?: string
}

export type IpfsAtomInput = {
  name: string
  description?: string
  image?: string
}

export type AtomInfo = {
  /** `ipfs://…` URI pinned through the Intuition pin API: the atom's data */
  ipfsHash: string
  /** bytes32 V2 term id (deterministic from the URI) */
  id: Hex
  /** whether the atom already exists on-chain */
  exists: boolean
}

export type AtomMapping = {
  [role: string]: AtomInfo
}

/**
 * Intuition V2 atom creation for the hackathon form.
 *
 * V2 atom ids are deterministic (`calculateAtomId(stringToHex(uri))`), and
 * Pinata returns the same CID for the same JSON, so re-used labels such as
 * "starts_on" map to the same atom and are never created twice.
 */
export const useAtomCreation = () => {
  const { atomIdFromUri, termExists, ensureAtoms } = useMultivault()

  const createAtomMapping = async (
    atomsWithRoles: Array<{ ipfsHash: string; role: string }>,
  ): Promise<AtomMapping> => {
    const entries = await Promise.all(
      atomsWithRoles.map(async ({ ipfsHash, role }) => {
        const id = await atomIdFromUri(ipfsHash)
        const exists = await termExists(id)
        return [role, { ipfsHash, id, exists }] as const
      }),
    )
    return Object.fromEntries(entries)
  }

  /** Creates every missing atom in a single `createAtoms` transaction. */
  const ensureAtomsExist = async (
    atomMapping: AtomMapping,
  ): Promise<AtomMapping> => {
    const roles = Object.keys(atomMapping)
    const { ids } = await ensureAtoms(roles.map((r) => atomMapping[r].ipfsHash))
    return Object.fromEntries(
      roles.map((role, i) => [
        role,
        { ...atomMapping[role], id: ids[i], exists: true },
      ]),
    )
  }

  return {
    createAtomMapping,
    ensureAtomsExist,
  }
}
