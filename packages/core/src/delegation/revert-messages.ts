import { decodeErrorResult, formatEther, parseAbi, type Hex } from "viem";

import {
  DELEGATE_CLOSES,
  DELEGATE_OPENS,
  questVoteEnforcerErrorsAbi,
} from "./quest-vote-enforcer";

/**
 * Revert reasons a vote or a revocation can meet, and the cause the user
 * reads for each: standard
 * enforcers revert with `Error(string)`, the DelegationManager and the voting
 * account with custom errors (v1.3.0), `QuestVoteEnforcer` with its own, the
 * MultiVault with `MultiVault_SenderNotApproved` when the approval is missing
 * (selector 0xd76f6ff8) and `MultiVault_SlippageExceeded` when a floor is
 * missed (0x40a0e8d2), `MultiVault_HasCounterStake` when the receiver
 * holds the other side of the term (0x332c26cd), `MultiVault_RedeemerNotApproved`
 * when the voting account, approved for deposits only, tries to redeem (0x25d56e62),
 * `MultiVault_DepositBelowMinimumDeposit` when a line is under the vault's
 * minimum deposit (0xe219a6cd, ADR 0026). A delegation manager (a v1.3.0
 * MultiSigDeleGator) reverts `NotASigner` on a key it does not hold; the
 * EntryPoint v0.7 refuses a user operation with `FailedOp`, or
 * `FailedOpWithRevert` when the account's validation reverted, each reason
 * opening on its AA code.
 */
const revertAbi = [
  ...questVoteEnforcerErrorsAbi,
  ...parseAbi([
    "error MultiVault_SenderNotApproved()",
    "error MultiVault_SlippageExceeded()",
    "error MultiVault_HasCounterStake()",
    "error MultiVault_RedeemerNotApproved()",
    "error MultiVault_DepositBelowMinimumDeposit()",
    "error Error(string reason)",
    "error CannotUseADisabledDelegation()",
    "error AlreadyDisabled()",
    "error InvalidAuthority()",
    "error InvalidDelegate()",
    "error InvalidDelegator()",
    "error InvalidEOASignature()",
    "error InvalidERC1271Signature()",
    "error EmptySignature()",
    "error BatchDataLengthMismatch()",
    "error NotDelegationManager()",
    "error UnsupportedCallType(bytes1 callType)",
    "error UnsupportedExecType(bytes1 execType)",
    "error NotASigner()",
    "error FailedOp(uint256 opIndex, string reason)",
    "error FailedOpWithRevert(uint256 opIndex, string reason, bytes inner)",
  ]),
];

type Decoded = { errorName: string; args: readonly unknown[] };

function decode(data: Hex): Decoded | null {
  try {
    const { errorName, args } = decodeErrorResult({ abi: revertAbi, data });
    return { errorName, args: args ?? [] };
  } catch {
    // not one of the errors above: the caller falls back to the selector
    return null;
  }
}

/** A readable reason for a revert payload: the decoded error with its arguments, else its selector. */
export function decodeRevert(data: Hex): string {
  const decoded = decode(data);
  if (!decoded) return `Reverted with ${data.slice(0, 10)}`;
  if (decoded.errorName === "Error")
    return String((decoded.args[0] as string | undefined) ?? "");
  return decoded.args.length
    ? `${decoded.errorName}(${decoded.args.join(", ")})`
    : decoded.errorName;
}

/** A chain timestamp (seconds) as the app writes dates: `Dec 9, 2026, 14:00 UTC`. */
function utc(seconds: bigint): string {
  const text = new Date(Number(seconds) * 1000).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "UTC",
  });
  return `${text} UTC`;
}

const big = (value: unknown) => BigInt(String(value));
const trust = (wei: unknown) => `${formatEther(big(wei))} TRUST`;

const RELOAD =
  "Reload the page and retry; if it persists, the app built a call the enforcer refuses.";
const RESIGN = "Its signer must sign a new one.";

/** `Error(string)` reasons of the standard enforcers a Quest delegation carries (delegation-framework v1.3.0). */
const ENFORCER: Record<string, string> = {
  "TimestampEnforcer:expired-delegation": "This delegation has expired.",
  "TimestampEnforcer:early-delegation": "This delegation is not valid yet.",
  "AllowedMethodsEnforcer:method-not-allowed":
    "This vote calls a method the self-delegation does not allow.",
  "AllowedTargetsEnforcer:target-address-not-allowed":
    "A vote only calls the MultiVault.",
};

/** EntryPoint v0.7 refusals of a user operation, by the AA code its reason opens on. */
const ENTRY_POINT: Record<string, string> = {
  AA13: "The account could not be deployed with this operation. Reload the page and retry.",
  AA20: "The account is not deployed yet: set it up, then retry.",
  AA21: "The account cannot pay for this operation: top up its budget and retry.",
  AA22: "The operation expired before it was sent: retry.",
  AA23: "The account refused this operation while validating it.",
  AA24: "The account refused the operation’s signature: the key that signed it is not one of its signers.",
  AA25: "Another operation of this account went first: retry.",
};

const aaCode = (reason: unknown) => String(reason).slice(0, 4);

/** The cause of each custom error, from its arguments (names and order as in `revertAbi`). */
const CUSTOM: Record<string, (args: readonly unknown[]) => string> = {
  // QuestVoteEnforcer: the window and the use (ADRs 0004, 0005)
  OutsideDelegationWindow: ([, start, end, timestamp]) =>
    big(timestamp) < big(start) + DELEGATE_OPENS
      ? `Delegated votes on this quest open on ${utc(big(start) + DELEGATE_OPENS)}.`
      : `Delegated votes on this quest closed on ${utc(big(end) - DELEGATE_CLOSES)}.`,
  DelegationAlreadyUsed: () =>
    "This delegation was already used on this quest.",
  CapExceeded: ([value, cap]) =>
    `This vote sends ${trust(value)} through a delegation capped at ${trust(cap)} per quest.`,
  DelegateCannotRedeem: () =>
    "A delegate only deposits: withdrawing is left to the voice’s owner.",
  CurveNotDefault: ([curveId, defaultCurveId]) =>
    `Delegated votes deposit on the vault’s default curve (${String(defaultCurveId)}), not on curve ${String(curveId)}.`,
  // QuestVoteEnforcer: the quest and its schedule (ADRs 0002, 0008)
  QuestNotInDomain: () => "This quest is outside the delegation’s domain.",
  QuestNotInCollection: () =>
    "This quest is not in the Intuition.box Quest collection.",
  NotAQuestEntry: () =>
    "One of these positions is not on an entry of this quest.",
  NotAnAdmin: ([account]) =>
    `This quest’s schedule is held by ${String(account)}, who is not a listed admin.`,
  ScheduleNotHeld: () =>
    "This quest’s schedule is no longer held by an admin: delegated votes are closed until it is.",
  ScheduleAtomMissing: () =>
    "This quest has no timestamp schedule: delegated votes need one.",
  ScheduleTripleMissing: () =>
    "This quest has no timestamp schedule: delegated votes need one.",
  ScheduleTripleNotPositive: () =>
    `This quest’s schedule is not a claim the enforcer reads. ${RELOAD}`,
  InvalidTimestamp: () =>
    "This quest’s schedule is not a timestamp: delegated votes need one.",
  // QuestVoteEnforcer: the call itself
  InvalidTarget: () => "A vote only calls the MultiVault.",
  InvalidMethod: () =>
    "A vote only deposits on, or withdraws from, the MultiVault.",
  InvalidReceiver: ([, wallet]) =>
    `A vote is credited to the voice’s owner, ${String(wallet)}, and no one else.`,
  InvalidExecutionMode: () => `A vote is one call at a time. ${RELOAD}`,
  TermCountOutOfRange: ([count]) =>
    `One vote names 1 to 32 entries, not ${String(count)}.`,
  ArgsLengthMismatch: () =>
    `The vote’s entries do not match its positions. ${RELOAD}`,
  CurveCountMismatch: () =>
    `The vote names fewer curves than entries. ${RELOAD}`,
  InvalidTermsLength: () => `This delegation’s terms are malformed. ${RESIGN}`,
  // QuestVoteEnforcer: its owner and deployment
  OwnableUnauthorizedAccount: ([account]) =>
    `Only the enforcer’s owner lists admins; ${String(account)} is not the owner.`,
  OwnableInvalidOwner: () =>
    "The enforcer cannot be given to the zero address.",
  RenounceDisabled: () =>
    "The enforcer’s ownership cannot be renounced, only transferred.",
  ZeroAddress: () => "The enforcer needs a non-zero address.",
  ZeroTermId: () =>
    "The enforcer needs the collection, best of, starts_on and ends_on atoms.",
  TooManyAdmins: ([count, max]) =>
    `The enforcer lists at most ${String(max)} admins at deployment, not ${String(count)}.`,
  AdminUnchanged: ([admin, listed]) =>
    `${String(admin)} is already ${listed ? "listed" : "not listed"}.`,
  // DelegationManager, voting account, MultiVault
  CannotUseADisabledDelegation: () => "This delegation was revoked.",
  AlreadyDisabled: () => "This delegation is already revoked.",
  InvalidDelegate: () => "This delegation was given to another wallet.",
  InvalidDelegator: () => "Only the delegation’s signer can revoke it.",
  InvalidAuthority: () =>
    "This relay does not follow the delegation it claims to carry.",
  InvalidEOASignature: () =>
    "A delegation in this chain has an invalid signature.",
  InvalidERC1271Signature: () =>
    "A delegation in this chain has an invalid signature.",
  EmptySignature: () => "A delegation in this chain is not signed.",
  // QuestVoteEnforcer: the manager link and the delegate link (ADRs 0033, 0039)
  ManagerLinkNotFromVotingAccount: ([delegator, votingAccount]) =>
    `A manager link is signed by the wallet’s voting account, ${String(votingAccount)}, not by ${String(delegator)}.`,
  DelegateLinkDisabled: () =>
    "The delegate revoked the delegation manager this delegation names: it must be signed again for the delegate’s new one.",
  // Delegation manager (MultiSigDeleGator) and EntryPoint
  NotASigner: () => "This key is not a signer of the delegation manager.",
  MultiVault_SenderNotApproved: () =>
    "The voting account is not approved on the MultiVault: its owner approves it, then retry.",
  MultiVault_SlippageExceeded: () =>
    "Prices moved since the vote was prepared: review the amounts and retry.",
  MultiVault_RedeemerNotApproved: () =>
    "The voting account only deposits for its wallet: the wallet withdraws its own positions.",
  MultiVault_HasCounterStake: () =>
    "The voice’s owner holds the other side of this entry: it is withdrawn before this side is staked.",
  MultiVault_DepositBelowMinimumDeposit: () =>
    "A deposit in this vote is under the MultiVault’s minimum deposit: raise the cap or change the split.",
};

/** The user-facing cause of a revert, or null when its reason speaks for itself or is unknown. */
export function revertMessage(data: Hex): string | null {
  const decoded = decode(data);
  if (!decoded) return null;
  if (decoded.errorName === "Error")
    return ENFORCER[String(decoded.args[0])] ?? null;
  if (decoded.errorName === "FailedOp")
    return ENTRY_POINT[aaCode(decoded.args[1])] ?? null;
  if (decoded.errorName === "FailedOpWithRevert") {
    // the inner revert is the cause when we read it; args[2] is the ABI `bytes inner`, which viem decodes to Hex
    const inner = revertMessage(decoded.args[2] as Hex);
    return inner ?? ENTRY_POINT[aaCode(decoded.args[1])] ?? null;
  }
  return CUSTOM[decoded.errorName]?.(decoded.args) ?? null;
}

/**
 * The cause of a redemption that reverts with no data while a root voting
 * account holds less than its executions send: the account's value transfer
 * fails without a reason (finding C7, `simulateRedemption`).
 */
export const BUDGET_SHORT_MESSAGE =
  "The owner’s budget no longer covers this vote.";
