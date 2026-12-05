import { parseAbi } from 'viem'

/**
 * The `QuestScope` MVP surface the app calls (ADR 0048, 0049, 0050), in one
 * module so that the contract's final names are a one-file change.
 *
 * PROVISIONAL: written from ADRs 0048-0049 before the contract landed; the
 * view names (`schedules`, `isCast`) and error signatures are to be checked
 * against `contracts/src/QuestScope.sol` once `feat/quest-scope-mvp` merges.
 */
export const questScopeAbi = parseAbi([
  'constructor(address multiVault, bytes32 bestOfAtom, uint256 delay, address admin)',
  'function DELEGATION_DELAY() view returns (uint256)',
  'function MAX_TERMS_PER_CALL() view returns (uint256)',
  'function owner() view returns (address)',
  'function pendingOwner() view returns (address)',
  'function setSchedule(bytes32 questId, uint64 start, uint64 end)',
  'function schedules(bytes32 questId) view returns (uint64 start, uint64 end)',
  'function isCast(address delegationManager, bytes32 questId, address wallet) view returns (bool)',
  'event ScheduleSet(bytes32 indexed questId, uint64 start, uint64 end)',
  'event VoiceCast(address indexed delegationManager, bytes32 indexed questId, address indexed wallet, address redeemer)',
])

/** The errors `QuestScope` reverts with, for readable preflight reasons. */
export const questScopeErrorsAbi = parseAbi([
  'error OwnableUnauthorizedAccount(address account)',
  'error ScheduleLocked(bytes32 questId)',
  'error NoDelegationWindow(bytes32 questId, uint64 start, uint64 end)',
  'error QuestNotScheduled(bytes32 questId)',
  'error OutsideDelegationWindow(bytes32 questId, uint64 start, uint64 end)',
  'error VoiceAlreadyCast(bytes32 questId, address wallet)',
  'error DelegatedRedemption(address redeemer, address wallet)',
  'error InvalidExecutionMode(bytes32 mode)',
  'error InvalidTermsLength(uint256 length)',
  'error InvalidTarget(address target)',
  'error InvalidMethod(bytes4 selector)',
  'error InvalidReceiver(address receiver, address wallet)',
  'error TermCountOutOfRange(uint256 count)',
  'error ArgsLengthMismatch(uint256 entries, uint256 termIds)',
  'error NotAQuestEntry(bytes32 termId, bytes32 entryId, bytes32 questId)',
  'error QuestNotInCollection(bytes32 questId)',
  'error BatchLengthMismatch(uint256 termIds, uint256 curveIds, uint256 amounts)',
])
