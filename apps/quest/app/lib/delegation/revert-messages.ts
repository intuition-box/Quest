import { decodeErrorResult, parseAbi, type Hex } from 'viem'

import { questScopeErrorsAbi } from './quest-scope-abi'

/**
 * Revert reasons a vote, a schedule or a revocation can meet, and the cause
 * the user reads for each, as `wallet-errors.ts` names wallet failures:
 * enforcers revert with `Error(string)`, the DelegationManager and the voting
 * account with custom errors (v1.3.0), `QuestScope` with its own
 * (`quest-scope-abi.ts`), the MultiVault with `MultiVault_SenderNotApproved`
 * when the approval is missing (selector 0xd76f6ff8) and
 * `MultiVault_SlippageExceeded` when a floor is missed (0x40a0e8d2), both seen on the fork.
 */
const revertAbi = [
  ...questScopeErrorsAbi,
  ...parseAbi([
    'error MultiVault_SenderNotApproved()',
    'error MultiVault_SlippageExceeded()',
    'error Error(string reason)',
    'error CannotUseADisabledDelegation()',
    'error AlreadyDisabled()',
    'error InvalidAuthority()',
    'error InvalidDelegate()',
    'error InvalidDelegator()',
    'error InvalidEOASignature()',
    'error InvalidERC1271Signature()',
    'error EmptySignature()',
    'error BatchDataLengthMismatch()',
    'error NotDelegationManager()',
    'error UnsupportedCallType(bytes1 callType)',
    'error UnsupportedExecType(bytes1 execType)',
  ]),
]

type Decoded = { errorName: string; args: readonly unknown[] }

function decode(data: Hex): Decoded | null {
  try {
    const { errorName, args } = decodeErrorResult({ abi: revertAbi, data })
    return { errorName, args: args ?? [] }
  } catch {
    return null
  }
}

/** A readable reason for a revert payload: the decoded error with its arguments, else its selector. */
export function decodeRevert(data: Hex): string {
  const decoded = decode(data)
  if (!decoded) return `Reverted with ${data.slice(0, 10)}`
  if (decoded.errorName === 'Error') return String(decoded.args[0] ?? '')
  return decoded.args.length ? `${decoded.errorName}(${decoded.args.join(', ')})` : decoded.errorName
}

/** A chain timestamp (seconds) as the app writes dates: `Dec 9, 2026, 14:00 UTC`. */
function utc(seconds: unknown): string {
  const date = new Date(Number(seconds) * 1000)
  const text = date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'UTC',
  })
  return `${text} UTC`
}

const RELOAD = 'Reload the page and retry; if it persists, the app built a call QuestScope refuses.'

/** Enforcer `Error(string)` reasons a delegated vote meets (delegation-framework v1.3.0 sources). */
const ENFORCER: Record<string, string> = {
  'ValueLteEnforcer:value-too-high': 'A delegate casts at most 1 TRUST for each voice it carries.',
  'AllowedMethodsEnforcer:method-not-allowed': 'A delegate only deposits: withdrawing is left to the voice’s owner.',
  'AllowedTargetsEnforcer:target-address-not-allowed': 'A delegated vote only calls the MultiVault.',
}

/** The cause of each custom error, from its arguments (names and order as in `revertAbi`). */
const CUSTOM: Record<string, (args: readonly unknown[]) => string> = {
  // QuestScope: the session (ADR 0043, 0049)
  QuestNotScheduled: () => 'This quest has no schedule yet: delegated votes open once the admin sets one.',
  OutsideDelegationWindow: ([, opensAt, closesAt, timestamp]) =>
    BigInt(String(timestamp)) < BigInt(String(opensAt))
      ? `Delegated votes open on ${utc(opensAt)}.`
      : `Delegated votes closed on ${utc(closesAt)}.`,
  EmptyDelegationWindow: () =>
    'This schedule leaves no delegation window: the quest must last longer than the delegation delay.',
  ScheduleLocked: ([, start]) => `The quest started on ${utc(start)}: its schedule can no longer change.`,
  ZeroQuestId: () => 'No quest is selected.',
  QuestNotInCollection: () => 'This quest is not in the Intuition.box Quest collection.',
  // QuestScope: the voice (ADR 0041, 0042)
  VoiceAlreadyCast: ([, wallet]) => `The voice of ${String(wallet)} was already cast on this quest.`,
  DelegateCannotRedeem: () => 'A delegate only deposits: withdrawing is left to the voice’s owner.',
  // QuestScope: the call (ADR 0048, 0061)
  CurveNotDefault: ([curveId, defaultCurveId]) =>
    `Delegated votes deposit on the vault’s default curve (${String(defaultCurveId)}), not on curve ${String(curveId)}.`,
  CurveCountMismatch: () => `The vote names fewer curves than entries. ${RELOAD}`,
  InvalidTarget: () => 'A delegated vote only calls the MultiVault.',
  InvalidMethod: () => 'A delegated vote only deposits on, or withdraws from, the MultiVault.',
  InvalidReceiver: ([, wallet]) => `A vote is credited to the voice’s owner, ${String(wallet)}, and no one else.`,
  InvalidExecutionMode: () => `A vote is one call at a time. ${RELOAD}`,
  TermCountOutOfRange: ([count]) => `One vote names 1 to 32 entries, not ${String(count)}.`,
  ArgsLengthMismatch: () => `The vote’s entries do not match its positions. ${RELOAD}`,
  NotAQuestEntry: () => 'One of these positions is not on an entry of this quest.',
  InvalidTermsLength: () => 'This delegation’s QuestScope terms are malformed: its owner must sign a new one.',
  // QuestScope: the admin role and the deployment (ADR 0061)
  OwnableUnauthorizedAccount: ([account]) =>
    `Only the quest admin sets the schedule; ${String(account)} is not the admin.`,
  OwnableInvalidOwner: () => 'QuestScope cannot be given to the zero address.',
  RenounceDisabled: () => 'The quest admin role cannot be renounced, only transferred.',
  ZeroAddress: () => 'QuestScope needs a MultiVault address.',
  ZeroTermId: () => 'QuestScope needs the best of and collection atoms.',
  ZeroDelay: () => 'QuestScope needs a delegation delay above zero.',
  // DelegationManager, voting account, MultiVault
  CannotUseADisabledDelegation: () => 'This delegation was revoked.',
  AlreadyDisabled: () => 'This delegation is already revoked.',
  InvalidDelegate: () => 'This delegation was given to another wallet.',
  InvalidDelegator: () => 'Only the delegation’s signer can revoke it.',
  InvalidAuthority: () => 'This relay does not follow the delegation it claims to carry.',
  InvalidEOASignature: () => 'A delegation in this chain has an invalid signature.',
  InvalidERC1271Signature: () => 'A delegation in this chain has an invalid signature.',
  EmptySignature: () => 'A delegation in this chain is not signed.',
  MultiVault_SenderNotApproved: () =>
    'Your voting account is not approved on the MultiVault yet: approve it, then retry.',
  MultiVault_SlippageExceeded: () => 'Prices moved since the vote was prepared: review the amounts and retry.',
}

/** The user-facing cause of a revert, or null when its reason speaks for itself or is unknown. */
export function revertMessage(data: Hex): string | null {
  const decoded = decode(data)
  if (!decoded) return null
  if (decoded.errorName === 'Error') return ENFORCER[String(decoded.args[0])] ?? null
  return CUSTOM[decoded.errorName]?.(decoded.args) ?? null
}
