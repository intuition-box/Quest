import {
  isTermId,
  verifyAtom,
  verifyHackathon,
  verifyTriple,
} from '@lib/utils/verify-blockchain'
import { json } from '@remix-run/node'

export async function action({ request }: { request: Request }) {
  const formData = await request.formData()
  const type = formData.get('type') as string

  switch (type) {
    case 'atom': {
      const value = (formData.get('value') as string | null) ?? ''
      if (!value) {
        return json({ exists: false, error: 'Missing atom value' }, { status: 400 })
      }
      return json(await verifyAtom(value))
    }

    case 'triple': {
      const subjectId = ((formData.get('subjectId') as string) ?? '').trim()
      const predicateId = ((formData.get('predicateId') as string) ?? '').trim()
      const objectId = ((formData.get('objectId') as string) ?? '').trim()

      // Intuition V2: term ids are bytes32 hex strings.
      if (![subjectId, predicateId, objectId].every(isTermId)) {
        return json(
          {
            exists: false,
            error:
              'Subject, predicate and object must be bytes32 term ids (0x + 64 hex chars)',
          },
          { status: 400 },
        )
      }

      try {
        return json(
          await verifyTriple(
            subjectId as `0x${string}`,
            predicateId as `0x${string}`,
            objectId as `0x${string}`,
          ),
        )
      } catch (error) {
        console.error('verifyTriple failed:', error)
        return json(
          { exists: false, error: 'Failed to verify triple' },
          { status: 500 },
        )
      }
    }

    case 'hackathon': {
      const title = (formData.get('title') as string | null) ?? ''
      if (!title) {
        return json(
          { exists: false, error: 'Missing hackathon title' },
          { status: 400 },
        )
      }
      try {
        return json(await verifyHackathon(title))
      } catch (error) {
        console.error('verifyHackathon failed:', error)
        return json(
          { exists: false, error: 'Failed to verify hackathon' },
          { status: 500 },
        )
      }
    }

    default:
      return json(
        { exists: false, error: 'Invalid verification type' },
        { status: 400 },
      )
  }
}
