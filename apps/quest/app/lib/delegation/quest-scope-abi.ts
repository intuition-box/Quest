import { parseAbi } from 'viem'

/**
 * The `QuestScope` MVP surface the app calls (ADR 0048, 0049, 0050), in one
 * module so that the contract's final names are a one-file change.
 *
 * Copied from `contracts/src/QuestScope.sol` on `feat/quest-scope-mvp`
 * (de8b5090), before that branch was verified and merged; the fork test
 * deploys the compiled contract and checks every name here.
 */
export const questScopeAbi = parseAbi([
  'constructor(address multiVault, bytes32 bestOfId, uint64 delegationDelay, address admin)',
  'function DELEGATION_DELAY() view returns (uint64)',
  'function MAX_TERMS_PER_CALL() view returns (uint256)',
  'function owner() view returns (address)',
  'function pendingOwner() view returns (address)',
  'function setSchedule(bytes32 questId, uint64 start, uint64 end)',
  'function schedule(bytes32 questId) view returns (uint64 start, uint64 end)',
  'function castFlag(address delegationManager, bytes32 questId, address wallet) view returns (bool)',
  'event ScheduleSet(bytes32 indexed questId, uint64 start, uint64 end)',
  'event VoiceCast(address indexed delegationManager, bytes32 indexed questId, address indexed wallet, address redeemer)',
])

/** The errors `QuestScope` (and its `Ownable2Step`) revert with, for readable preflight reasons. */
export const questScopeErrorsAbi = parseAbi([
  'error OwnableUnauthorizedAccount(address account)',
  'error ScheduleLocked(bytes32 questId, uint64 start)',
  'error EmptyDelegationWindow(uint64 start, uint64 end)',
  'error QuestNotScheduled(bytes32 questId)',
  'error OutsideDelegationWindow(bytes32 questId, uint256 opensAt, uint256 closesAt, uint256 timestamp)',
  'error VoiceAlreadyCast(bytes32 questId, address wallet)',
  'error DelegateCannotRedeem(address redeemer, address wallet)',
  'error InvalidExecutionMode(bytes32 mode)',
  'error InvalidTermsLength(uint256 length)',
  'error InvalidTarget(address target)',
  'error InvalidMethod(bytes4 selector)',
  'error InvalidReceiver(address receiver, address wallet)',
  'error TermCountOutOfRange(uint256 count)',
  'error ArgsLengthMismatch(uint256 entries, uint256 termIds)',
  'error NotAQuestEntry(bytes32 termId, bytes32 entryId, bytes32 questId)',
  'error QuestNotInCollection(bytes32 questId, bytes32 collectionId)',
])
