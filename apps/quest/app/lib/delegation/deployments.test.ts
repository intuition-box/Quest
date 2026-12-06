import { describe, expect, it } from 'vitest'

import { ENFORCER_MANIFESTS, loadQuestVoteEnforcer } from './deployments'

const VAULT = '0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91'

describe('loadQuestVoteEnforcer', () => {
  it('reports not-deployed for a chain with no manifest in apps/quest/deployments', () => {
    expect(ENFORCER_MANIFESTS[424242]).toBeUndefined()
    expect(loadQuestVoteEnforcer(424242, VAULT)).toEqual({ kind: 'not-deployed', chainId: 424242 })
  })

  it('keys every shipped manifest by the chain id in its file name', () => {
    for (const key of Object.keys(ENFORCER_MANIFESTS)) expect(Number.isInteger(Number(key))).toBe(true)
  })
})
