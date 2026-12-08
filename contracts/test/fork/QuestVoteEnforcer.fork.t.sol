// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {Test} from "forge-std/Test.sol";
import {ModeLib, ModeCode} from "@erc7579/lib/ModeLib.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";
import {IEntryPoint} from "@account-abstraction/interfaces/IEntryPoint.sol";
import {PackedUserOperation} from "@account-abstraction/interfaces/PackedUserOperation.sol";

import {IDelegationManager} from "@delegation-framework/interfaces/IDelegationManager.sol";
import {Delegation, Caveat} from "@delegation-framework/utils/Types.sol";
import {HybridDeleGator} from "@delegation-framework/HybridDeleGator.sol";
import {DeleGatorCore} from "@delegation-framework/DeleGatorCore.sol";

import {QuestVoteEnforcer} from "../../src/QuestVoteEnforcer.sol";
import {IMultiVault} from "../../src/interfaces/IMultiVault.sol";

/// @notice Minimal view of the framework's TimestampEnforcer, to check the deployed contract.
interface ITimestampEnforcer {
    function getTermsInfo(bytes calldata terms) external pure returns (uint128 after_, uint128 before_);
}

/// @notice Fork suite on Intuition testnet 13579: the real MultiVault 0x2Ece, the real
///         DelegationManager v1.3.0, HybridDeleGator voting accounts and the standard
///         TimestampEnforcer, every Quest delegation carrying `QuestVoteEnforcer` (spec ADRs 0003,
///         0004, 0005, 0008). Runs only when `INTUITION_TESTNET_RPC` is set, against a local
///         `anvil --fork-url https://testnet.rpc.intuition.systems/http`; skipped otherwise.
///         Nothing is broadcast: the state lives in Foundry's fork of the anvil node.
contract QuestVoteEnforcerForkTest is Test {
    // The indexed testnet MultiVault (spec ADR 0003). Costs and the curve id are read on chain.
    IMultiVault internal constant VAULT = IMultiVault(0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91);
    // Delegation Framework v1.3.0 canonical addresses (documents/Deployments.md of the framework);
    // code presence checked in setUp.
    IDelegationManager internal constant MANAGER = IDelegationManager(0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3);
    address internal constant HYBRID_IMPL = 0x48dBe696A4D990079e039489bA2053B36E8FFEC4;
    IEntryPoint internal constant ENTRY_POINT = IEntryPoint(0x0000000071727De22E5E9d8BAf0edAc6f37da032);
    // TimestampEnforcer v1.3.0 (Deployments.md); `cast code` on 13579 shows code and
    // `getTermsInfo` decodes as the framework's, 2026-12-06.
    address internal constant TIMESTAMP_ENFORCER = 0x1046bb45C8d673d4ea75321280DB34899413c069;

    bytes32 internal constant ROOT_AUTHORITY = bytes32(type(uint256).max);

    // The app's ontology atoms on 13579 (spec ADR 0008); setUp checks each against its data.
    bytes32 internal constant COLLECTION = 0xae2a10b4b578a90f843ca9b13ec2d6ee5471e0d67d9290852717e60ecab68659;
    string internal constant COLLECTION_DATA = "ipfs://bafkreiatla64qyodt7o2ytaq6zmzq63nt7hs4kd5cenqsjzxdhvxqtzgqy";
    bytes32 internal constant BEST_OF = 0xda00c8b305eda3350956f78c2d14b6cd7d794cadac6d2bb23d4d425abf002313;
    string internal constant BEST_OF_DATA = "ipfs://bafkreifwfwm2kt5x7ov5w7udfld2g43abxthpypjfwzhwweiuhnve6eqkm";
    bytes32 internal constant STARTS_ON = 0x2cb1ffb607e726d6e4b375acc63c114b6b9f84d8eae1a2da64cfa6d5de308d5c;
    string internal constant STARTS_ON_DATA = "ipfs://bafkreigtwdjihhvhoebrtygizsm5exygk3uue74l5jrp6vponnvl54d36q";
    bytes32 internal constant ENDS_ON = 0xe8fc2097d0de4dbc436cd0a1a3e89e9e7da875cf9d86c99a5ced86b15f5477d6;
    string internal constant ENDS_ON_DATA = "ipfs://bafkreid6m2lliwie655g756ea67r4jmslg3wdjuvrwftvdwgjgb6y2yiny";

    // The offsets of every chain (spec ADR 0008).
    uint64 internal constant OPENS = 3 days;
    uint64 internal constant CLOSES = 1 days;
    uint256 internal constant CAP = 1 ether;
    uint256 internal constant VOTE = 0.1 ether;
    uint256 internal constant NO_CAP = type(uint256).max;
    /// A non-default curve registered on 13579 (registry `count() == 2`).
    uint256 internal constant OTHER_CURVE = 2;

    QuestVoteEnforcer internal enforcer;
    uint256 internal curveId;
    uint256 internal start;
    uint256 internal end;

    // Test-only fixture atoms (fork state only); never deployment values.
    bytes32 internal quest;
    bytes32 internal quest2;
    bytes32 internal entry1;
    bytes32 internal entry2;
    bytes32 internal triple1;
    bytes32 internal triple2;
    bytes32 internal quest2Triple;

    address internal coFounder;
    address internal admin;
    address internal walletA;
    uint256 internal pkA;
    address internal walletB;
    uint256 internal pkB;
    address internal walletC;
    uint256 internal pkC;
    address internal vaA;
    address internal vaB;
    address internal vaC;

    function setUp() public {
        string memory rpc = vm.envOr("INTUITION_TESTNET_RPC", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        uint256 forkBlock = vm.envOr("INTUITION_FORK_BLOCK", uint256(0));
        if (forkBlock == 0) vm.createSelectFork(rpc);
        else vm.createSelectFork(rpc, forkBlock);

        assertEq(block.chainid, 13579, "not the Intuition testnet");
        assertGt(address(MANAGER).code.length, 0, "DelegationManager missing");
        assertGt(HYBRID_IMPL.code.length, 0, "HybridDeleGator missing");
        assertGt(address(ENTRY_POINT).code.length, 0, "EntryPoint missing");
        assertGt(TIMESTAMP_ENFORCER.code.length, 0, "TimestampEnforcer missing");
        (uint128 a, uint128 b) = ITimestampEnforcer(TIMESTAMP_ENFORCER).getTermsInfo(abi.encodePacked(uint128(5), uint128(9)));
        assertEq(a, 5, "not a TimestampEnforcer");
        assertEq(b, 9, "not a TimestampEnforcer");
        (, curveId) = VAULT.getBondingCurveConfig();
        assertTrue(curveId != OTHER_CURVE, "curve 2 is the default");

        address fixtures = makeAddr("fixtureCreator");
        vm.deal(fixtures, 100 ether);

        // The pinned ids are the app's atoms, and they exist (spec ADR 0008).
        assertEq(VAULT.calculateAtomId(bytes(COLLECTION_DATA)), COLLECTION, "collection id drift");
        assertEq(VAULT.calculateAtomId(bytes(BEST_OF_DATA)), BEST_OF, "best of id drift");
        assertEq(VAULT.calculateAtomId(bytes(STARTS_ON_DATA)), STARTS_ON, "starts_on id drift");
        assertEq(VAULT.calculateAtomId(bytes(ENDS_ON_DATA)), ENDS_ON, "ends_on id drift");
        assertTrue(VAULT.isAtom(COLLECTION) && VAULT.isAtom(BEST_OF) && VAULT.isAtom(STARTS_ON) && VAULT.isAtom(ENDS_ON));

        // The enforcer, as the deploy script builds it on testnet; account 1 is a listed admin.
        coFounder = makeAddr("coFounder");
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
            coFounder,
            admins
        );
        vm.deal(admin, 10 ether);

        // Two quests in the collection, two entries on `quest`, one on `quest2`.
        quest = _atom(fixtures, "quest-vote-enforcer-fork-fixture: quest");
        quest2 = _atom(fixtures, "quest-vote-enforcer-fork-fixture: quest 2");
        entry1 = _atom(fixtures, "quest-vote-enforcer-fork-fixture: entry 1");
        entry2 = _atom(fixtures, "quest-vote-enforcer-fork-fixture: entry 2");
        _triple(fixtures, quest, BEST_OF, COLLECTION);
        _triple(fixtures, quest2, BEST_OF, COLLECTION);
        triple1 = _triple(fixtures, entry1, BEST_OF, quest);
        triple2 = _triple(fixtures, entry2, BEST_OF, quest);
        quest2Triple = _triple(fixtures, entry1, BEST_OF, quest2);

        // A quest that started 3 days ago and ends in 2 days, scheduled by the admin as timestamp
        // atoms (ADR 0002): its delegation window is open from now for a day, with no time travel.
        start = block.timestamp - 3 days;
        end = block.timestamp + 2 days;
        _scheduleBy(admin, quest, start, end);
        _scheduleBy(admin, quest2, start, end);

        // Voting accounts (spec ADR 0003): owned by the wallet, funded, approved with BOTH.
        (walletA, pkA) = makeAddrAndKey("walletA");
        (walletB, pkB) = makeAddrAndKey("walletB");
        (walletC, pkC) = makeAddrAndKey("walletC");
        vaA = _votingAccount(walletA);
        vaB = _votingAccount(walletB);
        vaC = _votingAccount(walletC);
    }

    ////////////////////////////// Fixture helpers //////////////////////////////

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

    /// `(questId, predicate, "<timestamp>")` created by `holder`, then a FOR deposit by `holder`.
    function _dateBy(address holder, bytes32 questId, bytes32 predicate, uint256 timestamp)
        internal
        returns (bytes32 triple)
    {
        vm.deal(holder, holder.balance + 1 ether);
        bytes32 atom = _atom(holder, vm.toString(timestamp));
        triple = _triple(holder, questId, predicate, atom);
        vm.prank(holder);
        VAULT.deposit{value: 0.01 ether}(holder, triple, curveId, 0);
    }

    function _scheduleBy(address holder, bytes32 questId, uint256 s, uint256 e) internal {
        _dateBy(holder, questId, STARTS_ON, s);
        _dateBy(holder, questId, ENDS_ON, e);
    }

    function _votingAccount(address owner) internal returns (address account) {
        account = address(
            new ERC1967Proxy(
                HYBRID_IMPL,
                abi.encodeWithSelector(
                    HybridDeleGator.initialize.selector, owner, new string[](0), new uint256[](0), new uint256[](0)
                )
            )
        );
        vm.deal(account, 5 ether);
        vm.deal(owner, 1 ether);
        vm.prank(owner);
        VAULT.approve(account, 3); // BOTH
    }

    ////////////////////////////// Delegations //////////////////////////////

    function _qve(address owner, bytes32 domainId, uint256 cap) internal view returns (Caveat memory) {
        return Caveat({enforcer: address(enforcer), terms: abi.encode(owner, domainId, cap), args: ""});
    }

    function _only(Caveat memory c) internal pure returns (Caveat[] memory list) {
        list = new Caveat[](1);
        list[0] = c;
    }

    function _sign(uint256 pk, Delegation memory d) internal view returns (Delegation memory) {
        bytes32 digest = MessageHashUtils.toTypedDataHash(MANAGER.getDomainHash(), MANAGER.getDelegationHash(d));
        (uint8 v, bytes32 r, bytes32 s_) = vm.sign(pk, digest);
        d.signature = abi.encodePacked(r, s_, v);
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

    /// Self-delegation: voting account to its own wallet, no cap (spec ADR 0003).
    function _self(address va, address wallet, uint256 pk) internal view returns (Delegation memory) {
        return _sign(pk, _delegation(va, wallet, ROOT_AUTHORITY, _only(_qve(wallet, COLLECTION, NO_CAP)), 1));
    }

    /// A's voice to B's wallet, every quest, 1 TRUST per quest.
    function _aToB() internal view returns (Delegation memory) {
        return _sign(pkA, _delegation(vaA, walletB, ROOT_AUTHORITY, _only(_qve(walletA, COLLECTION, CAP)), 2));
    }

    /// A's voice to C's wallet, `quest` only.
    function _aToCQuestOnly() internal view returns (Delegation memory) {
        return _sign(pkA, _delegation(vaA, walletC, ROOT_AUTHORITY, _only(_qve(walletA, quest, CAP)), 3));
    }

    /// B's voice to C's wallet, every quest.
    function _bToC() internal view returns (Delegation memory) {
        return _sign(pkB, _delegation(vaB, walletC, ROOT_AUTHORITY, _only(_qve(walletB, COLLECTION, CAP)), 2));
    }

    /// Relay: B's wallet passes A's voice to C's wallet, narrowed to `quest` and 0.2 TRUST (ADR 0004).
    function _relayBToCForA() internal view returns (Delegation memory) {
        return _sign(
            pkB, _delegation(walletB, walletC, MANAGER.getDelegationHash(_aToB()), _only(_qve(walletA, quest, 0.2 ether)), 4)
        );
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

    ////////////////////////////// Args and executions //////////////////////////////

    function _args(bytes32 questId, bytes32 entry) internal view returns (bytes memory) {
        bytes32[] memory entries = new bytes32[](1);
        entries[0] = entry;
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

    function _redeemExec(address receiver, bytes32 termId, uint256 shares) internal view returns (bytes memory) {
        return abi.encodePacked(
            address(VAULT), uint256(0), abi.encodeCall(IMultiVault.redeem, (receiver, termId, curveId, shares, 0))
        );
    }

    /// One `redeemDelegations` with one chain on `quest`/`entry`, sent by `redeemer`.
    function _redeem(address redeemer, Delegation[] memory chain, bytes32 questId, bytes32 entry, bytes memory exec)
        internal
    {
        _redeemMany(redeemer, _asList(_context(chain, _args(questId, entry))), _asList(exec));
    }

    function _redeemMany(address redeemer, bytes[] memory contexts, bytes[] memory executions) internal {
        ModeCode[] memory modes = new ModeCode[](contexts.length);
        for (uint256 i; i < modes.length; ++i) {
            modes[i] = ModeLib.encodeSimpleSingle();
        }
        vm.prank(redeemer);
        MANAGER.redeemDelegations(contexts, modes, executions);
    }

    function _asList(bytes memory item) internal pure returns (bytes[] memory list) {
        list = new bytes[](1);
        list[0] = item;
    }

    /// Native revocation with no bundler: the wallet submits its voting account's user operation
    /// calling `disableDelegation` to the EntryPoint itself.
    function _revoke(address votingAccount, uint256 ownerPk, address owner, Delegation memory d) internal {
        PackedUserOperation memory op = PackedUserOperation({
            sender: votingAccount,
            nonce: HybridDeleGator(payable(votingAccount)).getNonce(),
            initCode: "",
            callData: abi.encodeWithSelector(DeleGatorCore.disableDelegation.selector, d),
            accountGasLimits: bytes32((uint256(300_000) << 128) | uint256(300_000)),
            preVerificationGas: 60_000,
            gasFees: bytes32((uint256(1 gwei) << 128) | uint256(1 gwei)),
            paymasterAndData: "",
            signature: ""
        });
        bytes32 digest = HybridDeleGator(payable(votingAccount)).getPackedUserOperationTypedDataHash(op);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ownerPk, digest);
        op.signature = abi.encodePacked(r, s, v);
        PackedUserOperation[] memory ops = new PackedUserOperation[](1);
        ops[0] = op;
        vm.prank(owner, owner);
        ENTRY_POINT.handleOps(ops, payable(owner));
        assertTrue(MANAGER.disabledDelegations(MANAGER.getDelegationHash(d)), "revocation did not land");
    }

    function _toWindow() internal {
        vm.warp(start + OPENS);
    }

    function _hash(Delegation memory d) internal pure returns (bytes32) {
        return MANAGER.getDelegationHash(d);
    }

    ////////////////////////////// Sanity //////////////////////////////

    /// The real vault's `getVaultType` on an unknown id reverts with the selector the mock mirrors.
    function test_Fork_VaultGetVaultTypeRevertsOnAnUnknownId() public {
        bytes32 unknown = keccak256("never created");
        vm.expectRevert(abi.encodeWithSelector(bytes4(0xbdd4a699), unknown));
        VAULT.getVaultType(unknown);
    }

    function test_Fork_Setup() public view {
        assertEq(address(enforcer.MULTI_VAULT()), address(VAULT));
        assertEq(enforcer.owner(), coFounder);
        assertTrue(enforcer.isAdmin(admin));
        assertEq(HybridDeleGator(payable(vaA)).owner(), walletA);
        bytes32 startTriple = VAULT.calculateTripleId(quest, STARTS_ON, VAULT.calculateAtomId(bytes(vm.toString(start))));
        assertEq(VAULT.getVaultType(startTriple), 1);
        assertGt(VAULT.getShares(admin, startTriple, curveId), 0);
    }

    ////////////////////////////// Self-delegation: the owner //////////////////////////////

    /// The owner votes through its self-delegation in the last 24 h, when delegates may not, above
    /// any cap; the shares land on the wallet, the voting account pays, no use is recorded.
    function test_Fork_Owner_VotesThroughSelfDelegation() public {
        vm.warp(end - CLOSES + 1);
        uint256 accountBefore = vaA.balance;
        Delegation memory self = _self(vaA, walletA, pkA);
        _redeem(walletA, _chain1(self), quest, entry1, _depositExec(walletA, triple1, 2 ether));
        assertGt(VAULT.getShares(walletA, triple1, curveId), 0, "shares not on the wallet");
        assertEq(VAULT.getShares(vaA, triple1, curveId), 0, "shares on the voting account");
        assertEq(accountBefore - vaA.balance, 2 ether, "TRUST not paid by the voting account");
        assertFalse(enforcer.isUsed(address(MANAGER), _hash(self), quest));
    }

    /// The owner redeems at any time; the TRUST returns to the wallet.
    function test_Fork_Owner_Redeems() public {
        Delegation memory self = _self(vaA, walletA, pkA);
        _redeem(walletA, _chain1(self), quest, entry1, _depositExec(walletA, triple1, VOTE));
        uint256 shares = VAULT.getShares(walletA, triple1, curveId);
        uint256 walletBefore = walletA.balance;
        uint256 accountBefore = vaA.balance;
        _redeem(walletA, _chain1(self), quest, entry1, _redeemExec(walletA, triple1, shares));
        assertEq(VAULT.getShares(walletA, triple1, curveId), 0);
        assertGt(walletA.balance, walletBefore, "TRUST not back on the wallet");
        assertEq(vaA.balance, accountBefore, "voting account paid");
    }

    /// The owner withdraws what a delegate placed (ADR 0004: the owner keeps the last word).
    function test_Fork_Owner_RedeemsWhatADelegatePlaced() public {
        _toWindow();
        _redeem(walletB, _chain1(_aToB()), quest, entry1, _depositExec(walletA, triple1, VOTE));
        uint256 shares = VAULT.getShares(walletA, triple1, curveId);
        _redeem(walletA, _chain1(_self(vaA, walletA, pkA)), quest, entry1, _redeemExec(walletA, triple1, shares));
        assertEq(VAULT.getShares(walletA, triple1, curveId), 0);
    }

    ////////////////////////////// Delegations: domain = collection, domain = quest //////////////////////////////

    function test_Fork_CollectionDelegation_DelegateVotesInTheWindow() public {
        _toWindow();
        Delegation memory d = _aToB();
        vm.expectEmit(true, true, true, true, address(enforcer));
        emit QuestVoteEnforcer.DelegationUsed(address(MANAGER), _hash(d), quest, walletA, walletB);
        _redeem(walletB, _chain1(d), quest, entry1, _depositExec(walletA, triple1, VOTE));
        assertGt(VAULT.getShares(walletA, triple1, curveId), 0, "shares not on the owner's wallet");
        assertEq(VAULT.getShares(walletB, triple1, curveId), 0, "shares on the delegate");
        assertTrue(enforcer.isUsed(address(MANAGER), _hash(d), quest));
    }

    /// The same collection delegation is usable once on each quest.
    function test_Fork_CollectionDelegation_VotesOnceOnEachQuest() public {
        _toWindow();
        _redeem(walletB, _chain1(_aToB()), quest, entry1, _depositExec(walletA, triple1, VOTE));
        _redeem(walletB, _chain1(_aToB()), quest2, entry1, _depositExec(walletA, quest2Triple, VOTE));
        assertGt(VAULT.getShares(walletA, quest2Triple, curveId), 0);
    }

    function test_Fork_QuestDelegation_DelegateVotesOnItsQuest() public {
        _toWindow();
        _redeem(walletC, _chain1(_aToCQuestOnly()), quest, entry1, _depositExec(walletA, triple1, VOTE));
        assertGt(VAULT.getShares(walletA, triple1, curveId), 0);
    }

    function test_Fork_RevertWhen_QuestDelegationVotesOnAnotherQuest() public {
        _toWindow();
        Delegation[] memory chain = _chain1(_aToCQuestOnly());
        bytes memory exec = _depositExec(walletA, quest2Triple, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.QuestNotInDomain.selector, quest2, quest));
        _redeem(walletC, chain, quest2, entry1, exec);
    }

    /// The domain escape (ADR 0031): the delegate creates `(quest2, best of, quest)` on the real
    /// vault, and its quest-scoped voice still cannot vote on quest2.
    function test_Fork_RevertWhen_QuestDelegationLinksAnotherQuest() public {
        _toWindow();
        vm.deal(walletC, walletC.balance + 1 ether);
        _triple(walletC, quest2, BEST_OF, quest);
        Delegation[] memory chain = _chain1(_aToCQuestOnly());
        bytes memory exec = _depositExec(walletA, quest2Triple, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.QuestNotInDomain.selector, quest2, quest));
        _redeem(walletC, chain, quest2, entry1, exec);
    }

    /// The same escape through a relay narrowed to one quest.
    function test_Fork_RevertWhen_RelayLinksAnotherQuestUnderItsNarrowedDomain() public {
        _toWindow();
        vm.deal(walletC, walletC.balance + 1 ether);
        _triple(walletC, quest2, BEST_OF, quest);
        Delegation[] memory chain = _chain2(_relayBToCForA(), _aToB());
        bytes memory exec = _depositExec(walletA, quest2Triple, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.QuestNotInDomain.selector, quest2, quest));
        _redeem(walletC, chain, quest2, entry1, exec);
    }

    ////////////////////////////// Relay: narrowing, shared use (ADR 0004) //////////////////////////////

    function test_Fork_Relay_SubDelegateVotesWithinTheNarrowedCap() public {
        _toWindow();
        Delegation memory root = _aToB();
        Delegation memory relay = _relayBToCForA();
        vm.expectEmit(true, true, true, true, address(enforcer));
        emit QuestVoteEnforcer.DelegationUsed(address(MANAGER), _hash(relay), quest, walletA, walletC);
        vm.expectEmit(true, true, true, true, address(enforcer));
        emit QuestVoteEnforcer.DelegationUsed(address(MANAGER), _hash(root), quest, walletA, walletC);
        _redeem(walletC, _chain2(relay, root), quest, entry1, _depositExec(walletA, triple1, 0.2 ether));
        assertGt(VAULT.getShares(walletA, triple1, curveId), 0, "shares not on the owner's wallet");
        assertTrue(enforcer.isUsed(address(MANAGER), _hash(root), quest), "root use not recorded");
    }

    function test_Fork_RevertWhen_RelayExceedsItsNarrowedCap() public {
        _toWindow();
        Delegation[] memory chain = _chain2(_relayBToCForA(), _aToB());
        bytes memory exec = _depositExec(walletA, triple1, 0.3 ether);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CapExceeded.selector, 0.3 ether, 0.2 ether));
        _redeem(walletC, chain, quest, entry1, exec);
    }

    function test_Fork_RevertWhen_RelayVotesOutsideItsNarrowedDomain() public {
        _toWindow();
        Delegation[] memory chain = _chain2(_relayBToCForA(), _aToB());
        bytes memory exec = _depositExec(walletA, quest2Triple, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.QuestNotInDomain.selector, quest2, quest));
        _redeem(walletC, chain, quest2, entry1, exec);
    }

    /// The delegate votes first; the sub-delegate then meets the root's flag.
    function test_Fork_RevertWhen_SubDelegateVotesAfterTheDelegate() public {
        _toWindow();
        Delegation memory root = _aToB();
        _redeem(walletB, _chain1(root), quest, entry1, _depositExec(walletA, triple1, VOTE));
        Delegation[] memory chain = _chain2(_relayBToCForA(), root);
        bytes memory exec = _depositExec(walletA, triple2, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationAlreadyUsed.selector, _hash(root), quest));
        _redeem(walletC, chain, quest, entry2, exec);
    }

    /// The sub-delegate votes first; the delegate then meets the root's flag.
    function test_Fork_RevertWhen_DelegateVotesAfterTheSubDelegate() public {
        _toWindow();
        Delegation memory root = _aToB();
        _redeem(walletC, _chain2(_relayBToCForA(), root), quest, entry1, _depositExec(walletA, triple1, VOTE));
        Delegation[] memory chain = _chain1(root);
        bytes memory exec = _depositExec(walletA, triple2, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationAlreadyUsed.selector, _hash(root), quest));
        _redeem(walletB, chain, quest, entry2, exec);
    }

    function test_Fork_RevertWhen_DelegateUsesTheDelegationTwice() public {
        _toWindow();
        Delegation memory d = _aToB();
        _redeem(walletB, _chain1(d), quest, entry1, _depositExec(walletA, triple1, VOTE));
        Delegation[] memory chain = _chain1(d);
        bytes memory exec = _depositExec(walletA, triple2, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationAlreadyUsed.selector, _hash(d), quest));
        _redeem(walletB, chain, quest, entry2, exec);
    }

    /// Two chains through the same root in one call: the second meets the first one's flag.
    function test_Fork_RevertWhen_TwoChainsOfOneRootInOneCall() public {
        _toWindow();
        Delegation memory root = _aToB();
        Delegation memory leafSelf = _sign(
            pkB, _delegation(walletB, walletB, _hash(root), _only(_qve(walletA, COLLECTION, CAP)), 5)
        );
        bytes[] memory contexts = new bytes[](2);
        bytes[] memory execs = new bytes[](2);
        contexts[0] = _context(_chain2(leafSelf, root), _args(quest, entry1));
        execs[0] = _depositExec(walletA, triple1, VOTE);
        contexts[1] = _context(_chain1(root), _args(quest, entry2));
        execs[1] = _depositExec(walletA, triple2, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationAlreadyUsed.selector, _hash(root), quest));
        _redeemMany(walletB, contexts, execs);
    }

    /// A delegate votes their own voice and two carried voices in one transaction (ADR 0006).
    function test_Fork_DelegateVotesThreeVoicesInOneTransaction() public {
        _toWindow();
        bytes[] memory contexts = new bytes[](3);
        bytes[] memory execs = new bytes[](3);
        contexts[0] = _context(_chain1(_self(vaC, walletC, pkC)), _args(quest, entry1));
        execs[0] = _depositExec(walletC, triple1, VOTE);
        contexts[1] = _context(_chain1(_bToC()), _args(quest, entry1));
        execs[1] = _depositExec(walletB, triple1, VOTE);
        contexts[2] = _context(_chain2(_relayBToCForA(), _aToB()), _args(quest, entry1));
        execs[2] = _depositExec(walletA, triple1, VOTE);
        _redeemMany(walletC, contexts, execs);
        assertGt(VAULT.getShares(walletC, triple1, curveId), 0, "C's voice");
        assertGt(VAULT.getShares(walletB, triple1, curveId), 0, "B's voice");
        assertGt(VAULT.getShares(walletA, triple1, curveId), 0, "A's voice");
    }

    ////////////////////////////// Delegated limits //////////////////////////////

    function test_Fork_RevertWhen_DelegateRedeems() public {
        _redeem(walletA, _chain1(_self(vaA, walletA, pkA)), quest, entry1, _depositExec(walletA, triple1, VOTE));
        _toWindow();
        uint256 shares = VAULT.getShares(walletA, triple1, curveId);
        Delegation[] memory chain = _chain1(_aToB());
        bytes memory exec = _redeemExec(walletA, triple1, shares);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegateCannotRedeem.selector, walletB, walletA));
        _redeem(walletB, chain, quest, entry1, exec);
    }

    function test_Fork_Delegate_DepositsExactlyTheCap() public {
        _toWindow();
        _redeem(walletB, _chain1(_aToB()), quest, entry1, _depositExec(walletA, triple1, CAP));
    }

    function test_Fork_RevertWhen_DelegateExceedsTheCap() public {
        _toWindow();
        Delegation[] memory chain = _chain1(_aToB());
        bytes memory exec = _depositExec(walletA, triple1, CAP + 1);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CapExceeded.selector, CAP + 1, CAP));
        _redeem(walletB, chain, quest, entry1, exec);
    }

    function test_Fork_RevertWhen_DelegateDepositsOnAnotherCurve() public {
        _toWindow();
        Delegation[] memory chain = _chain1(_aToB());
        bytes memory exec = abi.encodePacked(
            address(VAULT), VOTE, abi.encodeCall(IMultiVault.deposit, (walletA, triple1, OTHER_CURVE, 0))
        );
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CurveNotDefault.selector, OTHER_CURVE, curveId));
        _redeem(walletB, chain, quest, entry1, exec);
    }

    ////////////////////////////// Window edges //////////////////////////////

    /// Past-start schedule, no warp: the quest started 3 days ago, so a delegate votes at once.
    function test_Fork_PastStart_DelegateVotesWithoutWarping() public {
        assertEq(block.timestamp, start + OPENS, "setUp schedule is not 3 days old");
        _redeem(walletB, _chain1(_aToB()), quest, entry1, _depositExec(walletA, triple1, VOTE));
        assertGt(VAULT.getShares(walletA, triple1, curveId), 0);
    }

    function test_Fork_Delegate_VotesAtTheOpening() public {
        vm.warp(start + OPENS);
        _redeem(walletB, _chain1(_aToB()), quest, entry1, _depositExec(walletA, triple1, VOTE));
    }

    function test_Fork_Delegate_VotesAtTheClosing() public {
        vm.warp(end - CLOSES);
        _redeem(walletB, _chain1(_aToB()), quest, entry1, _depositExec(walletA, triple1, VOTE));
    }

    function test_Fork_RevertWhen_DelegateVotesBeforeTheOpening() public {
        vm.warp(start + OPENS - 1);
        Delegation[] memory chain = _chain1(_aToB());
        bytes memory exec = _depositExec(walletA, triple1, VOTE);
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.OutsideDelegationWindow.selector, quest, start, end, start + OPENS - 1)
        );
        _redeem(walletB, chain, quest, entry1, exec);
    }

    function test_Fork_RevertWhen_DelegateVotesAfterTheClosing() public {
        vm.warp(end - CLOSES + 1);
        Delegation[] memory chain = _chain1(_aToB());
        bytes memory exec = _depositExec(walletA, triple1, VOTE);
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.OutsideDelegationWindow.selector, quest, start, end, end - CLOSES + 1)
        );
        _redeem(walletB, chain, quest, entry1, exec);
    }

    ////////////////////////////// Schedule authority (ADR 0002) //////////////////////////////

    /// A schedule written and held by someone who is not a listed admin does not count.
    function test_Fork_RevertWhen_ScheduleIsHeldByAnUnlistedAccount() public {
        address impostor = makeAddr("impostor");
        uint256 fakeStart = start - 1 hours;
        _dateBy(impostor, quest, STARTS_ON, fakeStart);
        vm.warp(fakeStart + OPENS);
        Delegation[] memory chain = _chain1(_aToB());
        bytes32[] memory entries = new bytes32[](1);
        entries[0] = entry1;
        bytes memory args = abi.encode(
            QuestVoteEnforcer.Args({
                questId: quest,
                entryIds: entries,
                startsOn: QuestVoteEnforcer.ScheduleWitness({timestamp: bytes(vm.toString(fakeStart)), admin: impostor}),
                endsOn: QuestVoteEnforcer.ScheduleWitness({timestamp: bytes(vm.toString(end)), admin: admin})
            })
        );
        bytes memory context = _context(chain, args);
        bytes memory exec = _depositExec(walletA, triple1, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotAnAdmin.selector, impostor));
        _redeemMany(walletB, _asList(context), _asList(exec));
    }

    /// A listed admin who created the schedule triple with the bare triple cost holds no shares
    /// on it, so it does not count (ADR 0002: an admin holds it): scheduling must stake.
    function test_Fork_RevertWhen_AdminCreatedTheScheduleWithoutStaking() public {
        bytes32 quest3 = _atom(admin, "quest-vote-enforcer-fork-fixture: quest 3");
        _triple(admin, quest3, BEST_OF, COLLECTION);
        bytes32 term = _triple(admin, entry1, BEST_OF, quest3);
        bytes32 startAtom = _atom(admin, vm.toString(start));
        bytes32 startTriple = _triple(admin, quest3, STARTS_ON, startAtom);
        _dateBy(admin, quest3, ENDS_ON, end);
        assertEq(VAULT.getShares(admin, startTriple, curveId), 0, "bare creation gave shares");
        _toWindow();
        Delegation[] memory chain = _chain1(_aToB());
        bytes memory exec = _depositExec(walletA, term, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.ScheduleNotHeld.selector, startTriple, admin));
        _redeem(walletB, chain, quest3, entry1, exec);
    }

    /// Delisting the admin withdraws its schedules from the next vote on.
    function test_Fork_RevertWhen_ScheduleAdminIsDelisted() public {
        vm.prank(coFounder);
        enforcer.setAdmin(admin, false);
        _toWindow();
        Delegation[] memory chain = _chain1(_aToB());
        bytes memory exec = _depositExec(walletA, triple1, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotAnAdmin.selector, admin));
        _redeem(walletB, chain, quest, entry1, exec);
    }

    ////////////////////////////// Expiry, revocation, foreign accounts //////////////////////////////

    function _expiring(uint256 expiry) internal view returns (Delegation memory) {
        Caveat[] memory c = new Caveat[](2);
        c[0] = Caveat({enforcer: TIMESTAMP_ENFORCER, terms: abi.encodePacked(uint128(0), uint128(expiry)), args: ""});
        c[1] = _qve(walletA, COLLECTION, CAP);
        return _sign(pkA, _delegation(vaA, walletB, ROOT_AUTHORITY, c, 6));
    }

    function test_Fork_Expiry_DelegateVotesBeforeTheExpiry() public {
        _toWindow();
        _redeem(walletB, _chain1(_expiring(block.timestamp + 1)), quest, entry1, _depositExec(walletA, triple1, VOTE));
    }

    function test_Fork_RevertWhen_DelegationExpired() public {
        _toWindow();
        Delegation[] memory chain = _chain1(_expiring(block.timestamp));
        bytes memory exec = _depositExec(walletA, triple1, VOTE);
        vm.expectRevert(bytes("TimestampEnforcer:expired-delegation"));
        _redeem(walletB, chain, quest, entry1, exec);
    }

    function test_Fork_RevertWhen_DelegationIsRevoked() public {
        Delegation memory d = _aToB();
        _revoke(vaA, pkA, walletA, d);
        _toWindow();
        Delegation[] memory chain = _chain1(d);
        bytes memory exec = _depositExec(walletA, triple1, VOTE);
        vm.expectRevert(IDelegationManager.CannotUseADisabledDelegation.selector);
        _redeem(walletB, chain, quest, entry1, exec);
    }

    /// A stranger's voting account signs terms naming A's wallet: the vault refuses the deposit
    /// (A approved only its own voting account), so the stranger cannot vote in A's name.
    function test_Fork_RevertWhen_StrangerVotingAccountNamesAnotherWallet() public {
        _toWindow();
        Delegation memory forged =
            _sign(pkC, _delegation(vaC, walletB, ROOT_AUTHORITY, _only(_qve(walletA, COLLECTION, CAP)), 7));
        Delegation[] memory chain = _chain1(forged);
        bytes memory exec = _depositExec(walletA, triple1, VOTE);
        // MultiVault_SenderNotApproved(): selector from `cast sig`, revert seen on 0x2Ece.
        vm.expectRevert(bytes4(keccak256("MultiVault_SenderNotApproved()")));
        _redeem(walletB, chain, quest, entry1, exec);
        assertFalse(enforcer.isUsed(address(MANAGER), _hash(forged), quest));
    }
}
