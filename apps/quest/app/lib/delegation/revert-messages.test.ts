// @vitest-environment node
import { encodeErrorResult, parseAbi, type AbiParameter, type Address, type Hex } from 'viem'
import { describe, expect, it } from 'vitest'

import { questScopeErrorsAbi } from './quest-scope-abi'
import { decodeRevert, revertMessage } from './revert-messages'

const WALLET: Address = '0x1111111111111111111111111111111111111111'
const OTHER: Address = '0x2222222222222222222222222222222222222222'
const QUEST: Hex = `0x${'0a'.repeat(32)}`
const TERM: Hex = `0x${'a1'.repeat(32)}`

const errorString = (reason: string) =>
  encodeErrorResult({ abi: parseAbi(['error Error(string)']), errorName: 'Error', args: [reason] })

const questScopeError = (errorName: string, args: readonly unknown[] = []) =>
  // the names and arities come from questScopeErrorsAbi itself
  encodeErrorResult({ abi: questScopeErrorsAbi, errorName, args } as Parameters<typeof encodeErrorResult>[0])

/** A plausible value of each ABI type the QuestScope errors use. */
const sample = (p: AbiParameter): unknown => {
  if (p.type === 'address') return WALLET
  if (p.type === 'bytes32') return QUEST
  if (p.type === 'bytes4') return '0x12345678'
  return 1n
}

/** 2026-12-09 14:00 UTC. */
const DEC_9 = 1_796_824_800n

describe('revertMessage: every revert a vote, a schedule or a revocation meets has a cause the user reads', () => {
  it('maps every QuestScope error, the Ownable2Step ones included', () => {
    for (const error of questScopeErrorsAbi) {
      const data = questScopeError(error.name, error.inputs.map(sample))
      expect(revertMessage(data), error.name).toEqual(expect.any(String))
    }
  })

  it('says when the delegation window opens, or that it closed', () => {
    const before = questScopeError('OutsideDelegationWindow', [QUEST, DEC_9, DEC_9 + 86_400n, DEC_9 - 1n])
    expect(revertMessage(before)).toBe('Delegated votes open on Dec 9, 2026, 14:00 UTC.')
    const after = questScopeError('OutsideDelegationWindow', [QUEST, DEC_9 - 86_400n, DEC_9, DEC_9 + 1n])
    expect(revertMessage(after)).toBe('Delegated votes closed on Dec 9, 2026, 14:00 UTC.')
  })

  it('names the voice already cast, the locked schedule and the admin role', () => {
    expect(revertMessage(questScopeError('VoiceAlreadyCast', [QUEST, WALLET]))).toBe(
      `The voice of ${WALLET} was already cast on this quest.`,
    )
    expect(revertMessage(questScopeError('ScheduleLocked', [QUEST, DEC_9]))).toBe(
      'The quest started on Dec 9, 2026, 14:00 UTC: its schedule can no longer change.',
    )
    expect(revertMessage(questScopeError('OwnableUnauthorizedAccount', [OTHER]))).toBe(
      `Only the quest admin sets the schedule; ${OTHER} is not the admin.`,
    )
  })

  it('names the curve a delegated deposit must use (ADR 0061)', () => {
    expect(revertMessage(questScopeError('CurveNotDefault', [2n, 1n]))).toBe(
      'Delegated votes deposit on the vault’s default curve (1), not on curve 2.',
    )
  })

  it('names a quest outside the collection, setSchedule included', () => {
    expect(revertMessage(questScopeError('QuestNotInCollection', [QUEST, TERM]))).toBe(
      'This quest is not in the Intuition.box Quest collection.',
    )
  })

  it('maps the enforcer reasons a delegated vote meets', () => {
    expect(revertMessage(errorString('ValueLteEnforcer:value-too-high'))).toBe(
      'A delegate casts at most 1 TRUST for each voice it carries.',
    )
    expect(revertMessage(errorString('AllowedMethodsEnforcer:method-not-allowed'))).toBe(
      'A delegate only deposits: withdrawing is left to the voice’s owner.',
    )
    expect(revertMessage(errorString('AllowedTargetsEnforcer:target-address-not-allowed'))).toBe(
      'A delegated vote only calls the MultiVault.',
    )
  })

  it('maps the framework and vault errors with a cause the user can act on', () => {
    const framework = (sig: string, name: string) =>
      // one argument-less error, named by its own signature
      encodeErrorResult({ abi: parseAbi([sig]), errorName: name } as Parameters<typeof encodeErrorResult>[0])
    expect(revertMessage(framework('error CannotUseADisabledDelegation()', 'CannotUseADisabledDelegation'))).toBe(
      'This delegation was revoked.',
    )
    expect(revertMessage(framework('error AlreadyDisabled()', 'AlreadyDisabled'))).toBe(
      'This delegation is already revoked.',
    )
    expect(revertMessage(framework('error MultiVault_SenderNotApproved()', 'MultiVault_SenderNotApproved'))).toBe(
      'Your voting account is not approved on the MultiVault yet: approve it, then retry.',
    )
    // selector 0x40a0e8d2, met on the fork when a floor was read at the wrong state
    expect(revertMessage(framework('error MultiVault_SlippageExceeded()', 'MultiVault_SlippageExceeded'))).toBe(
      'Prices moved since the vote was prepared: review the amounts and retry.',
    )
  })

  it('returns null when the revert speaks for itself or is unknown', () => {
    expect(revertMessage(errorString('something else'))).toBeNull()
    expect(revertMessage('0xdeadbeef')).toBeNull()
  })
})

describe('decodeRevert', () => {
  it('names an error with its arguments, an enforcer by its string, an unknown one by its selector', () => {
    expect(decodeRevert(questScopeError('VoiceAlreadyCast', [QUEST, WALLET]))).toBe(`VoiceAlreadyCast(${QUEST}, ${WALLET})`)
    expect(decodeRevert(errorString('ValueLteEnforcer:value-too-high'))).toBe('ValueLteEnforcer:value-too-high')
    expect(decodeRevert('0xdeadbeef')).toBe('Reverted with 0xdeadbeef')
  })
})
