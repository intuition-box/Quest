import { describe, expect, it } from 'vitest'

import { ENFORCER_MANIFESTS, loadQuestVoteEnforcer } from './deployments'

const VAULT = '0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91'

describe('loadQuestVoteEnforcer', () => {
  it('reports not-deployed for a chain with no manifest in apps/quest/deployments', () => {
    expect(ENFORCER_MANIFESTS[424242]).toBeUndefined()
    expect(loadQuestVoteEnforcer(424242, VAULT)).toEqual({ kind: 'not-deployed', chainId: 424242 })
  })

  it('loads the testnet deployment from apps/quest/deployments/13579.json', () => {
    const d = loadQuestVoteEnforcer(13579, VAULT)
    expect(d.kind).toBe('deployed')
    if (d.kind !== 'deployed') return
    expect(d.config.enforcer).toBe('0xEF4bf8cD70729BD1121011D25b58830fD52328C6')
    // the enforcer's deployment block, where the delegation log scans start
    expect(d.deployBlock).toBe(9_659_862n)
  })

  it('refuses the testnet manifest against another vault', () => {
    expect(loadQuestVoteEnforcer(13579, '0xF76d6976DeBFbB012ebc53e925BC4AEFCaA7C6c6').kind).toBe('invalid')
  })

  it('keys every shipped manifest by the chain id in its file name', () => {
    for (const key of Object.keys(ENFORCER_MANIFESTS)) expect(Number.isInteger(Number(key))).toBe(true)
  })
})
