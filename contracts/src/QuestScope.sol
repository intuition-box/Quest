// SPDX-License-Identifier: MIT
// Pinned to 0.8.23, the version the Delegation Framework v1.3.0 pins in CaveatEnforcer and Types.
pragma solidity 0.8.23;

import {CaveatEnforcer} from "@delegation-framework/enforcers/CaveatEnforcer.sol";
import {ModeCode} from "@delegation-framework/utils/Types.sol";
import {ExecutionLib} from "@erc7579/lib/ExecutionLib.sol";
import {ModeLib, CallType, ExecType, CALLTYPE_SINGLE, EXECTYPE_DEFAULT} from "@erc7579/lib/ModeLib.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";

import {IMultiVault} from "./interfaces/IMultiVault.sol";

/// @title QuestScope
/// @notice ERC-7710 caveat enforcer for the Intuition.box Quest liquid vote (spec ch. 5.5). It
///         lets a delegation move TRUST only on entries of quests of one collection, only to the
///         voice owner's wallet; a delegate (any redeemer other than that wallet) may only
///         deposit, only inside the quest's delegation window, and only while nothing was
///         deposited on the voice for the quest through the system (the cast flag).
/// @dev Adapted from Mission 10's `GraphDomainScope`. It sits on the root link of a voice's
///      chain only: the self-delegation or the voice delegation, never a relay (ADR 0046).
///      Terms and args are ADR 0048; the schedule and its admin ADR 0043 and 0049; the cast flag
///      ADR 0042. Graph checks read live MultiVault state; the redeemer-supplied `_args` only name
///      the quest and entry atoms, and every term id is recomputed with `calculateTripleId`
///      before it is trusted. The cast flag is keyed by `msg.sender` (the DelegationManager), like
///      the framework's stateful enforcers.
contract QuestScope is CaveatEnforcer, Ownable2Step {
    using ModeLib for ModeCode;

    ////////////////////////////// Types //////////////////////////////

    /// @notice Signed caveat terms, `abi.encode(wallet, collectionId)`.
    /// @param wallet The voice owner's wallet: the only receiver allowed, the cast flag key, and
    ///        the redeemer whose executions count as the owner's.
    /// @param collectionId The quest collection atom (`Intuition.box Quest`).
    struct Terms {
        address wallet;
        bytes32 collectionId;
    }

    /// @notice A quest's session, in Unix seconds (ADR 0043). `end == 0` means unscheduled.
    /// @param start 00:00 UTC of the quest's `starts_on`.
    /// @param end 23:59:59 UTC of the quest's `ends_on`.
    struct Schedule {
        uint64 start;
        uint64 end;
    }

    ////////////////////////////// Custom errors //////////////////////////////

    /// @notice The MultiVault passed to the constructor is the zero address.
    error ZeroAddress();
    /// @notice The `best of` or collection atom id passed to the constructor is zero.
    error ZeroTermId();
    /// @notice The delegation delay passed to the constructor is zero.
    error ZeroDelay();
    /// @notice The execution is not a single call in default execution mode.
    error InvalidExecutionMode(ModeCode mode);
    /// @notice The terms are not exactly `TERMS_LENGTH` bytes.
    error InvalidTermsLength(uint256 length);
    /// @notice The execution does not target the MultiVault.
    error InvalidTarget(address target);
    /// @notice The execution is not deposit, depositBatch, redeem or redeemBatch.
    error InvalidMethod(bytes4 selector);
    /// @notice The execution credits another account than the voice owner's wallet.
    error InvalidReceiver(address receiver, address wallet);
    /// @notice The execution carries no term id or more than `MAX_TERMS_PER_CALL`.
    error TermCountOutOfRange(uint256 count);
    /// @notice The args name a different number of entries than the execution has term ids.
    error ArgsLengthMismatch(uint256 entries, uint256 termIds);
    /// @notice The term id is neither `(entry, best of, quest)` nor its counter-triple.
    error NotAQuestEntry(bytes32 termId, bytes32 entryId, bytes32 questId);
    /// @notice `(quest, best of, collection)` does not exist on the MultiVault.
    error QuestNotInCollection(bytes32 questId, bytes32 collectionId);
    /// @notice A delegated execution calls `redeem` or `redeemBatch` (ADR 0048).
    error DelegateCannotRedeem(address redeemer, address wallet);
    /// @notice A delegated execution names a quest with no schedule (ADR 0043).
    error QuestNotScheduled(bytes32 questId);
    /// @notice A delegated execution runs outside `[start + DELEGATION_DELAY, end]` (ADR 0043).
    error OutsideDelegationWindow(bytes32 questId, uint256 opensAt, uint256 closesAt, uint256 timestamp);
    /// @notice A delegated execution names a voice already cast on the quest (ADR 0042).
    error VoiceAlreadyCast(bytes32 questId, address wallet);
    /// @notice `setSchedule` would leave no delegation window: `end <= start + DELEGATION_DELAY`.
    error EmptyDelegationWindow(uint64 start, uint64 end);
    /// @notice `setSchedule` would overwrite a schedule whose start has passed (ADR 0049).
    error ScheduleLocked(bytes32 questId, uint64 start);
    /// @notice `setSchedule` names the zero quest id (ADR 0061).
    error ZeroQuestId();
    /// @notice A delegated deposit names another curve than the MultiVault's default (ADR 0061).
    error CurveNotDefault(uint256 curveId, uint256 defaultCurveId);
    /// @notice The admin role cannot be renounced (ADR 0061).
    error RenounceDisabled();
    /// @notice A delegated deposit batch carries fewer curve ids than term ids.
    error CurveCountMismatch(uint256 curves, uint256 termIds);

    ////////////////////////////// Events //////////////////////////////

    /// @notice The admin wrote a quest's schedule.
    /// @param questId The quest atom id.
    /// @param start The session start, Unix seconds.
    /// @param end The session end, Unix seconds.
    event ScheduleSet(bytes32 indexed questId, uint64 start, uint64 end);

    /// @notice The first deposit through the system on a voice for a quest: from now on no
    ///         delegate may cast that voice on that quest (ADR 0042).
    /// @param delegationManager The DelegationManager that called the hook (flag namespace).
    /// @param questId The quest atom id.
    /// @param wallet The voice owner's wallet.
    /// @param redeemer Who cast it: the owner's wallet, or the delegate that redeemed the chain.
    event VoiceCast(
        address indexed delegationManager, bytes32 indexed questId, address indexed wallet, address redeemer
    );

    ////////////////////////////// State //////////////////////////////

    /// @notice Byte length of `abi.encode(Terms)`.
    uint256 public constant TERMS_LENGTH = 64;
    /// @notice Most term ids one execution may carry; bounds the only loop.
    uint256 public constant MAX_TERMS_PER_CALL = 32;

    /// @notice The MultiVault every vote must target and every check reads.
    IMultiVault public immutable MULTI_VAULT;
    /// @notice The `best of` predicate atom.
    bytes32 public immutable BEST_OF_ID;
    /// @notice The quest collection atom (`Intuition.box Quest`): only its quests get a schedule.
    bytes32 public immutable COLLECTION_ID;
    /// @notice Seconds after a quest's start before delegates may cast (ADR 0043: 5 days).
    uint64 public immutable DELEGATION_DELAY;

    /// @dev questId => its session.
    mapping(bytes32 => Schedule) private _schedules;

    /// @dev delegationManager => questId => wallet => a deposit went through the system.
    mapping(address => mapping(bytes32 => mapping(address => bool))) private _castFlags;

    ////////////////////////////// Constructor //////////////////////////////

    /// @notice Deploys the caveat for one MultiVault, one `best of` predicate, one collection and
    ///         one delay.
    /// @param _multiVault The Intuition MultiVault.
    /// @param _bestOfId The `best of` predicate atom id.
    /// @param _collectionId The quest collection atom id; `setSchedule` accepts only its quests.
    /// @param _delegationDelay Seconds from a quest's start to its delegation window.
    /// @param _admin The quest admin wallet allowed to write schedules (ADR 0049).
    constructor(
        IMultiVault _multiVault,
        bytes32 _bestOfId,
        bytes32 _collectionId,
        uint64 _delegationDelay,
        address _admin
    ) Ownable(_admin) {
        if (address(_multiVault) == address(0)) revert ZeroAddress();
        if (_bestOfId == bytes32(0) || _collectionId == bytes32(0)) revert ZeroTermId();
        if (_delegationDelay == 0) revert ZeroDelay();
        MULTI_VAULT = _multiVault;
        BEST_OF_ID = _bestOfId;
        COLLECTION_ID = _collectionId;
        DELEGATION_DELAY = _delegationDelay;
    }

    ////////////////////////////// External functions //////////////////////////////

    /// @notice Writes a quest's session. Delegates may cast from `start + DELEGATION_DELAY` to
    ///         `end`, both included; the owner's own votes are never timed.
    /// @dev Only the admin, only for a quest of `COLLECTION_ID` (read live: `(quest, best of,
    ///      collection)` exists). A schedule may be rewritten while `block.timestamp` is before
    ///      the start already stored, never after (ADR 0049). A first write may name a start
    ///      already past: the window then opens as soon as `start + DELEGATION_DELAY` is reached
    ///      (ADR 0061).
    /// @param _questId The quest atom id.
    /// @param _start 00:00 UTC of the quest's `starts_on`, Unix seconds.
    /// @param _end 23:59:59 UTC of the quest's `ends_on`, Unix seconds.
    function setSchedule(bytes32 _questId, uint64 _start, uint64 _end) external onlyOwner {
        if (_questId == bytes32(0)) revert ZeroQuestId();
        if (uint256(_end) <= uint256(_start) + DELEGATION_DELAY) revert EmptyDelegationWindow(_start, _end);
        Schedule storage stored_ = _schedules[_questId];
        // forge-lint: disable-next-line(block-timestamp) - day-scale windows; seconds of drift do not matter
        if (stored_.end != 0 && block.timestamp >= stored_.start) revert ScheduleLocked(_questId, stored_.start);
        if (!MULTI_VAULT.isTermCreated(MULTI_VAULT.calculateTripleId(_questId, BEST_OF_ID, COLLECTION_ID))) {
            revert QuestNotInCollection(_questId, COLLECTION_ID);
        }
        stored_.start = _start;
        stored_.end = _end;
        emit ScheduleSet(_questId, _start, _end);
    }

    /// @notice A quest's session.
    /// @param _questId The quest atom id.
    /// @return start_ The session start, Unix seconds (0 when unscheduled).
    /// @return end_ The session end, Unix seconds (0 when unscheduled).
    function schedule(bytes32 _questId) external view returns (uint64 start_, uint64 end_) {
        Schedule memory schedule_ = _schedules[_questId];
        (start_, end_) = (schedule_.start, schedule_.end);
    }

    /// @notice Whether a deposit went through the system on a voice for a quest: once set, no
    ///         delegate may cast that voice on that quest. Never cleared.
    /// @param _delegationManager The DelegationManager the deposit went through.
    /// @param _questId The quest atom id.
    /// @param _wallet The voice owner's wallet.
    /// @return cast_ True once the voice was cast on the quest.
    function castFlag(address _delegationManager, bytes32 _questId, address _wallet)
        external
        view
        returns (bool cast_)
    {
        cast_ = _castFlags[_delegationManager][_questId][_wallet];
    }

    ////////////////////////////// Public functions //////////////////////////////

    /// @notice Always reverts: the admin role can be transferred (two steps), never renounced,
    ///         so new quests can always be scheduled (ADR 0061).
    function renounceOwnership() public pure override {
        revert RenounceDisabled();
    }

    /// @notice Checks the root link of a voice's chain before its execution; sets the voice's
    ///         cast flag on a deposit.
    /// @dev Order (spec ch. 5.5): 1. single default mode, MultiVault target, vote selector,
    ///      receiver == wallet; 4a. a delegate does not redeem; 2. each term id is
    ///      `(entry, best of, quest)` or its counter-triple; 3. `(quest, best of, collection)`
    ///      exists; 4b. a delegate is inside the quest's window; 5. a delegate finds the flag
    ///      unset; 6. a deposit sets the flag. External calls are view calls to the immutable
    ///      MultiVault; the one write follows them and nothing is called after it.
    /// @param _terms abi-encoded `Terms`, signed by the delegator.
    /// @param _args abi-encoded `(bytes32 questId, bytes32[] entryIds)` from the redeemer; untrusted.
    /// @param _mode The execution mode; only single call type, default exec type.
    /// @param _executionCalldata The packed single execution (target, value, callData).
    /// @param _redeemer The account that called `redeemDelegations`.
    function beforeHook(
        bytes calldata _terms,
        bytes calldata _args,
        ModeCode _mode,
        bytes calldata _executionCalldata,
        bytes32,
        address,
        address _redeemer
    ) public override {
        _validateMode(_mode);
        Terms memory terms_ = getTermsInfo(_terms);
        (bool isDeposit_, bytes32[] memory termIds_, uint256[] memory curveIds_) =
            _decodeVote(_executionCalldata, terms_.wallet);
        (bytes32 questId_, bytes32[] memory entryIds_) = getArgsInfo(_args);
        if (entryIds_.length != termIds_.length) revert ArgsLengthMismatch(entryIds_.length, termIds_.length);

        bool delegated_ = _redeemer != terms_.wallet;
        if (delegated_) {
            if (!isDeposit_) revert DelegateCannotRedeem(_redeemer, terms_.wallet);
            _validateCurves(curveIds_, termIds_.length);
        }

        _validateEntries(termIds_, entryIds_, questId_);
        if (!MULTI_VAULT.isTermCreated(MULTI_VAULT.calculateTripleId(questId_, BEST_OF_ID, terms_.collectionId))) {
            revert QuestNotInCollection(questId_, terms_.collectionId);
        }

        bool cast_ = _castFlags[msg.sender][questId_][terms_.wallet];
        if (delegated_) {
            _validateWindow(questId_);
            if (cast_) revert VoiceAlreadyCast(questId_, terms_.wallet);
        }
        if (isDeposit_ && !cast_) {
            _castFlags[msg.sender][questId_][terms_.wallet] = true;
            emit VoiceCast(msg.sender, questId_, terms_.wallet, _redeemer);
        }
    }

    /// @notice Decodes and length-checks caveat terms.
    /// @param _terms abi-encoded `Terms`.
    /// @return terms_ The decoded terms.
    function getTermsInfo(bytes calldata _terms) public pure returns (Terms memory terms_) {
        if (_terms.length != TERMS_LENGTH) revert InvalidTermsLength(_terms.length);
        terms_ = abi.decode(_terms, (Terms));
    }

    /// @notice Decodes redeemer args.
    /// @param _args abi-encoded `(bytes32 questId, bytes32[] entryIds)`.
    /// @return questId_ The quest atom id.
    /// @return entryIds_ The entry atom id behind each term id of the execution, in order.
    function getArgsInfo(bytes calldata _args) public pure returns (bytes32 questId_, bytes32[] memory entryIds_) {
        (questId_, entryIds_) = abi.decode(_args, (bytes32, bytes32[]));
    }

    ////////////////////////////// Private functions //////////////////////////////

    /// @dev Single call type and default exec type only, as the calldata decoding assumes and as
    ///      `AllowedMethodsEnforcer` and `ValueLteEnforcer` require.
    function _validateMode(ModeCode _mode) private pure {
        (CallType callType_, ExecType execType_,,) = _mode.decode();
        if (!(callType_ == CALLTYPE_SINGLE) || !(execType_ == EXECTYPE_DEFAULT)) revert InvalidExecutionMode(_mode);
    }

    /// @dev Check 1: target, selector, receiver and term count. `deposit` is
    ///      `(receiver, termId, curveId, minShares)`, `redeem` `(receiver, termId, curveId, shares,
    ///      minAssets)`, the batch methods `(receiver, termIds, curveIds, amounts, bounds)`: the
    ///      first two words are read, the rest is the vault's to check. Whatever arrays the vault
    ///      iterates, every term id it can touch is in `termIds_`, which checks 2 and 3 cover.
    function _decodeVote(bytes calldata _executionCalldata, address _wallet)
        private
        view
        returns (bool isDeposit_, bytes32[] memory termIds_, uint256[] memory curveIds_)
    {
        (address target_,, bytes calldata callData_) = ExecutionLib.decodeSingle(_executionCalldata);
        if (target_ != address(MULTI_VAULT)) revert InvalidTarget(target_);

        // forge-lint: disable-next-line(unsafe-typecast) - selector extraction truncates by design
        bytes4 selector_ = bytes4(callData_);
        address receiver_;
        if (selector_ == IMultiVault.deposit.selector || selector_ == IMultiVault.redeem.selector) {
            isDeposit_ = selector_ == IMultiVault.deposit.selector;
            termIds_ = new bytes32[](1);
            curveIds_ = new uint256[](1);
            (receiver_, termIds_[0], curveIds_[0]) = abi.decode(callData_[4:], (address, bytes32, uint256));
        } else if (selector_ == IMultiVault.depositBatch.selector || selector_ == IMultiVault.redeemBatch.selector) {
            isDeposit_ = selector_ == IMultiVault.depositBatch.selector;
            (receiver_, termIds_, curveIds_) = abi.decode(callData_[4:], (address, bytes32[], uint256[]));
        } else {
            revert InvalidMethod(selector_);
        }

        if (receiver_ != _wallet) revert InvalidReceiver(receiver_, _wallet);
        if (termIds_.length == 0 || termIds_.length > MAX_TERMS_PER_CALL) revert TermCountOutOfRange(termIds_.length);
    }

    /// @dev Check 2, per term id. Bounded by `MAX_TERMS_PER_CALL` in `_decodeVote`.
    function _validateEntries(bytes32[] memory _termIds, bytes32[] memory _entryIds, bytes32 _questId) private view {
        uint256 length_ = _termIds.length;
        for (uint256 i_; i_ < length_; ++i_) {
            bytes32 entryTriple_ = MULTI_VAULT.calculateTripleId(_entryIds[i_], BEST_OF_ID, _questId);
            if (_termIds[i_] != entryTriple_ && _termIds[i_] != MULTI_VAULT.getCounterIdFromTripleId(entryTriple_)) {
                revert NotAQuestEntry(_termIds[i_], _entryIds[i_], _questId);
            }
        }
    }

    /// @dev Check 4c (ADR 0061): the curve id paired with each term id of a delegated deposit is
    ///      the vault's default, read live (governance-configurable). The loop runs over the term
    ///      count, at most `MAX_TERMS_PER_CALL`; a curve array shorter than the term ids is
    ///      refused, and extra curve ids pair with no term (the vault refuses both).
    function _validateCurves(uint256[] memory _curveIds, uint256 _termCount) private view {
        if (_curveIds.length < _termCount) revert CurveCountMismatch(_curveIds.length, _termCount);
        (, uint256 defaultCurveId_) = MULTI_VAULT.getBondingCurveConfig();
        for (uint256 i_; i_ < _termCount; ++i_) {
            if (_curveIds[i_] != defaultCurveId_) revert CurveNotDefault(_curveIds[i_], defaultCurveId_);
        }
    }

    /// @dev Check 4b: the quest has a schedule and `start + DELEGATION_DELAY <= now <= end`.
    function _validateWindow(bytes32 _questId) private view {
        Schedule memory schedule_ = _schedules[_questId];
        if (schedule_.end == 0) revert QuestNotScheduled(_questId);
        uint256 opensAt_ = uint256(schedule_.start) + DELEGATION_DELAY;
        // forge-lint: disable-next-line(block-timestamp) - day-scale windows; seconds of drift do not matter
        if (block.timestamp < opensAt_ || block.timestamp > schedule_.end) {
            revert OutsideDelegationWindow(_questId, opensAt_, schedule_.end, block.timestamp);
        }
    }
}
