// SPDX-License-Identifier: MIT
// Pinned to 0.8.23, the version the Delegation Framework v1.3.0 pins in CaveatEnforcer and Types.
pragma solidity 0.8.23;

import {CaveatEnforcer} from "@delegation-framework/enforcers/CaveatEnforcer.sol";
import {ModeCode} from "@delegation-framework/utils/Types.sol";
import {IDelegationManager} from "@delegation-framework/interfaces/IDelegationManager.sol";
import {ExecutionLib} from "@erc7579/lib/ExecutionLib.sol";
import {ModeLib, CallType, ExecType, CALLTYPE_SINGLE, EXECTYPE_DEFAULT} from "@erc7579/lib/ModeLib.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";

import {IMultiVault} from "./interfaces/IMultiVault.sol";

/// @title QuestVoteEnforcer
/// @notice ERC-7710 caveat enforcer for Intuition.box Quest votes (`spec/plan/quest-delegation.md`,
///         spec ADRs 0005, 0033). Every Quest link carries it: the manager link (voting account to
///         the owner's delegation manager) and every delegation and relay. It lets a chain move TRUST
///         only on entries of one quest, in each link's domain, only to the owner's wallet. The
///         owner's delegation manager redeeming the manager link alone casts an own vote: deposits
///         only, no window, no cap, no use flag. Any other redeemer that is not the wallet is a
///         delegate: it may only deposit, on the vault's default curve, up to each link's cap,
///         inside the quest's delegation window read from admin-held schedule triples, once per
///         delegation or relay and quest.
/// @dev Terms are signed; args are redeemer witnesses, each verified against live MultiVault state
///      before it is trusted (spec ADR 0008). The use flag is keyed by `msg.sender` (the
///      DelegationManager), like the framework's stateful enforcers, then by the link's delegation
///      hash. The manager link sets no flag; every chain runs the hook of the first link the
///      owner's delegation manager signed with that link's hash, so a delegate and its
///      sub-delegates share that link's use (ADR 0004; reasoning in SECURITY_REVIEW.md). Not upgradeable.
contract QuestVoteEnforcer is CaveatEnforcer, Ownable2Step {
    using ModeLib for ModeCode;

    ////////////////////////////// Types //////////////////////////////

    /// @notice Signed caveat terms: `abi.encode(wallet, domainId, capPerQuest)` for a delegation or a
    ///         relay, `abi.encode(wallet, domainId, capPerQuest, manager)` for a manager link (spec ADR 0033),
    ///         `abi.encode(wallet, domainId, capPerQuest, manager, delegateLink)` for either with the
    ///         delegate's manager link checked (spec ADR 0039).
    /// @param wallet The owner's wallet: the only receiver allowed; a redeemer equal to it is the owner.
    /// @param domainId The domain atom: the collection (depth 0, every quest) or one quest (depth 1,
    ///        that quest only) (spec ADRs 0004, 0031).
    /// @param capPerQuest The most TRUST, in wei, one delegated execution may deposit on a quest.
    /// @param manager The owner's delegation manager on a manager link (the voting account to
    ///        delegation manager link); zero on a delegation or a relay.
    /// @param delegateLink The hash of the delegate's manager link: once the DelegationManager reports
    ///        it disabled, this link stops; zero checks nothing.
    struct Terms {
        address wallet;
        bytes32 domainId;
        uint256 capPerQuest;
        address manager;
        bytes32 delegateLink;
    }

    /// @notice A redeemer's witness for one schedule triple `(quest, starts_on | ends_on, atom)`.
    /// @param timestamp The timestamp atom's data: a unix time as decimal text (spec ADR 0002).
    /// @param admin A listed admin holding shares on the schedule triple.
    struct ScheduleWitness {
        bytes timestamp;
        address admin;
    }

    /// @notice Redeemer args, `abi.encode(Args)` (spec ADR 0008). Untrusted.
    /// @param questId The quest atom id.
    /// @param entryIds The entry atom behind each term id of the execution, in order.
    /// @param startsOn The `starts_on` witness; ignored on the owner's path and on an own vote.
    /// @param endsOn The `ends_on` witness; ignored on the owner's path and on an own vote.
    struct Args {
        bytes32 questId;
        bytes32[] entryIds;
        ScheduleWitness startsOn;
        ScheduleWitness endsOn;
    }

    /// @notice Deployment parameters, fixed for the contract's life.
    /// @param multiVault The Intuition MultiVault every vote targets and every check reads.
    /// @param collectionId The `Intuition.box Quest` collection atom.
    /// @param bestOfId The `best of` predicate atom.
    /// @param startsOnId The `starts_on` predicate atom.
    /// @param endsOnId The `ends_on` predicate atom.
    /// @param delegateOpens Seconds after a quest's start before delegates may vote.
    /// @param delegateCloses Seconds before a quest's end after which delegates may not vote.
    struct Config {
        IMultiVault multiVault;
        bytes32 collectionId;
        bytes32 bestOfId;
        bytes32 startsOnId;
        bytes32 endsOnId;
        uint64 delegateOpens;
        uint64 delegateCloses;
    }

    ////////////////////////////// Custom errors //////////////////////////////

    /// @notice An address that must be set is the zero address.
    error ZeroAddress();
    /// @notice A deployment atom id is zero.
    error ZeroTermId();
    /// @notice The constructor got more initial admins than `MAX_INITIAL_ADMINS`.
    error TooManyAdmins(uint256 count, uint256 max);
    /// @notice `setAdmin` would not change the admin's listing.
    error AdminUnchanged(address admin, bool listed);
    /// @notice The owner role cannot be renounced (spec ADR 0005).
    error RenounceDisabled();
    /// @notice The execution is not a single call in default execution mode.
    error InvalidExecutionMode(ModeCode mode);
    /// @notice The terms are not `TERMS_LENGTH`, `MANAGER_TERMS_LENGTH` or `LINKED_TERMS_LENGTH` bytes.
    error InvalidTermsLength(uint256 length);
    /// @notice The execution does not target the MultiVault.
    error InvalidTarget(address target);
    /// @notice The execution is not deposit, depositBatch, redeem or redeemBatch.
    error InvalidMethod(bytes4 selector);
    /// @notice The execution credits another account than the owner's wallet.
    error InvalidReceiver(address receiver, address wallet);
    /// @notice The execution carries no term id or more than `MAX_TERMS_PER_CALL`.
    error TermCountOutOfRange(uint256 count);
    /// @notice The args name a different number of entries than the execution has term ids.
    error ArgsLengthMismatch(uint256 entries, uint256 termIds);
    /// @notice The term id is neither `(entry, best of, quest)` nor its counter-triple.
    error NotAQuestEntry(bytes32 termId, bytes32 entryId, bytes32 questId);
    /// @notice `(quest, best of, collection)` does not exist (spec ADR 0008).
    error QuestNotInCollection(bytes32 questId);
    /// @notice The domain is neither the collection (depth 0) nor the quest voted on (depth 1).
    error QuestNotInDomain(bytes32 questId, bytes32 domainId);
    /// @notice A delegated execution calls `redeem` or `redeemBatch` (spec ADR 0004).
    error DelegateCannotRedeem(address redeemer, address wallet);
    /// @notice A delegated deposit names another curve than the vault's default.
    error CurveNotDefault(uint256 curveId, uint256 defaultCurveId);
    /// @notice A delegated deposit batch carries fewer curve ids than term ids.
    error CurveCountMismatch(uint256 curves, uint256 termIds);
    /// @notice A delegated execution sends more TRUST than the delegation's cap per quest.
    error CapExceeded(uint256 value, uint256 capPerQuest);
    /// @notice A timestamp atom's data is not 1 to `MAX_TIMESTAMP_DIGITS` decimal digits.
    error InvalidTimestamp(bytes data);
    /// @notice No atom holds the witnessed timestamp data.
    error ScheduleAtomMissing(bytes32 atomId);
    /// @notice `(quest, predicate, atom)` does not exist.
    error ScheduleTripleMissing(bytes32 questId, bytes32 predicateId, bytes32 atomId);
    /// @notice The vault does not report the schedule triple as a positive triple (SECURITY_REVIEW.md, vault facts).
    error ScheduleTripleNotPositive(bytes32 tripleId);
    /// @notice The witnessed schedule holder is not a listed admin.
    error NotAnAdmin(address account);
    /// @notice The listed admin holds no shares on the schedule triple, on the default curve.
    error ScheduleNotHeld(bytes32 tripleId, address admin);
    /// @notice A delegated execution runs outside `[start + DELEGATE_OPENS, end - DELEGATE_CLOSES]`.
    error OutsideDelegationWindow(bytes32 questId, uint256 start, uint256 end, uint256 timestamp);
    /// @notice The delegation was already used on this quest (spec ADR 0004).
    error DelegationAlreadyUsed(bytes32 delegationHash, bytes32 questId);
    /// @notice A manager link's delegator is not the voting account of the wallet its terms name (spec ADR 0033).
    error ManagerLinkNotFromVotingAccount(address delegator, address votingAccount);
    /// @notice The delegate's manager link this link names was disabled (spec ADR 0039).
    error DelegateLinkDisabled(bytes32 delegateLink);

    ////////////////////////////// Events //////////////////////////////

    /// @notice A delegation was used on a quest by a delegated deposit: it cannot be used there again.
    /// @param delegationManager The DelegationManager that called the hook (flag namespace).
    /// @param delegationHash The hash of the delegation link carrying this caveat.
    /// @param questId The quest atom id.
    /// @param wallet The owner's wallet, credited with the shares.
    /// @param redeemer The delegate that redeemed the chain.
    event DelegationUsed(
        address indexed delegationManager,
        bytes32 indexed delegationHash,
        bytes32 indexed questId,
        address wallet,
        address redeemer
    );

    /// @notice The owner listed or delisted a quest admin.
    /// @param admin The admin wallet.
    /// @param listed True when listed, false when removed.
    event AdminSet(address indexed admin, bool listed);

    ////////////////////////////// State //////////////////////////////

    /// @notice Byte length of a delegation's or a relay's terms, `abi.encode(wallet, domainId, capPerQuest)`.
    uint256 public constant TERMS_LENGTH = 96;
    /// @notice Byte length of a manager link's terms, `abi.encode(wallet, domainId, capPerQuest, manager)`.
    uint256 public constant MANAGER_TERMS_LENGTH = 128;
    /// @notice Byte length of terms naming the delegate's manager link,
    ///         `abi.encode(wallet, domainId, capPerQuest, manager, delegateLink)` (spec ADR 0039).
    uint256 public constant LINKED_TERMS_LENGTH = 160;
    /// @notice The Delegation Framework v1.3.0 SimpleFactory that deploys voting accounts, at its
    ///         canonical CREATE2 address on 13579 and 1155.
    address public constant SIMPLE_FACTORY = 0x69Aa2f9fe1572F1B640E1bbc512f5c3a734fc77c;
    /// @notice The canonical v1.3.0 HybridDeleGator implementation behind every voting account.
    address public constant HYBRID_DELEGATOR_IMPL = 0x48dBe696A4D990079e039489bA2053B36E8FFEC4;
    /// @notice The CREATE2 salt of every voting account: one per wallet (spec ADR 0012).
    bytes32 public constant VOTING_ACCOUNT_SALT = bytes32(0);
    /// @dev The ERC1967Proxy creation code the Smart Accounts Kit deploys voting accounts with
    ///      (the delegation-abis package 0.11.0, its `ERC1967Proxy.bytecode`), so `votingAccountOf` derives
    ///      the same address as the app. Pinned against a deployed voting account on the fork.
    bytes private constant PROXY_CREATION_CODE =
        hex"60806040526040516103f03803806103f08339810160408190526100229161025e565b61002c8282610033565b5050610341565b61003c82610091565b6040516001600160a01b038316907fbc7cd75a20ee27fd9adebab32041f755214dbc6bffa90cc0225b39da2e5c2d3b905f90a280511561008557610080828261010c565b505050565b61008d61017f565b5050565b806001600160a01b03163b5f036100cb57604051634c9c8ce360e01b81526001600160a01b03821660048201526024015b60405180910390fd5b7f360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc80546001600160a01b0319166001600160a01b0392909216919091179055565b60605f80846001600160a01b0316846040516101289190610326565b5f60405180830381855af49150503d805f8114610160576040519150601f19603f3d011682016040523d82523d5f602084013e610165565b606091505b5090925090506101768583836101a0565b95945050505050565b341561019e5760405163b398979f60e01b815260040160405180910390fd5b565b6060826101b5576101b0826101ff565b6101f8565b81511580156101cc57506001600160a01b0384163b155b156101f557604051639996b31560e01b81526001600160a01b03851660048201526024016100c2565b50805b9392505050565b80511561020f5780518082602001fd5b604051630a12f52160e11b815260040160405180910390fd5b634e487b7160e01b5f52604160045260245ffd5b5f5b8381101561025657818101518382015260200161023e565b50505f910152565b5f806040838503121561026f575f80fd5b82516001600160a01b0381168114610285575f80fd5b60208401519092506001600160401b03808211156102a1575f80fd5b818501915085601f8301126102b4575f80fd5b8151818111156102c6576102c6610228565b604051601f8201601f19908116603f011681019083821181831017156102ee576102ee610228565b81604052828152886020848701011115610306575f80fd5b61031783602083016020880161023c565b80955050505050509250929050565b5f825161033781846020870161023c565b9190910192915050565b60a38061034d5f395ff3fe6080604052600a600c565b005b60186014601a565b6050565b565b5f604b7f360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc546001600160a01b031690565b905090565b365f80375f80365f845af43d5f803e8080156069573d5ff35b3d5ffdfea2646970667358221220fd2cc92935c943d341edacaf5318a0b9ab0185ce62ef72e95ab393ef358730c464736f6c63430008170033";
    /// @notice Most term ids one execution may carry; bounds the entry and curve loops.
    uint256 public constant MAX_TERMS_PER_CALL = 32;
    /// @notice Most digits a timestamp atom may hold; bounds the parse loop and rules out overflow.
    uint256 public constant MAX_TIMESTAMP_DIGITS = 12;
    /// @notice Most admins the constructor lists; bounds its loop.
    uint256 public constant MAX_INITIAL_ADMINS = 16;
    /// @notice The vault type of a positive triple in `getVaultType` (0 atom, 1 triple, 2 counter-triple).
    uint8 public constant VAULT_TYPE_TRIPLE = 1;

    /// @notice The MultiVault every vote must target and every check reads.
    IMultiVault public immutable MULTI_VAULT;
    /// @notice The `Intuition.box Quest` collection atom: every voted quest belongs to it.
    bytes32 public immutable COLLECTION_ID;
    /// @notice The `best of` predicate atom.
    bytes32 public immutable BEST_OF_ID;
    /// @notice The `starts_on` predicate atom.
    bytes32 public immutable STARTS_ON_ID;
    /// @notice The `ends_on` predicate atom.
    bytes32 public immutable ENDS_ON_ID;
    /// @notice Seconds after a quest's start before delegates may vote.
    uint64 public immutable DELEGATE_OPENS;
    /// @notice Seconds before a quest's end after which delegates may not vote.
    uint64 public immutable DELEGATE_CLOSES;

    /// @dev account => listed quest admin.
    mapping(address => bool) private _admins;

    /// @dev delegationManager => delegationHash => questId => used by a delegated deposit.
    mapping(address => mapping(bytes32 => mapping(bytes32 => bool))) private _used;

    ////////////////////////////// Constructor //////////////////////////////

    /// @notice Deploys the enforcer for one MultiVault, one ontology and one pair of offsets.
    /// @param _config The deployment parameters.
    /// @param _owner The account that keeps the admin list (spec ADR 0005: the co-founder's wallet).
    /// @param _initialAdmins The quest admin wallets listed from the start, at most `MAX_INITIAL_ADMINS`.
    constructor(Config memory _config, address _owner, address[] memory _initialAdmins) Ownable(_owner) {
        if (address(_config.multiVault) == address(0)) revert ZeroAddress();
        if (
            _config.collectionId == bytes32(0) || _config.bestOfId == bytes32(0) || _config.startsOnId == bytes32(0)
                || _config.endsOnId == bytes32(0)
        ) revert ZeroTermId();
        uint256 count_ = _initialAdmins.length;
        if (count_ > MAX_INITIAL_ADMINS) revert TooManyAdmins(count_, MAX_INITIAL_ADMINS);
        MULTI_VAULT = _config.multiVault;
        COLLECTION_ID = _config.collectionId;
        BEST_OF_ID = _config.bestOfId;
        STARTS_ON_ID = _config.startsOnId;
        ENDS_ON_ID = _config.endsOnId;
        DELEGATE_OPENS = _config.delegateOpens;
        DELEGATE_CLOSES = _config.delegateCloses;
        for (uint256 i_; i_ < count_; ++i_) {
            _setAdmin(_initialAdmins[i_], true);
        }
    }

    ////////////////////////////// External functions //////////////////////////////

    /// @notice Lists or delists a quest admin. A schedule triple counts only while an admin holding
    ///         it is listed: delisting withdraws that authority from the next vote on.
    /// @param _admin The admin wallet.
    /// @param _listed True to list, false to remove.
    function setAdmin(address _admin, bool _listed) external onlyOwner {
        _setAdmin(_admin, _listed);
    }

    /// @notice Whether an account is a listed quest admin.
    /// @param _account The account.
    /// @return listed_ True when listed.
    function isAdmin(address _account) external view returns (bool listed_) {
        listed_ = _admins[_account];
    }

    /// @notice Whether a delegation was used on a quest by a delegated deposit. Never cleared.
    /// @param _delegationManager The DelegationManager the redemption went through.
    /// @param _delegationHash The delegation's hash.
    /// @param _questId The quest atom id.
    /// @return used_ True once used.
    function isUsed(address _delegationManager, bytes32 _delegationHash, bytes32 _questId)
        external
        view
        returns (bool used_)
    {
        used_ = _used[_delegationManager][_delegationHash][_questId];
    }

    ////////////////////////////// Public functions //////////////////////////////

    /// @notice Always reverts: ownership can be transferred (two steps), never renounced, so the
    ///         admin list can always be kept (spec ADR 0005).
    function renounceOwnership() public pure override {
        revert RenounceDisabled();
    }

    /// @notice The voting account of `_wallet`: the HybridDeleGator the SimpleFactory deploys for it
    ///         with `VOTING_ACCOUNT_SALT`, `_wallet` as owner and no passkey (spec ADRs 0012, 0033).
    /// @param _wallet The owner's wallet.
    /// @return votingAccount_ Its CREATE2 address, deployed or not.
    function votingAccountOf(address _wallet) public pure returns (address votingAccount_) {
        bytes32 initCodeHash_ = keccak256(votingAccountInitCode(_wallet));
        votingAccount_ = address(
            uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), SIMPLE_FACTORY, VOTING_ACCOUNT_SALT, initCodeHash_))))
        );
    }

    /// @notice The creation code the SimpleFactory deploys `_wallet`'s voting account with: the
    ///         ERC1967Proxy to `HYBRID_DELEGATOR_IMPL`, initialized with `_wallet` as owner.
    /// @param _wallet The owner's wallet.
    /// @return initCode_ The bytes `SimpleFactory.deploy` takes with `VOTING_ACCOUNT_SALT`.
    function votingAccountInitCode(address _wallet) public pure returns (bytes memory initCode_) {
        bytes memory initData_ = abi.encodeWithSignature(
            "initialize(address,string[],uint256[],uint256[])",
            _wallet,
            new string[](0),
            new uint256[](0),
            new uint256[](0)
        );
        initCode_ = abi.encodePacked(PROXY_CREATION_CODE, abi.encode(HYBRID_DELEGATOR_IMPL, initData_));
    }

    /// @notice Checks one execution against the delegation's terms; records a delegated use.
    /// @dev First, after the mode and the terms: a non-zero `delegateLink` must not be disabled on the
    ///      calling DelegationManager (spec ADR 0039, a view call on `msg.sender`). Then the checks in
    ///      spec ADR 0005 order: 1. single default mode, MultiVault target, vote
    ///      selector, receiver == wallet, 1..32 terms; 5a (delegated). deposit only, cap, default
    ///      curve; 2. each term id is `(entry, best of, quest)` or its counter-triple; 3. the quest
    ///      is in the collection and the domain; 4. the owner stops here; 5b. the schedule and the
    ///      window; 5c. the delegation is unused on the quest, then marked used. External calls are
    ///      view calls to the immutable MultiVault and to the caller; the one write follows them.
    ///      A manager link (spec ADR 0033) must come from the wallet's voting account. Redeemed by the
    ///      delegation manager it names, it is the owner's own vote: deposits only, no window, cap or
    ///      flag. Redeemed by anyone else, it checks as a delegated link but sets no flag: the
    ///      delegations the manager signs carry the once-per-quest rule.
    /// @param _terms abi-encoded `Terms`, signed by the delegator.
    /// @param _args abi-encoded `Args` from the redeemer; untrusted.
    /// @param _mode The execution mode; only single call type, default exec type.
    /// @param _executionCalldata The packed single execution (target, value, callData).
    /// @param _delegationHash The hash of the delegation link carrying this caveat.
    /// @param _delegator The delegator of the link carrying this caveat.
    /// @param _redeemer The account that called `redeemDelegations`.
    function beforeHook(
        bytes calldata _terms,
        bytes calldata _args,
        ModeCode _mode,
        bytes calldata _executionCalldata,
        bytes32 _delegationHash,
        address _delegator,
        address _redeemer
    ) public override {
        _validateMode(_mode);
        Terms memory terms_ = getTermsInfo(_terms);
        // Read on the calling manager, whose `disabledDelegations` gates every chain it redeems.
        if (terms_.delegateLink != bytes32(0) && IDelegationManager(msg.sender).disabledDelegations(terms_.delegateLink)) {
            revert DelegateLinkDisabled(terms_.delegateLink);
        }
        (bool isDeposit_, uint256 value_, bytes32[] memory termIds_, uint256[] memory curveIds_) =
            _decodeVote(_executionCalldata, terms_.wallet);
        Args memory args_ = getArgsInfo(_args);
        if (args_.entryIds.length != termIds_.length) revert ArgsLengthMismatch(args_.entryIds.length, termIds_.length);

        bool managerLink_ = terms_.manager != address(0);
        if (managerLink_) {
            address votingAccount_ = votingAccountOf(terms_.wallet);
            if (_delegator != votingAccount_) revert ManagerLinkNotFromVotingAccount(_delegator, votingAccount_);
        }
        bool ownVote_ = managerLink_ && _redeemer == terms_.manager;
        if (ownVote_ && !isDeposit_) revert DelegateCannotRedeem(_redeemer, terms_.wallet);

        bool delegated_ = _redeemer != terms_.wallet && !ownVote_;
        uint256 defaultCurveId_;
        if (delegated_) {
            if (!isDeposit_) revert DelegateCannotRedeem(_redeemer, terms_.wallet);
            if (value_ > terms_.capPerQuest) revert CapExceeded(value_, terms_.capPerQuest);
            (, defaultCurveId_) = MULTI_VAULT.getBondingCurveConfig();
            _validateCurves(curveIds_, termIds_.length, defaultCurveId_);
        }

        _validateEntries(termIds_, args_.entryIds, args_.questId);
        _validateDomain(args_.questId, terms_.domainId);
        if (!delegated_) return;

        _validateWindow(args_, defaultCurveId_);
        if (managerLink_) return;
        if (_used[msg.sender][_delegationHash][args_.questId]) {
            revert DelegationAlreadyUsed(_delegationHash, args_.questId);
        }
        _used[msg.sender][_delegationHash][args_.questId] = true;
        emit DelegationUsed(msg.sender, _delegationHash, args_.questId, terms_.wallet, _redeemer);
    }

    /// @notice Decodes and length-checks caveat terms.
    /// @param _terms abi-encoded `Terms`.
    /// @return terms_ The decoded terms.
    function getTermsInfo(bytes calldata _terms) public pure returns (Terms memory terms_) {
        if (_terms.length == TERMS_LENGTH) {
            (terms_.wallet, terms_.domainId, terms_.capPerQuest) = abi.decode(_terms, (address, bytes32, uint256));
        } else if (_terms.length == MANAGER_TERMS_LENGTH) {
            (terms_.wallet, terms_.domainId, terms_.capPerQuest, terms_.manager) =
                abi.decode(_terms, (address, bytes32, uint256, address));
            if (terms_.manager == address(0)) revert ZeroAddress();
        } else if (_terms.length == LINKED_TERMS_LENGTH) {
            terms_ = abi.decode(_terms, (Terms));
        } else {
            revert InvalidTermsLength(_terms.length);
        }
    }

    /// @notice Decodes redeemer args.
    /// @param _args abi-encoded `Args`.
    /// @return args_ The decoded args.
    function getArgsInfo(bytes calldata _args) public pure returns (Args memory args_) {
        args_ = abi.decode(_args, (Args));
    }

    /// @notice Reads a timestamp atom's data as a unix time (spec ADRs 0002, 0008).
    /// @dev 1 to `MAX_TIMESTAMP_DIGITS` bytes, each '0'-'9'; twelve digits cannot overflow.
    /// @param _data The atom data, decimal text such as "1765152000".
    /// @return timestamp_ The unix time in seconds.
    function parseTimestamp(bytes memory _data) public pure returns (uint256 timestamp_) {
        uint256 length_ = _data.length;
        if (length_ == 0 || length_ > MAX_TIMESTAMP_DIGITS) revert InvalidTimestamp(_data);
        for (uint256 i_; i_ < length_; ++i_) {
            uint8 char_ = uint8(_data[i_]);
            if (char_ < 0x30 || char_ > 0x39) revert InvalidTimestamp(_data);
            timestamp_ = timestamp_ * 10 + (char_ - 0x30);
        }
    }

    ////////////////////////////// Private functions //////////////////////////////

    /// @dev Lists or delists one admin; refuses the zero address and no-op changes.
    function _setAdmin(address _admin, bool _listed) private {
        if (_admin == address(0)) revert ZeroAddress();
        if (_admins[_admin] == _listed) revert AdminUnchanged(_admin, _listed);
        _admins[_admin] = _listed;
        emit AdminSet(_admin, _listed);
    }

    /// @dev Single call type and default exec type only, as the calldata decoding assumes and as
    ///      the framework's `AllowedMethodsEnforcer` and `ValueLteEnforcer` require.
    function _validateMode(ModeCode _mode) private pure {
        (CallType callType_, ExecType execType_,,) = _mode.decode();
        if (!(callType_ == CALLTYPE_SINGLE) || !(execType_ == EXECTYPE_DEFAULT)) revert InvalidExecutionMode(_mode);
    }

    /// @dev Check 1: target, selector, receiver and term count. `deposit` is
    ///      `(receiver, termId, curveId, minShares)`, `redeem` `(receiver, termId, curveId, shares,
    ///      minAssets)`, the batch methods `(receiver, termIds, curveIds, amounts, bounds)`: the
    ///      first three words are read, the rest is the vault's to check. Whatever arrays the vault
    ///      iterates, every term id it can touch is in `termIds_`, which checks 2 and 3 cover.
    ///      `value_` is the TRUST the execution sends, the whole of what the voting account spends.
    function _decodeVote(bytes calldata _executionCalldata, address _wallet)
        private
        view
        returns (bool isDeposit_, uint256 value_, bytes32[] memory termIds_, uint256[] memory curveIds_)
    {
        address target_;
        bytes calldata callData_;
        (target_, value_, callData_) = ExecutionLib.decodeSingle(_executionCalldata);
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

    /// @dev Check 5a: the curve id paired with each term id of a delegated deposit is the vault's
    ///      default, read live (governance-configurable). The loop runs over the term count, at most
    ///      `MAX_TERMS_PER_CALL`; a curve array shorter than the term ids is refused, and extra
    ///      curve ids pair with no term (the vault refuses both).
    function _validateCurves(uint256[] memory _curveIds, uint256 _termCount, uint256 _defaultCurveId) private pure {
        if (_curveIds.length < _termCount) revert CurveCountMismatch(_curveIds.length, _termCount);
        for (uint256 i_; i_ < _termCount; ++i_) {
            if (_curveIds[i_] != _defaultCurveId) revert CurveNotDefault(_curveIds[i_], _defaultCurveId);
        }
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

    /// @dev Check 3: `(quest, best of, collection)` exists (spec ADR 0008), and the quest is the
    ///      domain (depth 1) or the domain is the collection (depth 0). No other domain passes, even
    ///      when `(quest, best of, domain)` exists: anyone can create that triple, so it would let a
    ///      quest-scoped delegation vote on any quest (spec ADR 0031). Deeper domains wait for an
    ///      attested path.
    function _validateDomain(bytes32 _questId, bytes32 _domainId) private view {
        if (!MULTI_VAULT.isTermCreated(MULTI_VAULT.calculateTripleId(_questId, BEST_OF_ID, COLLECTION_ID))) {
            revert QuestNotInCollection(_questId);
        }
        if (_domainId != COLLECTION_ID && _domainId != _questId) revert QuestNotInDomain(_questId, _domainId);
    }

    /// @dev Check 5b: both schedule triples count, and `start + DELEGATE_OPENS <= now <=
    ///      end - DELEGATE_CLOSES`, written without subtraction so an early end cannot underflow.
    ///      `block.timestamp`, never `block.number` (spec ADR 0002).
    function _validateWindow(Args memory _args, uint256 _defaultCurveId) private view {
        uint256 start_ = _scheduleDate(_args.questId, STARTS_ON_ID, _args.startsOn, _defaultCurveId);
        uint256 end_ = _scheduleDate(_args.questId, ENDS_ON_ID, _args.endsOn, _defaultCurveId);
        // forge-lint: disable-next-line(block-timestamp) - day-scale windows; seconds of drift do not matter
        if (block.timestamp < start_ + DELEGATE_OPENS || block.timestamp + DELEGATE_CLOSES > end_) {
            revert OutsideDelegationWindow(_args.questId, start_, end_, block.timestamp);
        }
    }

    /// @dev One schedule triple (spec ADR 0002; vault facts in SECURITY_REVIEW.md): the text parses; its atom exists;
    ///      `(quest, predicate, atom)`, recomputed here, exists and is a positive triple; the
    ///      witnessed holder is listed and holds shares on it on the default curve.
    function _scheduleDate(bytes32 _questId, bytes32 _predicateId, ScheduleWitness memory _witness, uint256 _curveId)
        private
        view
        returns (uint256 timestamp_)
    {
        timestamp_ = parseTimestamp(_witness.timestamp);
        bytes32 atomId_ = MULTI_VAULT.calculateAtomId(_witness.timestamp);
        if (!MULTI_VAULT.isTermCreated(atomId_)) revert ScheduleAtomMissing(atomId_);
        bytes32 tripleId_ = MULTI_VAULT.calculateTripleId(_questId, _predicateId, atomId_);
        if (!MULTI_VAULT.isTermCreated(tripleId_)) revert ScheduleTripleMissing(_questId, _predicateId, atomId_);
        if (MULTI_VAULT.getVaultType(tripleId_) != VAULT_TYPE_TRIPLE) revert ScheduleTripleNotPositive(tripleId_);
        if (!_admins[_witness.admin]) revert NotAnAdmin(_witness.admin);
        if (MULTI_VAULT.getShares(_witness.admin, tripleId_, _curveId) == 0) {
            revert ScheduleNotHeld(tripleId_, _witness.admin);
        }
    }
}
