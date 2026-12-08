import { getAddress, type Address } from 'viem'
import { describe, expect, it } from 'vitest'

import { ATLAS, countAtlasSignals, readAtlasRows, type AtlasRows } from './atlas-signals'

const addr = (n: number): Address => getAddress(`0x${n.toString(16).padStart(40, '0')}`)
const [MAX, ANA, SAULO, ZET, EVE] = [1, 2, 3, 4, 5].map(addr)
const isMember = (a: string) => a === MAX || a === ANA
const held = (...accounts: string[]) => accounts.map((account_id) => ({ account_id }))

describe('countAtlasSignals', () => {
  it('counts an attester’s trust only when the attester itself holds the triple', () => {
    const rows: AtlasRows = {
      trust: [
        // Max trusts Saulo and holds it; Eve only staked on Max's claim
        { subject: { type: 'Account', data: MAX }, object: { data: SAULO }, positions: held(MAX, EVE) },
        // Ana's claim, which Ana no longer holds
        { subject: { type: 'Account', data: ANA }, object: { data: SAULO }, positions: held(EVE) },
      ],
      skill: [],
    }
    expect(countAtlasSignals(rows, [SAULO], isMember)[SAULO].trust).toEqual({ all: 1, members: 1 })
  })

  it('counts every holder of the shared (I, trusts, delegate) triple, once, and never the delegate itself', () => {
    const rows: AtlasRows = {
      trust: [
        { subject: { type: 'Thing', data: 'ipfs://i' }, object: { data: SAULO.toLowerCase() }, positions: held(MAX.toLowerCase(), EVE, SAULO) },
        { subject: { type: 'Account', data: MAX }, object: { data: SAULO }, positions: held(MAX) },
      ],
      skill: [],
    }
    expect(countAtlasSignals(rows, [SAULO], isMember)[SAULO].trust).toEqual({ all: 2, members: 1 })
  })

  it('counts the Governance skill for and against, from members and from everyone', () => {
    const rows: AtlasRows = {
      trust: [],
      skill: [{ subject: { data: SAULO }, positions: held(MAX, EVE, SAULO), counter_positions: held(ANA) }],
    }
    expect(countAtlasSignals(rows, [SAULO, ZET], isMember)).toEqual({
      [SAULO]: { trust: { all: 0, members: 0 }, governance: { for: { all: 2, members: 1 }, against: { all: 1, members: 1 } } },
      [ZET]: { trust: { all: 0, members: 0 }, governance: { for: { all: 0, members: 0 }, against: { all: 0, members: 0 } } },
    })
  })

  it('ignores rows about an account that was not asked for, or that is no account', () => {
    const rows: AtlasRows = {
      trust: [
        { subject: { type: 'Account', data: MAX }, object: { data: EVE }, positions: held(MAX) },
        { subject: { type: 'Thing', data: 'x' }, object: { data: 'ipfs://thing' }, positions: held(MAX) },
        { subject: null, object: null, positions: [] },
      ],
      skill: [{ subject: { data: null }, positions: held(MAX), counter_positions: [] }],
    }
    expect(countAtlasSignals(rows, [SAULO], isMember)[SAULO].trust.all).toBe(0)
  })
})

describe('readAtlasRows', () => {
  it('asks once, for both spellings of each address, with Atlas’s predicates and the skill by label', async () => {
    const asked: Array<Record<string, unknown>> = []
    const rows = await readAtlasRows(async (_q, variables) => {
      asked.push(variables)
      return { trust: [], skill: [] }
    }, [SAULO, SAULO])
    expect(rows).toEqual({ trust: [], skill: [] })
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ trusts: ATLAS.trusts, skilledIn: ATLAS.skilledIn, skill: 'governance' })
    expect(asked[0].delegates).toEqual([...new Set([SAULO, SAULO.toLowerCase()])])
  })

  it('rejects an answer that is not the two lists', async () => {
    await expect(readAtlasRows(async () => ({ trust: [{}] }), [SAULO])).rejects.toThrow()
  })
})
