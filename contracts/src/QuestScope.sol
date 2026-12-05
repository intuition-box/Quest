// SPDX-License-Identifier: MIT
// Pinned to 0.8.23, the version the Delegation Framework v1.3.0 pins in CaveatEnforcer and Types.
pragma solidity 0.8.23;

import {CaveatEnforcer} from "@delegation-framework/enforcers/CaveatEnforcer.sol";
import {ModeCode} from "@delegation-framework/utils/Types.sol";
import {ExecutionLib} from "@erc7579/lib/ExecutionLib.sol";
import {ModeLib, CallType, ExecType, CALLTYPE_SINGLE, EXECTYPE_DEFAULT} from "@erc7579/lib/ModeLib.sol";

import {IMultiVault} from "./interfaces/IMultiVault.sol";

/// @title QuestScope
/// @notice ERC-7710 caveat enforcer for the Intuition.box Quest liquid vote (spec ch. 5.5). It
///         lets a delegation move TRUST only to validated entries of active quests, only to the
///         voice owner's wallet, only in a phase that allows the redeemer; it records which
///         account used each voice first on each quest (the lock), bounds a delegate's
///         redemptions by the shares delegated deposits added (ADR 0025, 0027) and a delegate's
///         deposits by a net budget per quest (ADR 0026).
/// @dev Adapted from Mission 10's `GraphDomainScope`. Every graph check reads live MultiVault
///      state; the redeemer-supplied `_args` only name the quest and entry atoms, and every id
///      is recomputed with `calculateTripleId` before it is trusted. Terms and args layouts are
///      ADR 0016; phase, lock and counting rules ADR 0017. All state is keyed by `msg.sender`
///      (the DelegationManager) like the framework's stateful enforcers. The counters are keyed
///      by wallet, not by delegation, and every link of a chain runs this caveat on the same
///      execution: they move once per execution, on the first link's `beforeHook` and the last
///      link's `afterHook` (ADR 0017).
contract QuestScope is CaveatEnforcer {
    using ModeLib for ModeCode;

    ////////////////////////////// Types //////////////////////////////

    /// @notice Signed caveat terms. `wallet`, `collectionId` and `verifier` are the same on every
    ///         link of one voice's chain; `budget` differs (voice delegations and relays carry one).
    /// @param wallet The voice owner's wallet: the only receiver allowed, and the lock key.
    /// @param collectionId The quest collection atom (`Intuition.box Quest`).
    /// @param verifier The account whose positions activate quests, validate entries and set phases.
    /// @param budget The most TRUST, net, delegates may move from the voice per quest (ADR 0026);
    ///        1 TRUST on voice delegations and relays, 0 (no cap) on self-delegations and leaves.
    struct Terms {
        address wallet;
        bytes32 collectionId;
        address verifier;
        uint256 budget;
    }

    /// @notice A decoded vote move: one entry per term id of the call.
    /// @param isRedemption Whether the call is `redeem` or `redeemBatch`.
    /// @param value The TRUST the call sends (deposits).
    /// @param termIds The term ids moved.
    /// @param curveIds The curve id of each term.
    /// @param amounts The TRUST deposited, or the shares burned, on each term.
    struct VoteMove {
        bool isRedemption;
        uint256 value;
        bytes32[] termIds;
        uint256[] curveIds;
        uint256[] amounts;
    }

    /// @notice A delegated execution between its first `beforeHook` and its last `afterHook`.
    /// @param executionHash `keccak256(redeemer, executionCalldata)`: which execution is open.
    /// @param links The links whose `beforeHook` ran and whose `afterHook` has not.
    /// @param settling Whether an `afterHook` of the execution ran: no link may join after that.
    /// @param walletBalance The wallet's native balance at the first `beforeHook` (redemptions).
    struct OpenExecution {
        bytes32 executionHash;
        uint128 links;
        bool settling;
        uint256 walletBalance;
    }

    /// @notice The phase of a quest, read from the verifier's position (ADR 0008).
    enum Phase {
        None,
        DirectVotes,
        Delegates,
        Deliberation
    }

    /// @notice The lock a phase writes (ADR 0023): phases 1 and 2 share the voting lock;
    ///         phase 3 starts from a fresh deliberation lock.
    enum Stage {
        Voting,
        Deliberation
    }

    ////////////////////////////// Custom errors //////////////////////////////

    /// @notice A constructor address argument is zero.
    error ZeroAddress();
    /// @notice A constructor term id argument is zero.
    error ZeroTermId();
    /// @notice Two phase atoms passed to the constructor are the same.
    error DuplicatePhaseAtom();
    /// @notice The phase predicate or a phase atom equals `best of` or the phase predicate.
    error DuplicateTermId();
    /// @notice The execution is not a single call in default execution mode.
    error InvalidExecutionMode(ModeCode mode);
    /// @notice The terms are not exactly `TERMS_LENGTH` bytes.
    error InvalidTermsLength(uint256 length);
    /// @notice The execution does not target the MultiVault.
    error InvalidTarget(address target);
    /// @notice The execution is not deposit, redeem, depositBatch or redeemBatch.
    error InvalidMethod(bytes4 selector);
    /// @notice The execution credits another account than the voice owner's wallet.
    error InvalidReceiver(address receiver, address wallet);
    /// @notice The execution carries no term id or more than `MAX_TERMS_PER_CALL`.
    error TermCountOutOfRange(uint256 count);
    /// @notice The args name a different number of entries than the execution has term ids.
    error ArgsLengthMismatch(uint256 entries, uint256 termIds);
    /// @notice The term id is neither `(entry, best of, quest)` nor its counter-triple.
    error NotAQuestEntry(bytes32 termId, bytes32 entryId, bytes32 questId);
    /// @notice The verifier holds no position on `(quest, best of, collection)`.
    error QuestNotActive(bytes32 questId);
    /// @notice The verifier holds no position on `(entry, best of, quest)`.
    error EntryNotValidated(bytes32 entryId, bytes32 questId);
    /// @notice The verifier holds no position on any phase triple of the quest: it takes no vote.
    error NoActivePhase(bytes32 questId);
    /// @notice The verifier holds positions on more than one phase triple of the quest.
    error AmbiguousPhase(bytes32 questId);
    /// @notice The phase allows only the voice owner's wallet to redeem.
    error RedeemerNotOwner(address redeemer, address wallet, Phase phase);
    /// @notice Another account already used this voice on this quest, in this lock stage.
    error VoiceHeldByAnother(bytes32 questId, address wallet, Stage stage, address holder);
    /// @notice The batch arrays the caveat reads differ in length from the term ids.
    error BatchLengthMismatch(uint256 termIds, uint256 curveIds, uint256 amounts);
    /// @notice A delegate's redemption burns more shares than delegated deposits left on the
    ///         term (ADR 0025), after the count was capped to the wallet's shares (ADR 0027).
    /// @param termId The term redeemed.
    /// @param curveId Its curve.
    /// @param shares The shares the redemption burns.
    /// @param count The delegated shares available on the term.
    error RedemptionExceedsDelegatedShares(bytes32 termId, uint256 curveId, uint256 shares, uint256 count);
    /// @notice A delegated deposit takes the voice's net amount on the quest above a link's budget.
    error BudgetExceeded(bytes32 questId, address wallet, uint256 net, uint256 budget);
    /// @notice A hook names another execution than the one open on the wallet: a second execution
    ///         started between another's hooks, or an `afterHook` came without a `beforeHook`.
    error ExecutionMismatch(address wallet);
    /// @notice An identical execution tried to join one that has started settling: it was nested
    ///         inside another's hooks, by a caveat or redeemer re-entering `redeemDelegations`.
    error NestedExecution(address wallet);

    ////////////////////////////// Events //////////////////////////////

    /// @notice A voice was used for the first time on a quest in a lock stage; `holder` alone may
    ///         move it in that stage now.
    /// @param delegationManager The DelegationManager that called the hook (lock namespace).
    /// @param questId The quest atom id.
    /// @param wallet The voice owner's wallet.
    /// @param stage The lock taken: `Voting` (phases 1-2) or `Deliberation` (phase 3).
    /// @param holder The redeemer who took the voice.
    event VoiceLocked(
        address indexed delegationManager, bytes32 indexed questId, address indexed wallet, Stage stage, address holder
    );

    /// @notice The shares delegated deposits left on a term of a voice changed (ADR 0025, 0027).
    /// @param delegationManager The DelegationManager that called the hook (namespace).
    /// @param questId The quest atom id.
    /// @param wallet The voice owner's wallet.
    /// @param termId The term.
    /// @param curveId Its curve.
    /// @param count The new count: the most shares a delegate may redeem there.
    event DelegatedSharesSet(
        address indexed delegationManager,
        bytes32 indexed questId,
        address indexed wallet,
        bytes32 termId,
        uint256 curveId,
        uint256 count
    );

    /// @notice The net TRUST delegates moved from a voice on a quest changed (ADR 0026).
    /// @param delegationManager The DelegationManager that called the hook (namespace).
    /// @param questId The quest atom id.
    /// @param wallet The voice owner's wallet.
    /// @param net The new net amount: deposits in, minus what redemptions paid the wallet.
    event DelegatedNetSet(
        address indexed delegationManager, bytes32 indexed questId, address indexed wallet, uint256 net
    );

    ////////////////////////////// State //////////////////////////////

    /// @notice Byte length of `abi.encode(Terms)`.
    uint256 public constant TERMS_LENGTH = 128;
    /// @notice Most term ids one execution may carry; bounds the only loop (ADR 0016).
    uint256 public constant MAX_TERMS_PER_CALL = 32;

    /// @notice The MultiVault every vote must target and every check reads.
    IMultiVault public immutable MULTI_VAULT;
    /// @notice The `best of` predicate atom.
    bytes32 public immutable BEST_OF_ID;
    /// @notice The phase predicate atom (ADR 0008).
    bytes32 public immutable PHASE_PREDICATE_ID;
    /// @notice The phase 1 atom: direct votes.
    bytes32 public immutable DIRECT_VOTES_PHASE_ID;
    /// @notice The phase 2 atom: delegates.
    bytes32 public immutable DELEGATES_PHASE_ID;
    /// @notice The phase 3 atom: deliberation.
    bytes32 public immutable DELIBERATION_PHASE_ID;

    /// @dev delegationManager => questId => wallet => stage => the account that used the voice first.
    mapping(address => mapping(bytes32 => mapping(address => mapping(Stage => address)))) private _lockHolders;

    /// @dev delegationManager => questId => wallet => termId => curveId => shares delegated
    ///      deposits left (ADR 0025).
    mapping(address => mapping(bytes32 => mapping(address => mapping(bytes32 => mapping(uint256 => uint256))))) private
        _delegatedShares;

    /// @dev delegationManager => questId => wallet => net TRUST delegates moved (ADR 0026).
    mapping(address => mapping(bytes32 => mapping(address => uint256))) private _delegatedNet;

    /// @dev delegationManager => wallet => the delegated execution between its hooks. Ordinary
    ///      storage: solc 0.8.23 has no transient storage. Cleared by the last `afterHook`.
    mapping(address => mapping(address => OpenExecution)) private _openExecutions;

    /// @dev delegationManager => wallet => termId => curveId => the wallet's shares before an
    ///      open delegated deposit, plus one (0 = no snapshot). Cleared by the last `afterHook`.
    mapping(address => mapping(address => mapping(bytes32 => mapping(uint256 => uint256)))) private _shareSnapshots;

    ////////////////////////////// Constructor //////////////////////////////

    /// @notice Deploys the caveat for one MultiVault and one phase vocabulary.
    /// @param _multiVault The Intuition MultiVault.
    /// @param _bestOfId The `best of` predicate atom id.
    /// @param _phasePredicateId The phase predicate atom id.
    /// @param _directVotesPhaseId The phase 1 atom id.
    /// @param _delegatesPhaseId The phase 2 atom id.
    /// @param _deliberationPhaseId The phase 3 atom id.
    constructor(
        IMultiVault _multiVault,
        bytes32 _bestOfId,
        bytes32 _phasePredicateId,
        bytes32 _directVotesPhaseId,
        bytes32 _delegatesPhaseId,
        bytes32 _deliberationPhaseId
    ) {
        if (address(_multiVault) == address(0)) revert ZeroAddress();
        if (
            _bestOfId == bytes32(0) || _phasePredicateId == bytes32(0) || _directVotesPhaseId == bytes32(0)
                || _delegatesPhaseId == bytes32(0) || _deliberationPhaseId == bytes32(0)
        ) revert ZeroTermId();
        if (
            _directVotesPhaseId == _delegatesPhaseId || _delegatesPhaseId == _deliberationPhaseId
                || _directVotesPhaseId == _deliberationPhaseId
        ) revert DuplicatePhaseAtom();
        if (
            _phasePredicateId == _bestOfId || _directVotesPhaseId == _bestOfId || _delegatesPhaseId == _bestOfId
                || _deliberationPhaseId == _bestOfId || _directVotesPhaseId == _phasePredicateId
                || _delegatesPhaseId == _phasePredicateId || _deliberationPhaseId == _phasePredicateId
        ) revert DuplicateTermId();

        MULTI_VAULT = _multiVault;
        BEST_OF_ID = _bestOfId;
        PHASE_PREDICATE_ID = _phasePredicateId;
        DIRECT_VOTES_PHASE_ID = _directVotesPhaseId;
        DELEGATES_PHASE_ID = _delegatesPhaseId;
        DELIBERATION_PHASE_ID = _deliberationPhaseId;
    }

    ////////////////////////////// External functions //////////////////////////////

    /// @notice Who used a voice first on a quest in a lock stage, under one DelegationManager.
    /// @param _delegationManager The DelegationManager the lock was taken through.
    /// @param _questId The quest atom id.
    /// @param _wallet The voice owner's wallet.
    /// @param _stage `Voting` (phases 1-2) or `Deliberation` (phase 3).
    /// @return holder_ The holder, or the zero address while the voice is unused in that stage.
    function lockHolder(address _delegationManager, bytes32 _questId, address _wallet, Stage _stage)
        external
        view
        returns (address holder_)
    {
        holder_ = _lockHolders[_delegationManager][_questId][_wallet][_stage];
    }

    /// @notice The shares delegated deposits left on a term of a voice: the most a delegate may
    ///         redeem there, before the cap to the wallet's shares (ADR 0025, 0027).
    /// @param _delegationManager The DelegationManager the deposits went through.
    /// @param _questId The quest atom id.
    /// @param _wallet The voice owner's wallet.
    /// @param _termId The term.
    /// @param _curveId Its curve.
    /// @return count_ The count.
    function delegatedShares(
        address _delegationManager,
        bytes32 _questId,
        address _wallet,
        bytes32 _termId,
        uint256 _curveId
    ) external view returns (uint256 count_) {
        count_ = _delegatedShares[_delegationManager][_questId][_wallet][_termId][_curveId];
    }

    /// @notice The net TRUST delegates moved from a voice on a quest (ADR 0026).
    /// @param _delegationManager The DelegationManager the moves went through.
    /// @param _questId The quest atom id.
    /// @param _wallet The voice owner's wallet.
    /// @return net_ Deposits in, minus what redemptions paid the wallet, floored at zero.
    function delegatedNet(address _delegationManager, bytes32 _questId, address _wallet)
        external
        view
        returns (uint256 net_)
    {
        net_ = _delegatedNet[_delegationManager][_questId][_wallet];
    }

    ////////////////////////////// Public functions //////////////////////////////

    /// @notice Checks one link of a voice's chain before its execution and takes the lock; on a
    ///         delegated execution, also bounds a redemption by the delegated shares and a deposit
    ///         by this link's net budget.
    /// @dev Runs for every link with the same execution and redeemer. Order (spec ch. 5.5):
    ///      1. single default mode, MultiVault target, vote selector, receiver == wallet;
    ///      2. each term id is `(entry, best of, quest)` or its counter-triple;
    ///      3. the verifier activated the quest; 4. the verifier validated each entry;
    ///      5. the phase allows the redeemer; 6. the lock of the phase's stage (ADR 0023);
    ///      7. a delegate's redemption burns no more than the delegated shares, capped first to
    ///      the wallet's shares (ADR 0025, 0027); 8. a delegate's deposit keeps the voice's net
    ///      amount on the quest within this link's budget (ADR 0026). The counters of 7 and 8 move
    ///      on the first link only; the budget comparison runs on every link. External calls are
    ///      view calls to the immutable MultiVault; the wallet's balance is read, never called.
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

        VoteMove memory move_ = _decodeVoteMove(_executionCalldata, terms_.wallet);
        (bytes32 questId_, bytes32[] memory entryIds_) = getArgsInfo(_args);
        if (entryIds_.length != move_.termIds.length) {
            revert ArgsLengthMismatch(entryIds_.length, move_.termIds.length);
        }

        (, uint256 curveId_) = MULTI_VAULT.getBondingCurveConfig();
        _validateQuest(questId_, terms_, curveId_);
        _validateEntries(move_.termIds, entryIds_, questId_, terms_.verifier, curveId_);

        Phase phase_ = _phase(questId_, terms_.verifier, curveId_);
        if (phase_ == Phase.None) revert NoActivePhase(questId_);
        if (phase_ != Phase.Delegates && _redeemer != terms_.wallet) {
            revert RedeemerNotOwner(_redeemer, terms_.wallet, phase_);
        }

        _lock(questId_, terms_.wallet, phase_ == Phase.Deliberation ? Stage.Deliberation : Stage.Voting, _redeemer);
        if (_redeemer != terms_.wallet) _openDelegated(terms_, questId_, move_, _redeemer, _executionCalldata);
    }

    /// @notice Settles one link of a voice's chain after its execution: the last link of a
    ///         delegated execution adds the shares a deposit minted to the count, or takes what a
    ///         redemption paid the wallet off the net; an owner's redemption caps the count to the
    ///         shares the wallet has left (ADR 0027).
    /// @dev The DelegationManager runs `afterHook` root to leaf, right after the execution, for
    ///      every link whose `beforeHook` passed; checks 1 and the args decoding repeat on the
    ///      same inputs. External calls are view calls to the immutable MultiVault.
    /// @param _terms abi-encoded `Terms`, signed by the delegator.
    /// @param _args abi-encoded `(bytes32 questId, bytes32[] entryIds)` from the redeemer.
    /// @param _executionCalldata The packed single execution (target, value, callData).
    /// @param _redeemer The account that called `redeemDelegations`.
    function afterHook(
        bytes calldata _terms,
        bytes calldata _args,
        ModeCode,
        bytes calldata _executionCalldata,
        bytes32,
        address,
        address _redeemer
    ) public override {
        Terms memory terms_ = getTermsInfo(_terms);
        VoteMove memory move_ = _decodeVoteMove(_executionCalldata, terms_.wallet);
        (bytes32 questId_,) = getArgsInfo(_args);
        if (_redeemer == terms_.wallet) {
            if (move_.isRedemption) _capToShares(questId_, terms_.wallet, move_);
            return;
        }
        _closeDelegated(questId_, terms_.wallet, move_, _redeemer, _executionCalldata);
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

    /// @notice The phase a quest is in, from the verifier's positions on its phase triples.
    /// @dev Reverts `AmbiguousPhase` when the verifier holds more than one phase triple.
    /// @param _questId The quest atom id.
    /// @param _verifier The verifier account.
    /// @return phase_ The phase, `None` when the verifier holds no phase triple.
    function currentPhase(bytes32 _questId, address _verifier) public view returns (Phase phase_) {
        (, uint256 curveId_) = MULTI_VAULT.getBondingCurveConfig();
        phase_ = _phase(_questId, _verifier, curveId_);
    }

    ////////////////////////////// Private functions //////////////////////////////

    /// @dev Single call type and default exec type only, as AllowedMethodsEnforcer requires and
    ///      the calldata decoding assumes (ADR 0016).
    function _validateMode(ModeCode _mode) private pure {
        (CallType callType_, ExecType execType_,,) = _mode.decode();
        if (!(callType_ == CALLTYPE_SINGLE) || !(execType_ == EXECTYPE_DEFAULT)) revert InvalidExecutionMode(_mode);
    }

    /// @dev Check 1: target, selector and receiver, and the decoded move. `deposit` is
    ///      `(receiver, termId, curveId, minShares)`, its assets the execution's value; `redeem`
    ///      is `(receiver, termId, curveId, shares, minAssets)`; the batch methods
    ///      `(receiver, termIds, curveIds, assets or shares, …)`. The trailing slippage bounds are
    ///      not constrained here. `amounts` is read for redemptions only.
    function _decodeVoteMove(bytes calldata _executionCalldata, address _wallet)
        private
        view
        returns (VoteMove memory move_)
    {
        bytes calldata callData_;
        address target_;
        (target_, move_.value, callData_) = ExecutionLib.decodeSingle(_executionCalldata);
        if (target_ != address(MULTI_VAULT)) revert InvalidTarget(target_);

        // forge-lint: disable-next-line(unsafe-typecast) - selector extraction truncates by design
        bytes4 selector_ = bytes4(callData_);
        address receiver_;
        if (selector_ == IMultiVault.deposit.selector || selector_ == IMultiVault.redeem.selector) {
            move_.isRedemption = selector_ == IMultiVault.redeem.selector;
            move_.termIds = new bytes32[](1);
            move_.curveIds = new uint256[](1);
            move_.amounts = new uint256[](1);
            (receiver_, move_.termIds[0], move_.curveIds[0], move_.amounts[0]) =
                abi.decode(callData_[4:], (address, bytes32, uint256, uint256));
        } else if (selector_ == IMultiVault.depositBatch.selector || selector_ == IMultiVault.redeemBatch.selector) {
            move_.isRedemption = selector_ == IMultiVault.redeemBatch.selector;
            (receiver_, move_.termIds, move_.curveIds, move_.amounts) =
                abi.decode(callData_[4:], (address, bytes32[], uint256[], uint256[]));
        } else {
            revert InvalidMethod(selector_);
        }

        if (receiver_ != _wallet) revert InvalidReceiver(receiver_, _wallet);
        uint256 length_ = move_.termIds.length;
        if (length_ == 0 || length_ > MAX_TERMS_PER_CALL) revert TermCountOutOfRange(length_);
        if (move_.curveIds.length != length_ || move_.amounts.length != length_) {
            revert BatchLengthMismatch(length_, move_.curveIds.length, move_.amounts.length);
        }
    }

    /// @dev Checks 2 and 4, per term id. Bounded by `MAX_TERMS_PER_CALL` in `_decodeVoteMove`.
    function _validateEntries(
        bytes32[] memory _termIds,
        bytes32[] memory _entryIds,
        bytes32 _questId,
        address _verifier,
        uint256 _curveId
    ) private view {
        uint256 length_ = _termIds.length;
        for (uint256 i_; i_ < length_; ++i_) {
            bytes32 entryTriple_ = MULTI_VAULT.calculateTripleId(_entryIds[i_], BEST_OF_ID, _questId);
            if (_termIds[i_] != entryTriple_ && _termIds[i_] != MULTI_VAULT.getCounterIdFromTripleId(entryTriple_)) {
                revert NotAQuestEntry(_termIds[i_], _entryIds[i_], _questId);
            }
            if (MULTI_VAULT.getShares(_verifier, entryTriple_, _curveId) == 0) {
                revert EntryNotValidated(_entryIds[i_], _questId);
            }
        }
    }

    /// @dev Check 3: the verifier holds a position on `(quest, best of, collection)`.
    function _validateQuest(bytes32 _questId, Terms memory _terms, uint256 _curveId) private view {
        bytes32 questTriple_ = MULTI_VAULT.calculateTripleId(_questId, BEST_OF_ID, _terms.collectionId);
        if (MULTI_VAULT.getShares(_terms.verifier, questTriple_, _curveId) == 0) revert QuestNotActive(_questId);
    }

    /// @dev Check 5 helper: the one phase triple the verifier holds shares on (ADR 0008).
    function _phase(bytes32 _questId, address _verifier, uint256 _curveId) private view returns (Phase phase_) {
        uint256 held_;
        if (_holdsPhase(_questId, DIRECT_VOTES_PHASE_ID, _verifier, _curveId)) {
            phase_ = Phase.DirectVotes;
            ++held_;
        }
        if (_holdsPhase(_questId, DELEGATES_PHASE_ID, _verifier, _curveId)) {
            phase_ = Phase.Delegates;
            ++held_;
        }
        if (_holdsPhase(_questId, DELIBERATION_PHASE_ID, _verifier, _curveId)) {
            phase_ = Phase.Deliberation;
            ++held_;
        }
        if (held_ > 1) revert AmbiguousPhase(_questId);
    }

    /// @dev Whether the verifier holds shares on `(quest, phase predicate, phase atom)`.
    function _holdsPhase(bytes32 _questId, bytes32 _phaseAtom, address _verifier, uint256 _curveId)
        private
        view
        returns (bool)
    {
        bytes32 phaseTriple_ = MULTI_VAULT.calculateTripleId(_questId, PHASE_PREDICATE_ID, _phaseAtom);
        return MULTI_VAULT.getShares(_verifier, phaseTriple_, _curveId) != 0;
    }

    /// @dev Check 6: the first redeemer of a stage takes the voice for that stage; others revert.
    ///      Never released. In the deliberation stage only the owner reaches this point (check 5),
    ///      so that lock is always the owner's.
    function _lock(bytes32 _questId, address _wallet, Stage _stage, address _redeemer) private {
        address holder_ = _lockHolders[msg.sender][_questId][_wallet][_stage];
        if (holder_ == address(0)) {
            _lockHolders[msg.sender][_questId][_wallet][_stage] = _redeemer;
            emit VoiceLocked(msg.sender, _questId, _wallet, _stage, _redeemer);
        } else if (holder_ != _redeemer) {
            revert VoiceHeldByAnother(_questId, _wallet, _stage, holder_);
        }
    }

    /// @dev First link of a delegated execution: opens it, moves what is known before the call
    ///      (check 7 on a redemption's shares, a deposit's value into the net) and snapshots what
    ///      only the call reveals (a deposit's shares, a redemption's payout). Later links of the
    ///      same execution only join it; another execution on the wallet reverts, so two
    ///      snapshots never cross. A join after any `afterHook` of the execution reverts: every
    ///      `beforeHook` of a chain runs before its first `afterHook`, so a join that late is an
    ///      identical execution nested by a re-entering caveat or redeemer (finding 22). Such a
    ///      nested execution settles before the outer chain's remaining `beforeHook`s, among them
    ///      the root's, signed by the owner and carrying QuestScope; that join reverts, and the
    ///      whole transaction with it. Every link compares the net to its own budget (check 8).
    function _openDelegated(
        Terms memory _terms,
        bytes32 _questId,
        VoteMove memory _move,
        address _redeemer,
        bytes calldata _executionCalldata
    ) private {
        OpenExecution storage open_ = _openExecutions[msg.sender][_terms.wallet];
        bytes32 executionHash_ = keccak256(abi.encodePacked(_redeemer, _executionCalldata));
        if (open_.links == 0) {
            open_.executionHash = executionHash_;
            open_.links = 1;
            if (_move.isRedemption) {
                open_.walletBalance = _terms.wallet.balance;
                _debitShares(_questId, _terms.wallet, _move);
            } else {
                _setNet(_questId, _terms.wallet, _delegatedNet[msg.sender][_questId][_terms.wallet] + _move.value);
                _snapshotShares(_terms.wallet, _move);
            }
        } else {
            if (open_.executionHash != executionHash_) revert ExecutionMismatch(_terms.wallet);
            if (open_.settling) revert NestedExecution(_terms.wallet);
            ++open_.links;
        }

        if (!_move.isRedemption && _terms.budget != 0) {
            uint256 net_ = _delegatedNet[msg.sender][_questId][_terms.wallet];
            if (net_ > _terms.budget) revert BudgetExceeded(_questId, _terms.wallet, net_, _terms.budget);
        }
    }

    /// @dev Last link of a delegated execution: settles what the call revealed, then clears the
    ///      open execution. A redemption's payout is the wallet's balance increase between the
    ///      first `beforeHook` and this point (ADR 0020: the vault pays the wallet); gas is bought
    ///      before and refunded after the whole transaction, so it never moves the balance in
    ///      between. The net floors at zero: a gain never widens the budget.
    function _closeDelegated(
        bytes32 _questId,
        address _wallet,
        VoteMove memory _move,
        address _redeemer,
        bytes calldata _executionCalldata
    ) private {
        OpenExecution storage open_ = _openExecutions[msg.sender][_wallet];
        if (open_.executionHash != keccak256(abi.encodePacked(_redeemer, _executionCalldata))) {
            revert ExecutionMismatch(_wallet);
        }
        open_.settling = true;
        if (--open_.links != 0) return;

        if (_move.isRedemption) {
            uint256 balance_ = _wallet.balance;
            uint256 paid_ = balance_ > open_.walletBalance ? balance_ - open_.walletBalance : 0;
            uint256 net_ = _delegatedNet[msg.sender][_questId][_wallet];
            _setNet(_questId, _wallet, net_ > paid_ ? net_ - paid_ : 0);
        } else {
            _creditShares(_questId, _wallet, _move);
        }
        delete _openExecutions[msg.sender][_wallet];
    }

    /// @dev Check 7 (ADR 0025, 0027): per term, caps the count to the wallet's current shares
    ///      (a direct sale on the vault), then takes the burned shares out of it. A term repeated
    ///      in a batch is checked against what its earlier occurrence left, which is already below
    ///      the shares the vault reports, so the cap cannot raise it. Bounded by
    ///      `MAX_TERMS_PER_CALL`.
    function _debitShares(bytes32 _questId, address _wallet, VoteMove memory _move) private {
        uint256 length_ = _move.termIds.length;
        for (uint256 i_; i_ < length_; ++i_) {
            bytes32 termId_ = _move.termIds[i_];
            uint256 curveId_ = _move.curveIds[i_];
            uint256 count_ = _delegatedShares[msg.sender][_questId][_wallet][termId_][curveId_];
            uint256 held_ = MULTI_VAULT.getShares(_wallet, termId_, curveId_);
            if (count_ > held_) count_ = held_;
            if (_move.amounts[i_] > count_) {
                revert RedemptionExceedsDelegatedShares(termId_, curveId_, _move.amounts[i_], count_);
            }
            _setShares(_questId, _wallet, termId_, curveId_, count_ - _move.amounts[i_]);
        }
    }

    /// @dev Records the wallet's shares on each deposited term before the call, plus one so that
    ///      zero means "no snapshot". A repeated term writes the same value twice.
    function _snapshotShares(address _wallet, VoteMove memory _move) private {
        uint256 length_ = _move.termIds.length;
        for (uint256 i_; i_ < length_; ++i_) {
            bytes32 termId_ = _move.termIds[i_];
            uint256 curveId_ = _move.curveIds[i_];
            _shareSnapshots[msg.sender][_wallet][termId_][curveId_] =
                MULTI_VAULT.getShares(_wallet, termId_, curveId_) + 1;
        }
    }

    /// @dev ADR 0025: adds the shares each deposited term gained during the call to its count,
    ///      once per term: the first occurrence consumes the snapshot, a repeat finds none.
    function _creditShares(bytes32 _questId, address _wallet, VoteMove memory _move) private {
        uint256 length_ = _move.termIds.length;
        for (uint256 i_; i_ < length_; ++i_) {
            bytes32 termId_ = _move.termIds[i_];
            uint256 curveId_ = _move.curveIds[i_];
            uint256 snapshot_ = _shareSnapshots[msg.sender][_wallet][termId_][curveId_];
            if (snapshot_ == 0) continue;
            delete _shareSnapshots[msg.sender][_wallet][termId_][curveId_];
            uint256 before_ = snapshot_ - 1;
            uint256 held_ = MULTI_VAULT.getShares(_wallet, termId_, curveId_);
            if (held_ > before_) {
                uint256 count_ = _delegatedShares[msg.sender][_questId][_wallet][termId_][curveId_];
                _setShares(_questId, _wallet, termId_, curveId_, count_ + held_ - before_);
            }
        }
    }

    /// @dev ADR 0027: after the owner's redemption, each term's count is at most the shares the
    ///      wallet has left, so a delegate never reaches shares the owner staked again.
    function _capToShares(bytes32 _questId, address _wallet, VoteMove memory _move) private {
        uint256 length_ = _move.termIds.length;
        for (uint256 i_; i_ < length_; ++i_) {
            bytes32 termId_ = _move.termIds[i_];
            uint256 curveId_ = _move.curveIds[i_];
            uint256 count_ = _delegatedShares[msg.sender][_questId][_wallet][termId_][curveId_];
            if (count_ == 0) continue;
            uint256 held_ = MULTI_VAULT.getShares(_wallet, termId_, curveId_);
            if (count_ > held_) _setShares(_questId, _wallet, termId_, curveId_, held_);
        }
    }

    /// @dev Writes a term's count and emits it.
    function _setShares(bytes32 _questId, address _wallet, bytes32 _termId, uint256 _curveId, uint256 _count) private {
        _delegatedShares[msg.sender][_questId][_wallet][_termId][_curveId] = _count;
        emit DelegatedSharesSet(msg.sender, _questId, _wallet, _termId, _curveId, _count);
    }

    /// @dev Writes a voice's net amount on a quest and emits it.
    function _setNet(bytes32 _questId, address _wallet, uint256 _net) private {
        _delegatedNet[msg.sender][_questId][_wallet] = _net;
        emit DelegatedNetSet(msg.sender, _questId, _wallet, _net);
    }
}
