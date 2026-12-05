import { multiVaultContract, publicClient } from '@server/viem'
import { hexToString, isHex, size, stringToHex, type Hex } from 'viem'

/**
 * On-chain existence checks against the Intuition V2 MultiVault.
 * Ids are deterministic bytes32 term ids:
 *  - atom id   = calculateAtomId(bytes(data))
 *  - triple id = calculateTripleId(subjectId, predicateId, objectId)
 * and existence is isTermCreated(id).
 */

export const isTermId = (id: unknown): id is Hex =>
  typeof id === 'string' && isHex(id) && size(id) === 32

async function fetchIPFSContent(cid: string): Promise<string> {
  try {
    const response = await fetch(`https://gateway.pinata.cloud/ipfs/${cid}`)
    const text = await response.text()
    return text
  } catch (error) {
    console.error('Error fetching IPFS content:', error)
    return ''
  }
}

async function processIPFSContent(
  content: string,
): Promise<{ decoded: string; raw: string | null }> {
  if (content.startsWith('Qm') || content.startsWith('ipfs://')) {
    const cid = content.startsWith('ipfs://')
      ? content.replace('ipfs://', '')
      : content
    const ipfsContent = await fetchIPFSContent(cid)
    if (ipfsContent) {
      try {
        if (ipfsContent.trim().startsWith('{')) {
          const jsonContent = JSON.parse(ipfsContent)
          return {
            decoded: jsonContent.name || ipfsContent,
            raw: content,
          }
        }
        return {
          decoded: ipfsContent,
          raw: content,
        }
      } catch (e) {
        console.error('Failed to parse JSON:', e)
        return {
          decoded: ipfsContent,
          raw: content,
        }
      }
    }
  }
  return {
    decoded: content,
    raw: null,
  }
}

async function atomIdOf(data: string): Promise<Hex> {
  return publicClient.readContract({
    ...multiVaultContract,
    functionName: 'calculateAtomId',
    args: [stringToHex(data)],
  })
}

async function termExists(id: Hex): Promise<boolean> {
  return publicClient.readContract({
    ...multiVaultContract,
    functionName: 'isTermCreated',
    args: [id],
  })
}

/** Atom data as a string, or the term id itself when it is not an atom (e.g. a nested triple). */
async function readAtomData(id: Hex): Promise<string> {
  const isAtom = await publicClient.readContract({
    ...multiVaultContract,
    functionName: 'isAtom',
    args: [id],
  })
  if (!isAtom) return id
  const data = await publicClient.readContract({
    ...multiVaultContract,
    functionName: 'atom',
    args: [id],
  })
  return hexToString(data)
}

export async function verifyAtom(
  value: string,
): Promise<{ exists: boolean; id: Hex | null }> {
  try {
    const id = await atomIdOf(value)
    return { exists: await termExists(id), id }
  } catch (error) {
    console.error('verifyAtom failed:', error)
    return { exists: false, id: null }
  }
}

export async function verifyTriple(
  subjectId: Hex,
  predicateId: Hex,
  objectId: Hex,
) {
  const tripleId = await publicClient.readContract({
    ...multiVaultContract,
    functionName: 'calculateTripleId',
    args: [subjectId, predicateId, objectId],
  })

  if (!(await termExists(tripleId))) {
    return { exists: false, id: tripleId }
  }

  const [subject, predicate, object] = await Promise.all([
    readAtomData(subjectId),
    readAtomData(predicateId),
    readAtomData(objectId),
  ])

  const [processedSubject, processedPredicate, processedObject] =
    await Promise.all([
      processIPFSContent(subject),
      processIPFSContent(predicate),
      processIPFSContent(object),
    ])

  return {
    exists: true,
    id: tripleId,
    atoms: {
      subject: processedSubject.decoded,
      predicate: processedPredicate.decoded,
      object: processedObject.decoded,
      rawObject: processedObject.raw,
    },
  }
}

export async function verifyHackathon(hackathonTitle: string) {
  const id = await atomIdOf(hackathonTitle)

  if (await termExists(id)) {
    const content = await readAtomData(id)
    return {
      exists: true,
      id,
      ipfsUrl: content.startsWith('ipfs://') ? content : null,
      content: await processIPFSContent(content),
    }
  }

  return {
    exists: false,
    id,
    ipfsUrl: null,
    content: null,
  }
}
