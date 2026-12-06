// @vitest-environment node
import type { Address, Hex, PublicClient } from 'viem'
import { describe, expect, it } from 'vitest'

import { readCastBy } from './cast-history'
import { FRAMEWORK } from './framework'

const VOTING_ACCOUNT: Address = '0x1111111111111111111111111111111111111111'
const ZET: Address = '0x2222222222222222222222222222222222222222'
const SAULO: Address = '0x3333333333333333333333333333333333333333'
const TX1: Hex = `0x${'a1'.repeat(32)}`
const TX2: Hex = `0x${'B2'.repeat(32)}`

describe('readCastBy: who cast each delegated vote of a wallet (spec/plan/profile.md "Decided" 7)', () => {
  it('maps each transaction to the redeemer of its RedeemedDelegation, rooted at the voting account, scanned from the enforcer’s deployment', async () => {
    const seen: unknown[] = []
    const client = {
      getLogs: async (params: { address: Address; args: unknown; fromBlock: bigint }) => {
        seen.push(params)
        return [
          { transactionHash: TX1, args: { rootDelegator: VOTING_ACCOUNT, redeemer: ZET } },
          { transactionHash: TX2, args: { rootDelegator: VOTING_ACCOUNT, redeemer: SAULO } },
        ]
      },
    } as unknown as Pick<PublicClient, 'getLogs'> // only getLogs is reached
    const castBy = await readCastBy(client, { votingAccount: VOTING_ACCOUNT, fromBlock: 9_564_199n })
    expect(castBy).toEqual({ [TX1.toLowerCase()]: ZET, [TX2.toLowerCase()]: SAULO })
    expect(seen).toMatchObject([{ address: FRAMEWORK.delegationManager, args: { rootDelegator: VOTING_ACCOUNT }, fromBlock: 9_564_199n }])
  })

  it('skips a log without a transaction or a redeemer', async () => {
    const client = {
      getLogs: async () => [{ transactionHash: null, args: { redeemer: ZET } }, { transactionHash: TX1, args: {} }],
    } as unknown as Pick<PublicClient, 'getLogs'> // only getLogs is reached
    expect(await readCastBy(client, { votingAccount: VOTING_ACCOUNT, fromBlock: 0n })).toEqual({})
  })
})
