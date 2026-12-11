// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {Test, Vm} from "forge-std/Test.sol";
import {ModeLib, ModeCode} from "@erc7579/lib/ModeLib.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {IEntryPoint} from "@account-abstraction/interfaces/IEntryPoint.sol";
import {PackedUserOperation} from "@account-abstraction/interfaces/PackedUserOperation.sol";

import {IDelegationManager} from "@delegation-framework/interfaces/IDelegationManager.sol";
import {Delegation, Caveat} from "@delegation-framework/utils/Types.sol";
import {DeleGatorCore} from "@delegation-framework/DeleGatorCore.sol";
import {HybridDeleGator} from "@delegation-framework/HybridDeleGator.sol";
import {MultiSigDeleGator} from "@delegation-framework/MultiSigDeleGator.sol";
import {SimpleFactory} from "@delegation-framework/utils/SimpleFactory.sol";

import {QuestVoteEnforcer} from "../../src/QuestVoteEnforcer.sol";
import {IMultiVault} from "../../src/interfaces/IMultiVault.sol";

/// @notice Fork suite of the delegation manager (spec/plan/delegation-account.md, ADRs 0032-0034)
///         on Intuition testnet 13579: voting accounts and delegation managers deployed by the
///         canonical SimpleFactory at their derived addresses, browser keys that sign delegations
///         and submit their DM's user operations themselves, the manager link, own votes, the
///         brief's chain (owners to Saulo to Z) and every revocation. Runs only when
///         `INTUITION_TESTNET_RPC` is set, against a local anvil fork; skipped otherwise.
contract DelegationManagerForkTest is Test {
    // The indexed testnet MultiVault (spec ADR 0003).
    IMultiVault internal constant VAULT = IMultiVault(0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91);
    // Delegation Framework v1.3.0 canonical addresses (CLAUDE.local.md, plan "Accounts").
    IDelegationManager internal constant MANAGER = IDelegationManager(0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3);
    SimpleFactory internal constant FACTORY = SimpleFactory(0x69Aa2f9fe1572F1B640E1bbc512f5c3a734fc77c);
    address internal constant MULTISIG_IMPL = 0x56a9EdB16a0105eb5a4C54f4C062e2868844f3A7;
    IEntryPoint internal constant ENTRY_POINT = IEntryPoint(0x0000000071727De22E5E9d8BAf0edAc6f37da032);

    /// The DM's CREATE2 salt, version 1 (spec ADR 0036).
    bytes32 internal constant DM_SALT = keccak256("quest.delegation-manager.v1");
    /// Length of the ERC1967Proxy creation code at the head of `votingAccountInitCode`.
    uint256 internal constant PROXY_CODE_LENGTH = 1008;
    bytes32 internal constant ROOT_AUTHORITY = bytes32(type(uint256).max);
    bytes32 internal constant USER_OP_EVENT =
        keccak256("UserOperationEvent(bytes32,address,address,uint256,bool,uint256,uint256)");

    // The app's ontology atoms on 13579 (spec ADR 0008), as in QuestVoteEnforcer.fork.t.sol.
    bytes32 internal constant COLLECTION = 0xae2a10b4b578a90f843ca9b13ec2d6ee5471e0d67d9290852717e60ecab68659;
    bytes32 internal constant BEST_OF = 0xda00c8b305eda3350956f78c2d14b6cd7d794cadac6d2bb23d4d425abf002313;
    bytes32 internal constant STARTS_ON = 0x2cb1ffb607e726d6e4b375acc63c114b6b9f84d8eae1a2da64cfa6d5de308d5c;
    bytes32 internal constant ENDS_ON = 0xe8fc2097d0de4dbc436cd0a1a3e89e9e7da875cf9d86c99a5ced86b15f5477d6;

    uint64 internal constant OPENS = 3 days;
    uint64 internal constant CLOSES = 1 days;
    /// The manager link's cap: the owner's total per quest (Q4 a).
    uint256 internal constant MANAGER_CAP = 1 ether;
    /// One delegation's cap per quest.
    uint256 internal constant CAP = 0.5 ether;
    uint256 internal constant VOTE = 0.1 ether;
    uint256 internal constant BUDGET = 5 ether;
    uint256 internal constant OWNERS = 8;

    struct User {
        address wallet;
        uint256 pk;
        address key;
        uint256 keyPk;
        address va;
        address dm;
    }

    /// Each wallet's signed manager link, ABI-encoded (a Delegation cannot be copied to storage).
    mapping(address wallet => bytes link) internal managerLinkOf;

    QuestVoteEnforcer internal enforcer;
    uint256 internal curveId;
    uint256 internal start;
    uint256 internal end;
    address internal admin;

    bytes32 internal quest;
    bytes32 internal quest2;
    bytes32 internal entry1;
    bytes32 internal triple1;
    bytes32 internal quest2Triple;

    User internal max;
    User internal saulo;
    User internal z;
    User[] internal owners;

    function setUp() public {
        string memory rpc = vm.envOr("INTUITION_TESTNET_RPC", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc);
        assertEq(block.chainid, 13579, "not the Intuition testnet");
        assertGt(address(MANAGER).code.length, 0, "DelegationManager missing");
        assertGt(address(FACTORY).code.length, 0, "SimpleFactory missing");
        assertGt(MULTISIG_IMPL.code.length, 0, "MultiSigDeleGatorImpl missing");
        (, curveId) = VAULT.getBondingCurveConfig();

        admin = makeAddr("questAdmin1");
        address[] memory admins = new address[](1);
        admins[0] = admin;
        enforcer = new QuestVoteEnforcer(
            QuestVoteEnforcer.Config({
                multiVault: VAULT,
                collectionId: COLLECTION,
                bestOfId: BEST_OF,
                startsOnId: STARTS_ON,
                endsOnId: ENDS_ON,
                delegateOpens: OPENS,
                delegateCloses: CLOSES
            }),
            makeAddr("coFounder"),
            admins
        );
        vm.deal(admin, 10 ether);

        address fixtures = makeAddr("fixtureCreator");
        vm.deal(fixtures, 100 ether);
        quest = _atom(fixtures, "delegation-manager-fork-fixture: quest");
        quest2 = _atom(fixtures, "delegation-manager-fork-fixture: quest 2");
        entry1 = _atom(fixtures, "delegation-manager-fork-fixture: entry 1");
        _triple(fixtures, quest, BEST_OF, COLLECTION);
        _triple(fixtures, quest2, BEST_OF, COLLECTION);
        triple1 = _triple(fixtures, entry1, BEST_OF, quest);
        quest2Triple = _triple(fixtures, entry1, BEST_OF, quest2);

        // Started 3 days ago, ends in 2: the delegation window is open now (ADR 0002).
        start = block.timestamp - 3 days;
        end = block.timestamp + 2 days;
        _scheduleBy(admin, quest, start, end);
        _scheduleBy(admin, quest2, start, end);

        _onboard(max, "max");
        _onboard(saulo, "saulo");
        _onboard(z, "z");
        for (uint256 i; i < OWNERS; ++i) {
            owners.push();
            _onboard(owners[i], string.concat("owner", vm.toString(i)));
        }
    }

    ////////////////////////////// Accounts //////////////////////////////

    /// The voting account at the address the enforcer derives (and the Smart Accounts Kit
    /// computes): the live 13579 account of 0xb466…0c0C, deployed by the app.
    function test_Fork_VotingAccountOf_MatchesALiveTestnetAccount() public view {
        address live = 0x09defE204eD525D3F2F2dce7e78C9EEDE8bbf9b2;
        assertGt(live.code.length, 0, "live account missing");
        assertEq(enforcer.votingAccountOf(0xb4667140BD5DEAbf77348CBddB7C5F8340198c0C), live);
        assertEq(HybridDeleGator(payable(live)).owner(), 0xb4667140BD5DEAbf77348CBddB7C5F8340198c0C);
    }

    /// Setup lands every account where the wallet derives it; the DM holds nothing and has
    /// exactly the wallet and the browser key as signers, threshold 1.
    function test_Fork_Setup_AccountsAtTheirDerivedAddresses() public view {
        assertEq(max.va, enforcer.votingAccountOf(max.wallet));
        assertEq(max.dm, _dmOf(max.wallet));
        assertEq(HybridDeleGator(payable(max.va)).owner(), max.wallet);
        assertTrue(MultiSigDeleGator(payable(max.dm)).isSigner(max.wallet));
        assertTrue(MultiSigDeleGator(payable(max.dm)).isSigner(max.key));
        assertEq(MultiSigDeleGator(payable(max.dm)).getSignersCount(), 2);
        assertEq(MultiSigDeleGator(payable(max.dm)).getThreshold(), 1);
        assertEq(max.dm.balance, 0, "the DM holds TRUST");
    }

    /// The browser key submits its DM's user operation with zero fees: the DM pays no prefund
    /// (it holds nothing), the key pays the transaction gas as sender.
    function test_Fork_KeySubmitsItsDMsUserOpWithZeroFees() public {
        uint256 entryPointDeposit = ENTRY_POINT.balanceOf(max.dm);
        Delegation[] memory chain = _chain1(_link(max));
        bool ok = _redeemOp(max, _asList(_context(chain, _args(quest))), _asList(_depositExec(max.wallet, triple1, VOTE)));
        assertTrue(ok, "own vote op failed");
        assertEq(max.dm.balance, 0, "the DM paid");
        assertEq(ENTRY_POINT.balanceOf(max.dm), entryPointDeposit, "the DM's deposit moved");
    }

    /// A delegation to a DM that is not deployed yet: the address is known from the wallet, the
    /// delegate sets up later and votes (plan "Accounts").
    function test_Fork_DelegationToADMNotYetDeployed() public {
        (address lateWallet, uint256 latePk) = makeAddrAndKey("late");
        address lateDm = _dmOf(lateWallet);
        assertEq(lateDm.code.length, 0, "already deployed");
        Delegation memory d = _delegate(max, lateDm, quest, CAP, 100);

        User storage late = owners.push();
        late.wallet = lateWallet;
        late.pk = latePk;
        (late.key, late.keyPk) = makeAddrAndKey("late-key");
        late.dm = _deployDm(lateWallet);
        assertEq(late.dm, lateDm);
        vm.deal(late.key, 1 ether);
        assertTrue(_op(late.dm, latePk, abi.encodeCall(MultiSigDeleGator.addSigner, (late.key)), lateWallet));

        bool ok = _redeemOp(
            late,
            _asList(_context(_chain2(d, _link(max)), _args(quest))),
            _asList(_depositExec(max.wallet, triple1, VOTE))
        );
        assertTrue(ok, "late delegate could not vote");
        assertGt(VAULT.getShares(max.wallet, triple1, curveId), 0);
    }

    ////////////////////////////// Own votes //////////////////////////////

    /// Popup-free own vote: the browser key redeems the manager link alone, before the window,
    /// above the manager cap, twice on the same quest; the shares land on the wallet and the VA pays.
    function test_Fork_OwnVote_BeforeTheWindowAboveTheCapTwice() public {
        vm.warp(start + OPENS - 1);
        uint256 vaBefore = max.va.balance;
        bytes memory ctx = _context(_chain1(_link(max)), _args(quest));
        assertTrue(_redeemOp(max, _asList(ctx), _asList(_depositExec(max.wallet, triple1, 2 ether))));
        assertTrue(_redeemOp(max, _asList(ctx), _asList(_depositExec(max.wallet, triple1, VOTE))));
        assertEq(vaBefore - max.va.balance, 2 ether + VOTE, "VA did not pay");
        assertGt(VAULT.getShares(max.wallet, triple1, curveId), 0, "shares not on the wallet");
        assertEq(VAULT.getShares(max.dm, triple1, curveId), 0);
        assertEq(VAULT.getShares(max.va, triple1, curveId), 0);
        assertFalse(enforcer.isUsed(address(MANAGER), _hash(_link(max)), quest));
    }

    /// A stolen key can spend the budget only as the owner's own votes: a deposit for someone
    /// else, a transfer out or a redeem all revert.
    function test_Fork_RevertWhen_OwnVoteSendsTheBudgetElsewhere() public {
        address thief = makeAddr("thief");
        bytes memory ctx = _context(_chain1(_link(max)), _args(quest));

        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidReceiver.selector, thief, max.wallet));
        _redeemAs(max.dm, _asList(ctx), _asList(_depositExec(thief, triple1, VOTE)));

        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTarget.selector, thief));
        _redeemAs(max.dm, _asList(ctx), _asList(abi.encodePacked(thief, VOTE, "")));

        bytes memory redeemExec = abi.encodePacked(
            address(VAULT), uint256(0), abi.encodeCall(IMultiVault.redeem, (max.wallet, triple1, curveId, 1, 0))
        );
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegateCannotRedeem.selector, max.dm, max.wallet));
        _redeemAs(max.dm, _asList(ctx), _asList(redeemExec));
    }

    /// A failed own vote through a user operation does not revert `handleOps`: the EntryPoint
    /// reports it (the app reads `success` and the revert reason).
    function test_Fork_FailedUserOpIsReportedNotReverted() public {
        bytes memory ctx = _context(_chain1(_link(max)), _args(quest));
        assertFalse(_redeemOp(max, _asList(ctx), _asList(_depositExec(makeAddr("thief"), triple1, VOTE))));
    }

    ////////////////////////////// The brief's chain //////////////////////////////

    /// The brief: every owner delegates to Saulo's DM, Saulo relays each voice to Z's DM, Z casts
    /// all of them in one user operation submitted by Z's key. Shares land on each owner's wallet.
    function test_Fork_Brief_OwnersToSauloToZ_OneUserOp() public {
        bytes[] memory contexts = new bytes[](OWNERS);
        bytes[] memory execs = new bytes[](OWNERS);
        for (uint256 i; i < OWNERS; ++i) {
            User storage o = owners[i];
            Delegation memory toSaulo = _delegate(o, saulo.dm, COLLECTION, CAP, 10 + i);
            Delegation memory toZ = _relay(saulo, toSaulo, z.dm, quest, CAP, 20 + i);
            Delegation[] memory chain = new Delegation[](3);
            chain[0] = toZ;
            chain[1] = toSaulo;
            chain[2] = _link(o);
            contexts[i] = _context(chain, _args(quest));
            execs[i] = _depositExec(o.wallet, triple1, VOTE);
        }
        uint256 gasBefore = gasleft();
        bool ok = _redeemOp(z, contexts, execs);
        emit log_named_uint("gas: Z casts 8 relayed voices in one user op", gasBefore - gasleft());
        assertTrue(ok, "Z's batch failed");
        for (uint256 i; i < OWNERS; ++i) {
            assertGt(VAULT.getShares(owners[i].wallet, triple1, curveId), 0, "owner has no shares");
            assertEq(VAULT.getShares(z.wallet, triple1, curveId), 0);
        }
    }

    /// Two delegates of Max vote on the same quest: the shared manager link sets no use flag, each
    /// delegation sets its own.
    function test_Fork_TwoDelegatesOfMaxVoteOnTheSameQuest() public {
        Delegation memory toSaulo = _delegate(max, saulo.dm, COLLECTION, CAP, 1);
        Delegation memory toZ = _delegate(max, z.dm, COLLECTION, CAP, 2);
        assertTrue(_redeemOp(saulo, _asList(_context(_chain2(toSaulo, _link(max)), _args(quest))), _asList(_depositExec(max.wallet, triple1, VOTE))));
        assertTrue(_redeemOp(z, _asList(_context(_chain2(toZ, _link(max)), _args(quest))), _asList(_depositExec(max.wallet, triple1, VOTE))));
        assertTrue(enforcer.isUsed(address(MANAGER), _hash(toSaulo), quest));
        assertTrue(enforcer.isUsed(address(MANAGER), _hash(toZ), quest));
        assertFalse(enforcer.isUsed(address(MANAGER), _hash(_link(max)), quest));
    }

    /// Saulo votes once per quest with Max's voice; after Saulo voted, Z's relay of the same voice
    /// is spent on that quest too (one use per link and quest), and still works on another quest.
    function test_Fork_RevertWhen_TheVoiceIsUsedTwiceOnAQuest() public {
        Delegation memory toSaulo = _delegate(max, saulo.dm, COLLECTION, CAP, 1);
        Delegation memory toZ = _relay(saulo, toSaulo, z.dm, COLLECTION, CAP, 2);
        bytes memory exec = _depositExec(max.wallet, triple1, VOTE);
        _redeemAs(saulo.dm, _asList(_context(_chain2(toSaulo, _link(max)), _args(quest))), _asList(exec));

        bytes[] memory again = _asList(_context(_chain2(toSaulo, _link(max)), _args(quest)));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationAlreadyUsed.selector, _hash(toSaulo), quest));
        _redeemAs(saulo.dm, again, _asList(exec));

        Delegation[] memory relayChain = _chain3(toZ, toSaulo, _link(max));
        bytes[] memory viaZ = _asList(_context(relayChain, _args(quest)));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationAlreadyUsed.selector, _hash(toSaulo), quest));
        _redeemAs(z.dm, viaZ, _asList(exec));

        _redeemAs(z.dm, _asList(_context(relayChain, _args(quest2))), _asList(_depositExec(max.wallet, quest2Triple, VOTE)));
    }

    /// The manager link caps every delegated vote of the owner per execution; the delegation's
    /// own cap applies too; a delegated vote waits for the window.
    function test_Fork_RevertWhen_DelegatedVoteBreaksTheCapsOrTheWindow() public {
        Delegation memory wide = _delegate(max, saulo.dm, COLLECTION, type(uint256).max, 1);
        bytes[] memory ctx = _asList(_context(_chain2(wide, _link(max)), _args(quest)));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CapExceeded.selector, MANAGER_CAP + 1, MANAGER_CAP));
        _redeemAs(saulo.dm, ctx, _asList(_depositExec(max.wallet, triple1, MANAGER_CAP + 1)));

        Delegation memory narrow = _delegate(max, z.dm, COLLECTION, CAP, 2);
        ctx = _asList(_context(_chain2(narrow, _link(max)), _args(quest)));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CapExceeded.selector, CAP + 1, CAP));
        _redeemAs(z.dm, ctx, _asList(_depositExec(max.wallet, triple1, CAP + 1)));

        vm.warp(start + OPENS - 1);
        ctx = _asList(_context(_chain2(narrow, _link(max)), _args(quest)));
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.OutsideDelegationWindow.selector, quest, start, end, start + OPENS - 1)
        );
        _redeemAs(z.dm, ctx, _asList(_depositExec(max.wallet, triple1, VOTE)));
    }

    /// A quest-scoped delegation votes on its quest only (ADR 0031), through the DM chain too.
    function test_Fork_RevertWhen_QuestScopedDelegationVotesElsewhere() public {
        Delegation memory d = _delegate(max, saulo.dm, quest, CAP, 1);
        bytes[] memory ctx = _asList(_context(_chain2(d, _link(max)), _args(quest2)));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.QuestNotInDomain.selector, quest2, quest));
        _redeemAs(saulo.dm, ctx, _asList(_depositExec(max.wallet, quest2Triple, VOTE)));
    }

    ////////////////////////////// Forged links //////////////////////////////

    /// A browser key cannot sign a manager link: as the VA it fails ERC-1271 (the VA's owner is the
    /// wallet), as its own DM the enforcer refuses a manager link not from the wallet's VA.
    function test_Fork_RevertWhen_TheKeySignsAManagerLink() public {
        Delegation memory asVa = _sign(
            max.keyPk, _delegation(max.va, saulo.dm, ROOT_AUTHORITY, _only(_managerQve(max.wallet, saulo.dm)), 50)
        );
        bytes[] memory ctx = _asList(_context(_chain1(asVa), _args(quest)));
        vm.expectRevert(IDelegationManager.InvalidERC1271Signature.selector);
        _redeemAs(saulo.dm, ctx, _asList(_depositExec(max.wallet, triple1, VOTE)));

        Delegation memory asDm = _sign(
            max.keyPk, _delegation(max.dm, saulo.dm, ROOT_AUTHORITY, _only(_managerQve(max.wallet, saulo.dm)), 51)
        );
        ctx = _asList(_context(_chain1(asDm), _args(quest)));
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.ManagerLinkNotFromVotingAccount.selector, max.dm, max.va)
        );
        _redeemAs(saulo.dm, ctx, _asList(_depositExec(max.wallet, triple1, VOTE)));
    }

    /// Someone's VA signs a manager link naming Max's wallet: the enforcer recomputes Max's VA.
    function test_Fork_RevertWhen_AnotherVASignsAManagerLinkForMax() public {
        Delegation memory forged =
            _sign(saulo.pk, _delegation(saulo.va, saulo.dm, ROOT_AUTHORITY, _only(_managerQve(max.wallet, saulo.dm)), 52));
        bytes[] memory ctx = _asList(_context(_chain1(forged), _args(quest)));
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.ManagerLinkNotFromVotingAccount.selector, saulo.va, max.va)
        );
        _redeemAs(saulo.dm, ctx, _asList(_depositExec(max.wallet, triple1, VOTE)));
    }

    /// A delegation from Max's DM with no manager link under it runs on the DM, which holds
    /// nothing and is not approved on the vault: it cannot move anyone's TRUST.
    function test_Fork_RevertWhen_ADMDelegatesWithoutAManagerLink() public {
        Delegation memory rootless = _sign(
            max.keyPk, _delegation(max.dm, saulo.dm, ROOT_AUTHORITY, _only(_qve(max.wallet, COLLECTION, CAP)), 53)
        );
        bytes[] memory ctx = _asList(_context(_chain1(rootless), _args(quest)));
        // The DM holds nothing: the value call fails before the vault, with empty revert data.
        vm.expectRevert(bytes(""));
        _redeemAs(saulo.dm, ctx, _asList(_depositExec(max.wallet, triple1, VOTE)));
        assertEq(VAULT.getShares(max.wallet, triple1, curveId), 0);
    }

    /// Saulo cannot redeem Max's manager link (it names Max's DM as delegate).
    function test_Fork_RevertWhen_AnotherDMRedeemsTheManagerLink() public {
        bytes[] memory ctx = _asList(_context(_chain1(_link(max)), _args(quest)));
        vm.expectRevert(IDelegationManager.InvalidDelegate.selector);
        _redeemAs(saulo.dm, ctx, _asList(_depositExec(max.wallet, triple1, VOTE)));
    }

    ////////////////////////////// Revocation //////////////////////////////

    /// Revoking one delegation: the browser key signs and submits the DM's `disableDelegation`;
    /// Saulo's vote and Z's relay stop, Max's own vote and other delegations go on.
    function test_Fork_RevokeOne_ByTheBrowserKey() public {
        Delegation memory toSaulo = _delegate(max, saulo.dm, COLLECTION, CAP, 1);
        Delegation memory toZ = _delegate(max, z.dm, COLLECTION, CAP, 2);
        Delegation memory relay = _relay(saulo, toSaulo, z.dm, COLLECTION, CAP, 3);
        assertTrue(_op(max.dm, max.keyPk, abi.encodeCall(DeleGatorCore.disableDelegation, (toSaulo)), max.key));
        assertTrue(MANAGER.disabledDelegations(_hash(toSaulo)));

        bytes memory exec = _depositExec(max.wallet, triple1, VOTE);
        bytes[] memory ctx = _asList(_context(_chain2(toSaulo, _link(max)), _args(quest)));
        vm.expectRevert(IDelegationManager.CannotUseADisabledDelegation.selector);
        _redeemAs(saulo.dm, ctx, _asList(exec));
        ctx = _asList(_context(_chain3(relay, toSaulo, _link(max)), _args(quest)));
        vm.expectRevert(IDelegationManager.CannotUseADisabledDelegation.selector);
        _redeemAs(z.dm, ctx, _asList(exec));

        _redeemAs(z.dm, _asList(_context(_chain2(toZ, _link(max)), _args(quest))), _asList(exec));
        _redeemAs(max.dm, _asList(_context(_chain1(_link(max)), _args(quest))), _asList(exec));
    }

    /// Revoke everything: the wallet disables the manager link through the VA; every chain through
    /// Max's DM stops, own votes included.
    function test_Fork_RevokeAll_ByTheWalletThroughTheVA() public {
        Delegation memory toSaulo = _delegate(max, saulo.dm, COLLECTION, CAP, 1);
        assertTrue(_op(max.va, max.pk, abi.encodeCall(DeleGatorCore.disableDelegation, (_link(max))), max.wallet));

        bytes memory exec = _depositExec(max.wallet, triple1, VOTE);
        bytes[] memory ctx = _asList(_context(_chain2(toSaulo, _link(max)), _args(quest)));
        vm.expectRevert(IDelegationManager.CannotUseADisabledDelegation.selector);
        _redeemAs(saulo.dm, ctx, _asList(exec));
        ctx = _asList(_context(_chain1(_link(max)), _args(quest)));
        vm.expectRevert(IDelegationManager.CannotUseADisabledDelegation.selector);
        _redeemAs(max.dm, ctx, _asList(exec));
    }

    /// A relay carrier revokes its relay with its own key; the parent delegation stays usable.
    function test_Fork_RevokeRelay_ByTheCarrier() public {
        Delegation memory toSaulo = _delegate(max, saulo.dm, COLLECTION, CAP, 1);
        Delegation memory relay = _relay(saulo, toSaulo, z.dm, COLLECTION, CAP, 2);
        assertTrue(_op(saulo.dm, saulo.keyPk, abi.encodeCall(DeleGatorCore.disableDelegation, (relay)), saulo.key));
        bytes memory exec = _depositExec(max.wallet, triple1, VOTE);
        bytes[] memory ctx = _asList(_context(_chain3(relay, toSaulo, _link(max)), _args(quest)));
        vm.expectRevert(IDelegationManager.CannotUseADisabledDelegation.selector);
        _redeemAs(z.dm, ctx, _asList(exec));
        _redeemAs(saulo.dm, _asList(_context(_chain2(toSaulo, _link(max)), _args(quest))), _asList(exec));
    }

    /// Only Max's DM revokes Max's delegation: Saulo's DM disabling it is refused.
    function test_Fork_RevertWhen_TheDelegateRevokesTheDelegatorsDelegation() public {
        Delegation memory toSaulo = _delegate(max, saulo.dm, COLLECTION, CAP, 1);
        vm.expectRevert(IDelegationManager.InvalidDelegator.selector);
        vm.prank(saulo.dm);
        MANAGER.disableDelegation(toSaulo);
    }

    ////////////////////////////// Keys //////////////////////////////

    /// The DM checks ERC-1271 against its signers at redemption: removing a key voids every
    /// delegation it signed (the wallet must re-sign them with a new key).
    function test_Fork_RemovingAKeyVoidsTheDelegationsItSigned() public {
        Delegation memory toSaulo = _delegate(max, saulo.dm, COLLECTION, CAP, 1);
        assertTrue(_op(max.dm, max.pk, abi.encodeCall(MultiSigDeleGator.removeSigner, (max.key)), max.wallet));
        assertFalse(MultiSigDeleGator(payable(max.dm)).isSigner(max.key));
        bytes[] memory ctx = _asList(_context(_chain2(toSaulo, _link(max)), _args(quest)));
        vm.expectRevert(IDelegationManager.InvalidERC1271Signature.selector);
        _redeemAs(saulo.dm, ctx, _asList(_depositExec(max.wallet, triple1, VOTE)));
    }

    /// A new browser key, added by the wallet, signs delegations at once; the manager link
    /// (signed by the wallet through the VA) is unaffected by key changes.
    function test_Fork_ANewKeySignsAfterTheWalletAddsIt() public {
        (address key2, uint256 key2Pk) = makeAddrAndKey("max-key-2");
        assertTrue(_op(max.dm, max.pk, abi.encodeCall(MultiSigDeleGator.replaceSigner, (max.key, key2)), max.wallet));
        Delegation memory d =
            _sign(key2Pk, _delegation(max.dm, saulo.dm, _hash(_link(max)), _only(_qve(max.wallet, COLLECTION, CAP)), 9));
        _redeemAs(saulo.dm, _asList(_context(_chain2(d, _link(max)), _args(quest))), _asList(_depositExec(max.wallet, triple1, VOTE)));
    }

    /// FINDING: with threshold 1 a stolen browser key can remove the wallet from the DM's signers.
    /// The wallet keeps its kill switch: it disables the manager link through the VA, which the
    /// key cannot touch, and every chain through the hijacked DM stops.
    function test_Fork_StolenKeyRemovesTheWallet_WalletStillKillsEverything() public {
        Delegation memory toSaulo = _delegate(max, saulo.dm, COLLECTION, CAP, 1);
        assertTrue(_op(max.dm, max.keyPk, abi.encodeCall(MultiSigDeleGator.removeSigner, (max.wallet)), makeAddr("thief")));
        assertFalse(MultiSigDeleGator(payable(max.dm)).isSigner(max.wallet), "the key could not remove the wallet");

        assertTrue(_op(max.va, max.pk, abi.encodeCall(DeleGatorCore.disableDelegation, (_link(max))), max.wallet));
        bytes memory exec = _depositExec(max.wallet, triple1, VOTE);
        bytes[] memory ctx = _asList(_context(_chain2(toSaulo, _link(max)), _args(quest)));
        vm.expectRevert(IDelegationManager.CannotUseADisabledDelegation.selector);
        _redeemAs(saulo.dm, ctx, _asList(exec));
        ctx = _asList(_context(_chain1(_link(max)), _args(quest)));
        vm.expectRevert(IDelegationManager.CannotUseADisabledDelegation.selector);
        _redeemAs(max.dm, ctx, _asList(exec));
    }

    ////////////////////////////// The delegate's manager link (spec ADR 0039) //////////////////////////////

    /// Max's voice names Saulo's manager link; Saulo relays to Z naming Z's. While both links live,
    /// Saulo and Z vote.
    function test_Fork_LinkedDelegation_VotesWhileTheDelegateLinkLives() public {
        Delegation memory toSaulo = _delegateLinked(max, saulo, COLLECTION, CAP, 1);
        Delegation memory toZ = _relayLinked(saulo, toSaulo, z, COLLECTION, CAP, 2);
        assertTrue(_redeemOp(saulo, _asList(_context(_chain2(toSaulo, _link(max)), _args(quest))), _asList(_depositExec(max.wallet, triple1, VOTE))));
        assertTrue(_redeemOp(z, _asList(_context(_chain3(toZ, toSaulo, _link(max)), _args(quest2))), _asList(_depositExec(max.wallet, quest2Triple, VOTE))));
    }

    /// Saulo's DM is taken over; Saulo's wallet disables its manager link. At once, the holder of
    /// Saulo's DM cannot use Max's voice, nor can Z through Saulo's relay; Max's own vote and Max's
    /// other delegations go on.
    function test_Fork_RevertWhen_TheDelegateDisablesItsManagerLink_VoicesStopAtOnce() public {
        Delegation memory toSaulo = _delegateLinked(max, saulo, COLLECTION, CAP, 1);
        Delegation memory toZ = _relayLinked(saulo, toSaulo, z, COLLECTION, CAP, 2);
        Delegation memory maxToZ = _delegateLinked(max, z, COLLECTION, CAP, 3);
        assertTrue(_op(saulo.dm, saulo.keyPk, abi.encodeCall(MultiSigDeleGator.removeSigner, (saulo.wallet)), makeAddr("thief")));
        assertTrue(_op(saulo.va, saulo.pk, abi.encodeCall(DeleGatorCore.disableDelegation, (_link(saulo))), saulo.wallet));

        bytes32 sauloLink = _hash(_link(saulo));
        bytes memory exec = _depositExec(max.wallet, triple1, VOTE);
        bytes[] memory ctx = _asList(_context(_chain2(toSaulo, _link(max)), _args(quest)));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegateLinkDisabled.selector, sauloLink));
        _redeemAs(saulo.dm, ctx, _asList(exec));
        ctx = _asList(_context(_chain3(toZ, toSaulo, _link(max)), _args(quest)));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegateLinkDisabled.selector, sauloLink));
        _redeemAs(z.dm, ctx, _asList(exec));
        // A failed user operation from the thief's side reports the failure, nothing lands.
        assertFalse(_redeemOp(saulo, _asList(_context(_chain2(toSaulo, _link(max)), _args(quest))), _asList(exec)));
        assertEq(VAULT.getShares(max.wallet, triple1, curveId), 0);

        _redeemAs(z.dm, _asList(_context(_chain2(maxToZ, _link(max)), _args(quest))), _asList(exec));
        _redeemAs(max.dm, _asList(_context(_chain1(_link(max)), _args(quest))), _asList(exec));
    }

    /// The next delegate disables its link: the relay naming it stops, the parent stays usable.
    function test_Fork_RevertWhen_TheRelaysDelegateDisablesItsLink() public {
        Delegation memory toSaulo = _delegateLinked(max, saulo, COLLECTION, CAP, 1);
        Delegation memory toZ = _relayLinked(saulo, toSaulo, z, COLLECTION, CAP, 2);
        assertTrue(_op(z.va, z.pk, abi.encodeCall(DeleGatorCore.disableDelegation, (_link(z))), z.wallet));
        bytes memory exec = _depositExec(max.wallet, triple1, VOTE);
        bytes[] memory ctx = _asList(_context(_chain3(toZ, toSaulo, _link(max)), _args(quest)));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegateLinkDisabled.selector, _hash(_link(z))));
        _redeemAs(z.dm, ctx, _asList(exec));
        _redeemAs(saulo.dm, _asList(_context(_chain2(toSaulo, _link(max)), _args(quest))), _asList(exec));
    }

    /// The follow (ADR 0038): after Saulo moves to a new link, Max signs the same voice naming it and
    /// Saulo votes again.
    function test_Fork_AfterTheMove_ANewDelegationNamingTheNewLinkVotes() public {
        Delegation memory old = _delegateLinked(max, saulo, COLLECTION, CAP, 1);
        assertTrue(_op(saulo.va, saulo.pk, abi.encodeCall(DeleGatorCore.disableDelegation, (_link(saulo))), saulo.wallet));
        managerLinkOf[saulo.wallet] = abi.encode(
            _sign(saulo.pk, _delegation(saulo.va, saulo.dm, ROOT_AUTHORITY, _only(_managerQve(saulo.wallet, saulo.dm)), 1))
        );
        assertTrue(_op(max.dm, max.keyPk, abi.encodeCall(DeleGatorCore.disableDelegation, (old)), max.key));
        Delegation memory followed = _delegateLinked(max, saulo, COLLECTION, CAP, 2);
        assertTrue(_redeemOp(saulo, _asList(_context(_chain2(followed, _link(max)), _args(quest))), _asList(_depositExec(max.wallet, triple1, VOTE))));
    }

    ////////////////////////////// Setup helpers //////////////////////////////

    function _onboard(User storage u, string memory name) internal {
        (u.wallet, u.pk) = makeAddrAndKey(name);
        (u.key, u.keyPk) = makeAddrAndKey(string.concat(name, "-key"));
        vm.deal(u.wallet, 1 ether);
        vm.deal(u.key, 1 ether);

        // 1. Voting account at its derived address, approved DEPOSIT only (ADR 0019), funded.
        u.va = FACTORY.deploy(enforcer.votingAccountInitCode(u.wallet), bytes32(0));
        assertEq(u.va, enforcer.votingAccountOf(u.wallet), "VA not at its derived address");
        vm.prank(u.wallet);
        VAULT.approve(u.va, 1);
        vm.deal(u.va, BUDGET);

        // 2. Delegation manager with [wallet], then the browser key added by the wallet.
        u.dm = _deployDm(u.wallet);
        assertTrue(_op(u.dm, u.pk, abi.encodeCall(MultiSigDeleGator.addSigner, (u.key)), u.wallet), "addSigner failed");

        // 4. The manager link, signed by the wallet through the VA.
        managerLinkOf[u.wallet] = abi.encode(
            _sign(u.pk, _delegation(u.va, u.dm, ROOT_AUTHORITY, _only(_managerQve(u.wallet, u.dm)), 0))
        );
    }

    function _link(User storage u) internal view returns (Delegation memory) {
        return abi.decode(managerLinkOf[u.wallet], (Delegation));
    }

    function _dmInitCode(address wallet) internal view returns (bytes memory) {
        bytes memory head = enforcer.votingAccountInitCode(address(1));
        bytes memory proxy = new bytes(PROXY_CODE_LENGTH);
        for (uint256 i; i < PROXY_CODE_LENGTH; ++i) {
            proxy[i] = head[i];
        }
        address[] memory signers = new address[](1);
        signers[0] = wallet;
        return abi.encodePacked(
            proxy, abi.encode(MULTISIG_IMPL, abi.encodeCall(MultiSigDeleGator.initialize, (signers, 1)))
        );
    }

    function _dmOf(address wallet) internal view returns (address) {
        return vm.computeCreate2Address(DM_SALT, keccak256(_dmInitCode(wallet)), address(FACTORY));
    }

    function _deployDm(address wallet) internal returns (address dm) {
        dm = FACTORY.deploy(_dmInitCode(wallet), DM_SALT);
        assertEq(dm, _dmOf(wallet), "DM not at its derived address");
    }

    function _atom(address creator, string memory data) internal returns (bytes32 id) {
        id = VAULT.calculateAtomId(bytes(data));
        if (VAULT.isTermCreated(id)) return id;
        uint256 cost = VAULT.getAtomCost();
        bytes[] memory datas = new bytes[](1);
        datas[0] = bytes(data);
        uint256[] memory assets = new uint256[](1);
        assets[0] = cost;
        vm.prank(creator);
        VAULT.createAtoms{value: cost}(datas, assets);
    }

    function _triple(address creator, bytes32 s, bytes32 p, bytes32 o) internal returns (bytes32 id) {
        id = VAULT.calculateTripleId(s, p, o);
        if (VAULT.isTermCreated(id)) return id;
        uint256 cost = VAULT.getTripleCost();
        bytes32[] memory ss = new bytes32[](1);
        bytes32[] memory ps = new bytes32[](1);
        bytes32[] memory os = new bytes32[](1);
        uint256[] memory assets = new uint256[](1);
        ss[0] = s;
        ps[0] = p;
        os[0] = o;
        assets[0] = cost;
        vm.prank(creator);
        VAULT.createTriples{value: cost}(ss, ps, os, assets);
    }

    function _scheduleBy(address holder, bytes32 questId, uint256 s, uint256 e) internal {
        _dateBy(holder, questId, STARTS_ON, s);
        _dateBy(holder, questId, ENDS_ON, e);
    }

    function _dateBy(address holder, bytes32 questId, bytes32 predicate, uint256 timestamp) internal {
        bytes32 atom = _atom(holder, vm.toString(timestamp));
        bytes32 triple = _triple(holder, questId, predicate, atom);
        vm.prank(holder);
        VAULT.deposit{value: 0.01 ether}(holder, triple, curveId, 0);
    }

    ////////////////////////////// Delegations //////////////////////////////

    function _qve(address wallet, bytes32 domainId, uint256 cap) internal view returns (Caveat memory) {
        return Caveat({enforcer: address(enforcer), terms: abi.encode(wallet, domainId, cap), args: ""});
    }

    function _managerQve(address wallet, address dm) internal view returns (Caveat memory) {
        return Caveat({enforcer: address(enforcer), terms: abi.encode(wallet, COLLECTION, MANAGER_CAP, dm), args: ""});
    }

    /// The owner's DM to `delegateDm`, signed by the owner's browser key, under the manager link.
    function _delegate(User storage from, address delegateDm, bytes32 domain, uint256 cap, uint256 salt)
        internal
        view
        returns (Delegation memory)
    {
        return _sign(
            from.keyPk,
            _delegation(from.dm, delegateDm, _hash(_link(from)), _only(_qve(from.wallet, domain, cap)), salt)
        );
    }

    /// `carrier`'s DM passes `parent` on to `nextDm`, signed by the carrier's browser key (ADR 0004).
    function _relay(User storage carrier, Delegation memory parent, address nextDm, bytes32 domain, uint256 cap, uint256 salt)
        internal
        view
        returns (Delegation memory)
    {
        address wallet = enforcer.getTermsInfo(parent.caveats[0].terms).wallet;
        return _sign(
            carrier.keyPk, _delegation(carrier.dm, nextDm, _hash(parent), _only(_qve(wallet, domain, cap)), salt)
        );
    }

    /// Like `_delegate`, naming the delegate's manager link (spec ADR 0039).
    function _delegateLinked(User storage from, User storage to, bytes32 domain, uint256 cap, uint256 salt)
        internal
        view
        returns (Delegation memory)
    {
        bytes memory terms = abi.encode(from.wallet, domain, cap, address(0), _hash(_link(to)));
        return _sign(
            from.keyPk,
            _delegation(from.dm, to.dm, _hash(_link(from)), _only(Caveat({enforcer: address(enforcer), terms: terms, args: ""})), salt)
        );
    }

    /// Like `_relay`, naming the next delegate's manager link (spec ADR 0039).
    function _relayLinked(User storage carrier, Delegation memory parent, User storage to, bytes32 domain, uint256 cap, uint256 salt)
        internal
        view
        returns (Delegation memory)
    {
        address wallet = enforcer.getTermsInfo(parent.caveats[0].terms).wallet;
        bytes memory terms = abi.encode(wallet, domain, cap, address(0), _hash(_link(to)));
        return _sign(
            carrier.keyPk,
            _delegation(carrier.dm, to.dm, _hash(parent), _only(Caveat({enforcer: address(enforcer), terms: terms, args: ""})), salt)
        );
    }

    function _only(Caveat memory c) internal pure returns (Caveat[] memory list) {
        list = new Caveat[](1);
        list[0] = c;
    }

    function _sign(uint256 pk, Delegation memory d) internal view returns (Delegation memory) {
        bytes32 digest = MessageHashUtils.toTypedDataHash(MANAGER.getDomainHash(), MANAGER.getDelegationHash(d));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        d.signature = abi.encodePacked(r, s, v);
        return d;
    }

    function _delegation(address delegator, address delegate, bytes32 authority, Caveat[] memory caveats, uint256 salt)
        internal
        pure
        returns (Delegation memory)
    {
        return Delegation({
            delegate: delegate, delegator: delegator, authority: authority, caveats: caveats, salt: salt, signature: ""
        });
    }

    function _hash(Delegation memory d) internal pure returns (bytes32) {
        return MANAGER.getDelegationHash(d);
    }

    function _chain1(Delegation memory a) internal pure returns (Delegation[] memory c) {
        c = new Delegation[](1);
        c[0] = a;
    }

    function _chain2(Delegation memory leaf, Delegation memory root) internal pure returns (Delegation[] memory c) {
        c = new Delegation[](2);
        c[0] = leaf;
        c[1] = root;
    }

    function _chain3(Delegation memory leaf, Delegation memory mid, Delegation memory root)
        internal
        pure
        returns (Delegation[] memory c)
    {
        c = new Delegation[](3);
        c[0] = leaf;
        c[1] = mid;
        c[2] = root;
    }

    ////////////////////////////// Args, executions, redemption //////////////////////////////

    function _args(bytes32 questId) internal view returns (bytes memory) {
        bytes32[] memory entries = new bytes32[](1);
        entries[0] = entry1;
        return abi.encode(
            QuestVoteEnforcer.Args({
                questId: questId,
                entryIds: entries,
                startsOn: QuestVoteEnforcer.ScheduleWitness({timestamp: bytes(vm.toString(start)), admin: admin}),
                endsOn: QuestVoteEnforcer.ScheduleWitness({timestamp: bytes(vm.toString(end)), admin: admin})
            })
        );
    }

    /// Attaches `args` to every QuestVoteEnforcer caveat of the chain (args are outside the signed hash).
    function _context(Delegation[] memory chain, bytes memory args) internal view returns (bytes memory) {
        for (uint256 i; i < chain.length; ++i) {
            for (uint256 j; j < chain[i].caveats.length; ++j) {
                if (chain[i].caveats[j].enforcer == address(enforcer)) chain[i].caveats[j].args = args;
            }
        }
        return abi.encode(chain);
    }

    function _depositExec(address receiver, bytes32 termId, uint256 amount) internal view returns (bytes memory) {
        return abi.encodePacked(address(VAULT), amount, abi.encodeCall(IMultiVault.deposit, (receiver, termId, curveId, 0)));
    }

    function _asList(bytes memory item) internal pure returns (bytes[] memory list) {
        list = new bytes[](1);
        list[0] = item;
    }

    function _modes(uint256 n) internal pure returns (ModeCode[] memory modes) {
        modes = new ModeCode[](n);
        for (uint256 i; i < n; ++i) {
            modes[i] = ModeLib.encodeSimpleSingle();
        }
    }

    /// The DM as redeemer, called directly: the revert reason reaches the test (in a user
    /// operation the EntryPoint swallows it, see `test_Fork_FailedUserOpIsReportedNotReverted`).
    function _redeemAs(address dm, bytes[] memory contexts, bytes[] memory executions) internal {
        ModeCode[] memory modes = _modes(contexts.length);
        vm.prank(dm);
        MANAGER.redeemDelegations(contexts, modes, executions);
    }

    /// The real path: the user's browser key signs and submits the DM's `redeemDelegations`.
    function _redeemOp(User storage u, bytes[] memory contexts, bytes[] memory executions) internal returns (bool) {
        return _op(
            u.dm,
            u.keyPk,
            abi.encodeCall(DeleGatorCore.redeemDelegations, (contexts, _modes(contexts.length), executions)),
            u.key
        );
    }

    /// One user operation on `account`, signed by `signerPk` and submitted by `submitter` with zero
    /// fees: the account pays no prefund, the submitter pays the transaction. Returns the
    /// EntryPoint's `success` for the execution.
    function _op(address account, uint256 signerPk, bytes memory callData, address submitter) internal returns (bool) {
        PackedUserOperation memory op = PackedUserOperation({
            sender: account,
            nonce: DeleGatorCore(payable(account)).getNonce(),
            initCode: "",
            callData: callData,
            accountGasLimits: bytes32((uint256(500_000) << 128) | uint256(15_000_000)),
            preVerificationGas: 60_000,
            gasFees: bytes32(0),
            paymasterAndData: "",
            signature: ""
        });
        bytes32 digest = DeleGatorCore(payable(account)).getPackedUserOperationTypedDataHash(op);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(signerPk, digest);
        op.signature = abi.encodePacked(r, s, v);
        PackedUserOperation[] memory ops = new PackedUserOperation[](1);
        ops[0] = op;
        vm.recordLogs();
        vm.prank(submitter, submitter);
        ENTRY_POINT.handleOps(ops, payable(submitter));
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(ENTRY_POINT) && logs[i].topics[0] == USER_OP_EVENT) {
                (, bool success,,) = abi.decode(logs[i].data, (uint256, bool, uint256, uint256));
                return success;
            }
        }
        revert("no UserOperationEvent");
    }
}
