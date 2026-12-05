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

import {QuestScope} from "../../src/QuestScope.sol";
import {IMultiVault} from "../../src/interfaces/IMultiVault.sol";

/// @notice Fork suite on Intuition testnet 13579: the real MultiVault v1.1.0, the real
///         DelegationManager v1.3.0, the real standard enforcers and HybridDeleGator voting
///         accounts, with the caveat set of spec ch. 5.3 (ADR 0046): QuestScope on the root link
///         only, a 1 TRUST `ValueLte` cap on voice delegations and relays. Covers G1-G6 end to
///         end and pins ADR 0020 (redeemed TRUST goes to the wallet) and ADR 0030 (voice
///         delegations and relays name the recipient's wallet). Nothing is broadcast: all state
///         lives in the fork.
contract QuestScopeForkTest is Test {
    string internal constant DEFAULT_RPC = "https://testnet.rpc.intuition.systems/http";
    // Pinned so Foundry caches the fork state (the public RPC rate-limits): `cast block-number`
    // on 13579, 2026-12-05. Override with INTUITION_FORK_BLOCK.
    uint256 internal constant DEFAULT_FORK_BLOCK = 9_537_405;

    // The indexed testnet MultiVault (ADR 0028). Costs and the curve id are read on chain in the
    // fixtures, never hardcoded.
    IMultiVault internal constant VAULT = IMultiVault(0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91);
    // Delegation Framework v1.3.0 canonical addresses: CLAUDE.md and the framework's
    // documents/Deployments.md (v1.3.0 section, in dependencies/delegation-framework-1.3.0);
    // code presence at the fork block checked in setUp (`cast code --block 9537405` also shows
    // code at each, 2026-12-05).
    IDelegationManager internal constant MANAGER = IDelegationManager(0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3);
    address internal constant HYBRID_IMPL = 0x48dBe696A4D990079e039489bA2053B36E8FFEC4;
    IEntryPoint internal constant ENTRY_POINT = IEntryPoint(0x0000000071727De22E5E9d8BAf0edAc6f37da032);
    address internal constant ALLOWED_TARGETS = 0x7F20f61b1f09b08D970938F6fa563634d65c4EeB;
    address internal constant ALLOWED_METHODS = 0x2c21fD0Cb9DC8445CB3fb0DC5E7Bb0Aca01842B5;
    address internal constant VALUE_LTE = 0x92Bf12322527cAA612fd31a0e810472BBB106A8F;

    bytes32 internal constant ROOT_AUTHORITY = bytes32(type(uint256).max);

    // The app's canonical atoms (testnet GraphQL https://testnet.intuition.sh/v1/graphql, query by
    // label 2026-12-05); both exist on 0x2Ece (`isTermCreated`, cast, block 9,537,405). setUp
    // checks each id against `calculateAtomId(data)` and creates it only if missing.
    bytes32 internal constant BEST_OF = 0xda00c8b305eda3350956f78c2d14b6cd7d794cadac6d2bb23d4d425abf002313;
    string internal constant BEST_OF_DATA = "ipfs://bafkreifwfwm2kt5x7ov5w7udfld2g43abxthpypjfwzhwweiuhnve6eqkm";
    bytes32 internal constant COLLECTION = 0xae2a10b4b578a90f843ca9b13ec2d6ee5471e0d67d9290852717e60ecab68659;
    string internal constant COLLECTION_DATA = "ipfs://bafkreiatla64qyodt7o2ytaq6zmzq63nt7hs4kd5cenqsjzxdhvxqtzgqy";

    /// The delegation delay (ADR 0043) and the per-cast cap on voice delegations and relays (ADR 0046).
    uint64 internal constant DELAY = 5 days;
    uint256 internal constant CAP = 1 ether;
    uint256 internal constant VOTE = 0.1 ether;
    /// A non-default curve registered on 13579 (see the curve tests).
    uint256 internal constant OTHER_CURVE = 2;

    QuestScope internal scope;
    uint256 internal curveId;
    uint64 internal start;
    uint64 internal end;

    // Test-only fixture atoms (plain strings, fork state only); never deployment values.
    bytes32 internal quest;
    bytes32 internal outsideQuest;
    bytes32 internal entry1;
    bytes32 internal entry2;
    bytes32 internal triple1;
    bytes32 internal triple2;
    bytes32 internal outsideTriple;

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
        vm.createSelectFork(
            vm.envOr("INTUITION_TESTNET_RPC", DEFAULT_RPC), vm.envOr("INTUITION_FORK_BLOCK", DEFAULT_FORK_BLOCK)
        );
        assertEq(block.chainid, 13579, "not the Intuition testnet");
        assertGt(address(MANAGER).code.length, 0, "DelegationManager missing");
        assertGt(HYBRID_IMPL.code.length, 0, "HybridDeleGator missing");
        assertGt(address(ENTRY_POINT).code.length, 0, "EntryPoint missing");
        assertGt(ALLOWED_TARGETS.code.length, 0, "AllowedTargetsEnforcer missing");
        assertGt(ALLOWED_METHODS.code.length, 0, "AllowedMethodsEnforcer missing");
        assertGt(VALUE_LTE.code.length, 0, "ValueLteEnforcer missing");
        (, curveId) = VAULT.getBondingCurveConfig();
        assertTrue(curveId != OTHER_CURVE, "curve 2 is the default");

        address fixtures = makeAddr("fixtureCreator");
        vm.deal(fixtures, 100 ether);

        // Atoms.
        assertEq(_atom(fixtures, BEST_OF_DATA), BEST_OF, "best of id drift");
        assertEq(_atom(fixtures, COLLECTION_DATA), COLLECTION, "collection id drift");
        quest = _atom(fixtures, "quest-scope-fork-fixture: quest");
        outsideQuest = _atom(fixtures, "quest-scope-fork-fixture: quest outside the collection");
        entry1 = _atom(fixtures, "quest-scope-fork-fixture: entry 1");
        entry2 = _atom(fixtures, "quest-scope-fork-fixture: entry 2");

        // Triples: `quest` is in the collection, `outsideQuest` is not.
        _triple(fixtures, quest, BEST_OF, COLLECTION);
        triple1 = _triple(fixtures, entry1, BEST_OF, quest);
        triple2 = _triple(fixtures, entry2, BEST_OF, quest);
        outsideTriple = _triple(fixtures, entry1, BEST_OF, outsideQuest);
        assertFalse(VAULT.isTermCreated(VAULT.calculateTripleId(outsideQuest, BEST_OF, COLLECTION)));

        // The quest admin deploys nothing; it only writes the schedule (ADR 0043, 0049).
        admin = makeAddr("questAdmin");
        scope = new QuestScope(VAULT, BEST_OF, COLLECTION, DELAY, admin);
        start = uint64(block.timestamp + 1 days);
        end = start + 7 days - 1;
        vm.prank(admin);
        scope.setSchedule(quest, start, end);

        // Voting accounts (spec ch. 5.1): funded, approved on the vault with BOTH.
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

    ////////////////////////////// Caveat sets (spec ch. 5.3, ADR 0046) //////////////////////////////

    function _targets() internal pure returns (Caveat memory) {
        return Caveat({enforcer: ALLOWED_TARGETS, terms: abi.encodePacked(address(VAULT)), args: ""});
    }

    function _methods(bool withRedeem) internal pure returns (Caveat memory) {
        bytes memory selectors = withRedeem
            ? abi.encodePacked(
                IMultiVault.deposit.selector,
                IMultiVault.depositBatch.selector,
                IMultiVault.redeem.selector,
                IMultiVault.redeemBatch.selector
            )
            : abi.encodePacked(IMultiVault.deposit.selector, IMultiVault.depositBatch.selector);
        return Caveat({enforcer: ALLOWED_METHODS, terms: selectors, args: ""});
    }

    function _cap() internal pure returns (Caveat memory) {
        return Caveat({enforcer: VALUE_LTE, terms: abi.encode(CAP), args: ""});
    }

    function _scope(address owner) internal view returns (Caveat memory) {
        return Caveat({enforcer: address(scope), terms: abi.encode(owner, COLLECTION), args: ""});
    }

    /// Self-delegation: AllowedTargets, AllowedMethods (four methods), QuestScope.
    function _selfCaveats(address owner) internal view returns (Caveat[] memory c) {
        c = new Caveat[](3);
        c[0] = _targets();
        c[1] = _methods(true);
        c[2] = _scope(owner);
    }

    /// Voice delegation: AllowedTargets, AllowedMethods (deposits), ValueLte 1 TRUST, QuestScope.
    function _voiceCaveats(address owner) internal view returns (Caveat[] memory c) {
        c = new Caveat[](4);
        c[0] = _targets();
        c[1] = _methods(false);
        c[2] = _cap();
        c[3] = _scope(owner);
    }

    /// Relay: AllowedTargets, AllowedMethods (deposits), ValueLte 1 TRUST; no QuestScope.
    function _relayCaveats() internal pure returns (Caveat[] memory c) {
        c = new Caveat[](3);
        c[0] = _targets();
        c[1] = _methods(false);
        c[2] = _cap();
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

    // Self-delegations: voting account to own wallet (spec ch. 5.2).
    function _selfA() internal view returns (Delegation memory) {
        return _sign(pkA, _delegation(vaA, walletA, ROOT_AUTHORITY, _selfCaveats(walletA), 1));
    }

    function _selfC() internal view returns (Delegation memory) {
        return _sign(pkC, _delegation(vaC, walletC, ROOT_AUTHORITY, _selfCaveats(walletC), 1));
    }

    // Voice delegations: owner's voting account to the delegate's wallet (ADR 0030).
    function _aToB() internal view returns (Delegation memory) {
        return _sign(pkA, _delegation(vaA, walletB, ROOT_AUTHORITY, _voiceCaveats(walletA), 2));
    }

    function _aToC() internal view returns (Delegation memory) {
        return _sign(pkA, _delegation(vaA, walletC, ROOT_AUTHORITY, _voiceCaveats(walletA), 3));
    }

    function _bToC() internal view returns (Delegation memory) {
        return _sign(pkB, _delegation(vaB, walletC, ROOT_AUTHORITY, _voiceCaveats(walletB), 2));
    }

    // Relay: B's wallet passes A's voice to C's wallet, authority = A → B (spec ch. 5.3).
    function _relayBToCForA() internal view returns (Delegation memory) {
        return _sign(pkB, _delegation(walletB, walletC, MANAGER.getDelegationHash(_aToB()), _relayCaveats(), 4));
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

    /// Attaches the QuestScope args to every QuestScope caveat (args are outside the signed hash).
    function _context(Delegation[] memory chain, bytes32[] memory entries) internal view returns (bytes memory) {
        for (uint256 i; i < chain.length; ++i) {
            for (uint256 j; j < chain[i].caveats.length; ++j) {
                if (chain[i].caveats[j].enforcer == address(scope)) {
                    chain[i].caveats[j].args = abi.encode(quest, entries);
                }
            }
        }
        return abi.encode(chain);
    }

    function _one(bytes32 entry) internal pure returns (bytes32[] memory entries) {
        entries = new bytes32[](1);
        entries[0] = entry;
    }

    function _depositExec(address receiver, bytes32 termId, uint256 amount) internal view returns (bytes memory) {
        return
            abi.encodePacked(
                address(VAULT), amount, abi.encodeCall(IMultiVault.deposit, (receiver, termId, curveId, 0))
            );
    }

    function _redeemExec(address receiver, bytes32 termId, uint256 shares) internal view returns (bytes memory) {
        return abi.encodePacked(
            address(VAULT), uint256(0), abi.encodeCall(IMultiVault.redeem, (receiver, termId, curveId, shares, 0))
        );
    }

    /// One `redeemDelegations` with one chain, sent by `redeemer`.
    function _redeem(address redeemer, Delegation[] memory chain, bytes32 entry, bytes memory execution) internal {
        _redeemMany(redeemer, _asList(_context(chain, _one(entry))), _asList(execution));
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
    /// to the EntryPoint itself, calling `disableDelegation` (spec ch. 5.5, metamask-delegation.md).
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
        vm.warp(start + DELAY);
    }

    function _flag(address wallet) internal view returns (bool) {
        return scope.castFlag(address(MANAGER), quest, wallet);
    }

    ////////////////////////////// Sanity //////////////////////////////

    function test_Fork_Setup() public view {
        assertEq(address(scope.MULTI_VAULT()), address(VAULT));
        assertEq(scope.owner(), admin);
        (uint64 s, uint64 e) = scope.schedule(quest);
        assertEq(s, start);
        assertEq(e, end);
        assertEq(HybridDeleGator(payable(vaA)).owner(), walletA);
    }

    ////////////////////////////// Self-delegation (spec ch. 5.2, G1, G4) //////////////////////////////

    /// The owner votes through its self-delegation before the quest even starts (ADR 0043: the
    /// owner is never timed); the shares land on the wallet, the voting account pays.
    function test_Fork_Owner_VotesThroughSelfDelegation() public {
        assertLt(block.timestamp, start);
        uint256 accountBefore = vaA.balance;
        vm.expectEmit(true, true, true, true, address(scope));
        emit QuestScope.VoiceCast(address(MANAGER), quest, walletA, walletA);
        _redeem(walletA, _chain1(_selfA()), entry1, _depositExec(walletA, triple1, VOTE));
        assertGt(VAULT.getShares(walletA, triple1, curveId), 0, "shares not on the wallet");
        assertEq(VAULT.getShares(vaA, triple1, curveId), 0, "shares on the voting account");
        assertEq(accountBefore - vaA.balance, VOTE, "TRUST not paid by the voting account");
        assertTrue(_flag(walletA));
    }

    /// The 1 TRUST cap binds delegates only: the self-delegation carries none (spec ch. 5.3).
    function test_Fork_Owner_VotesAboveTheDelegateCap() public {
        _redeem(walletA, _chain1(_selfA()), entry1, _depositExec(walletA, triple1, 2 ether));
        assertGt(VAULT.getShares(walletA, triple1, curveId), 0);
    }

    /// G1: one redemption sets a whole split, FOR one entry and AGAINST another.
    function test_Fork_G1_OwnerSetsASplitInOneTransaction() public {
        bytes32 against2 = VAULT.getCounterIdFromTripleId(triple2);
        bytes32[] memory termIds = new bytes32[](2);
        termIds[0] = triple1;
        termIds[1] = against2;
        uint256[] memory curveIds = new uint256[](2);
        curveIds[0] = curveId;
        curveIds[1] = curveId;
        uint256[] memory assets = new uint256[](2);
        assets[0] = 0.3 ether;
        assets[1] = 0.2 ether;
        bytes memory exec = abi.encodePacked(
            address(VAULT),
            uint256(0.5 ether),
            abi.encodeCall(IMultiVault.depositBatch, (walletA, termIds, curveIds, assets, new uint256[](2)))
        );
        bytes32[] memory entries = new bytes32[](2);
        entries[0] = entry1;
        entries[1] = entry2;
        _redeemMany(walletA, _asList(_context(_chain1(_selfA()), entries)), _asList(exec));
        assertGt(VAULT.getShares(walletA, triple1, curveId), 0);
        assertGt(VAULT.getShares(walletA, against2, curveId), 0);
    }

    /// The owner withdraws at any time; the TRUST returns to the wallet (ADR 0020); the flag stays.
    function test_Fork_Owner_Withdraws() public {
        _redeem(walletA, _chain1(_selfA()), entry1, _depositExec(walletA, triple1, VOTE));
        uint256 shares = VAULT.getShares(walletA, triple1, curveId);
        uint256 walletBefore = walletA.balance;
        uint256 accountBefore = vaA.balance;
        _redeem(walletA, _chain1(_selfA()), entry1, _redeemExec(walletA, triple1, shares));
        assertEq(VAULT.getShares(walletA, triple1, curveId), 0);
        assertGt(walletA.balance, walletBefore, "TRUST not back on the wallet");
        assertEq(vaA.balance, accountBefore, "voting account paid");
        assertTrue(_flag(walletA), "a redemption cleared the flag");
    }

    function test_Fork_RevertWhen_OwnerVotesOnQuestOutsideCollection() public {
        Delegation[] memory chain = _chain1(_selfA());
        chain[0].caveats[2].args = abi.encode(outsideQuest, _one(entry1));
        bytes memory context = abi.encode(chain);
        bytes memory exec = _depositExec(walletA, outsideTriple, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.QuestNotInCollection.selector, outsideQuest, COLLECTION));
        _redeemMany(walletA, _asList(context), _asList(exec));
    }

    ////////////////////////////// Voice delegation A → B (G3, G5, G6) //////////////////////////////

    function test_Fork_Voice_DelegateCastsInTheWindow() public {
        _toWindow();
        vm.expectEmit(true, true, true, true, address(scope));
        emit QuestScope.VoiceCast(address(MANAGER), quest, walletA, walletB);
        _redeem(walletB, _chain1(_aToB()), entry1, _depositExec(walletA, triple1, VOTE));
        assertGt(VAULT.getShares(walletA, triple1, curveId), 0, "shares not on the owner's wallet");
        assertEq(VAULT.getShares(walletB, triple1, curveId), 0, "shares on the delegate");
        assertTrue(_flag(walletA));
    }

    function test_Fork_Voice_DelegateCastsAtTheCap() public {
        _toWindow();
        _redeem(walletB, _chain1(_aToB()), entry1, _depositExec(walletA, triple1, CAP));
    }

    function test_Fork_RevertWhen_DelegateCastsBeforeTheWindow() public {
        vm.warp(start + DELAY - 1);
        Delegation[] memory chain = _chain1(_aToB());
        bytes memory exec = _depositExec(walletA, triple1, VOTE);
        vm.expectRevert(
            abi.encodeWithSelector(
                QuestScope.OutsideDelegationWindow.selector, quest, start + DELAY, end, start + DELAY - 1
            )
        );
        _redeem(walletB, chain, entry1, exec);
    }

    function test_Fork_RevertWhen_DelegateCastsAfterTheEnd() public {
        vm.warp(end + 1);
        Delegation[] memory chain = _chain1(_aToB());
        bytes memory exec = _depositExec(walletA, triple1, VOTE);
        vm.expectRevert(
            abi.encodeWithSelector(QuestScope.OutsideDelegationWindow.selector, quest, start + DELAY, end, end + 1)
        );
        _redeem(walletB, chain, entry1, exec);
    }

    function test_Fork_RevertWhen_DelegateCastsTwice() public {
        _toWindow();
        _redeem(walletB, _chain1(_aToB()), entry1, _depositExec(walletA, triple1, VOTE));
        Delegation[] memory chain = _chain1(_aToB());
        bytes memory exec = _depositExec(walletA, triple2, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.VoiceAlreadyCast.selector, quest, walletA));
        _redeem(walletB, chain, entry2, exec);
    }

    function test_Fork_RevertWhen_DelegateCastsAfterTheOwnerVoted() public {
        _redeem(walletA, _chain1(_selfA()), entry1, _depositExec(walletA, triple1, VOTE));
        _toWindow();
        Delegation[] memory chain = _chain1(_aToB());
        bytes memory exec = _depositExec(walletA, triple2, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.VoiceAlreadyCast.selector, quest, walletA));
        _redeem(walletB, chain, entry2, exec);
    }

    function test_Fork_RevertWhen_DelegateCastsAboveTheCap() public {
        _toWindow();
        Delegation[] memory chain = _chain1(_aToB());
        bytes memory exec = _depositExec(walletA, triple1, CAP + 1);
        vm.expectRevert(bytes("ValueLteEnforcer:value-too-high"));
        _redeem(walletB, chain, entry1, exec);
    }

    /// The voice delegation's AllowedMethods refuses a redemption before QuestScope runs.
    function test_Fork_RevertWhen_DelegateRedeemsThroughVoiceDelegation() public {
        _toWindow();
        _redeem(walletB, _chain1(_aToB()), entry1, _depositExec(walletA, triple1, VOTE));
        uint256 shares = VAULT.getShares(walletA, triple1, curveId);
        Delegation[] memory chain = _chain1(_aToB());
        bytes memory exec = _redeemExec(walletA, triple1, shares);
        vm.expectRevert(bytes("AllowedMethodsEnforcer:method-not-allowed"));
        _redeem(walletB, chain, entry1, exec);
    }

    /// ADR 0048: a sub-delegation of the self-delegation signed outside the app, with no method
    /// restriction, still cannot redeem: QuestScope on the root refuses any delegated redemption.
    function test_Fork_RevertWhen_DelegateRedeemsThroughASubDelegatedSelfDelegation() public {
        _redeem(walletA, _chain1(_selfA()), entry1, _depositExec(walletA, triple1, VOTE));
        uint256 shares = VAULT.getShares(walletA, triple1, curveId);
        Caveat[] memory none = new Caveat[](0);
        Delegation memory sub = _sign(pkA, _delegation(walletA, walletB, MANAGER.getDelegationHash(_selfA()), none, 9));
        Delegation[] memory chain = _chain2(sub, _selfA());
        bytes memory exec = _redeemExec(walletA, triple1, shares);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.DelegateCannotRedeem.selector, walletB, walletA));
        _redeem(walletB, chain, entry1, exec);
    }

    /// A stranger's voting account signs QuestScope terms naming A's wallet: the vault refuses the
    /// deposit (A approved only its own voting account), so A's flag stays unset. QuestScope does
    /// not bind `terms.wallet` to the delegator; the vault's receiver approval does (review M-1).
    function test_Fork_RevertWhen_StrangerVotingAccountNamesAnotherWallet() public {
        _toWindow();
        Delegation memory forged = _sign(pkC, _delegation(vaC, walletC, ROOT_AUTHORITY, _voiceCaveats(walletA), 7));
        Delegation[] memory chain = _chain1(forged);
        bytes memory exec = _depositExec(walletA, triple1, VOTE);
        // MultiVault_SenderNotApproved(): selector from `cast sig`, revert seen with `eth_call` on
        // 0x2Ece at block 9,537,405.
        vm.expectRevert(bytes4(keccak256("MultiVault_SenderNotApproved()")));
        _redeem(walletC, chain, entry1, exec);
        assertFalse(_flag(walletA));
    }

    /// ADR 0061 (Q4): a delegate deposits on the vault's default curve only. Curve 2 exists on
    /// 13579 (registry 0x2AFC…92A1 `count() == 2`, cast at block 9,537,405).
    function test_Fork_RevertWhen_DelegateDepositsOnAnotherCurve() public {
        _toWindow();
        Delegation[] memory chain = _chain1(_aToB());
        bytes memory exec = abi.encodePacked(
            address(VAULT), VOTE, abi.encodeCall(IMultiVault.deposit, (walletA, triple1, OTHER_CURVE, 0))
        );
        vm.expectRevert(abi.encodeWithSelector(QuestScope.CurveNotDefault.selector, OTHER_CURVE, curveId));
        _redeem(walletB, chain, entry1, exec);
    }

    /// The owner is not pinned to a curve: a deposit on curve 2 passes through the self-delegation.
    function test_Fork_Owner_DepositsOnAnotherCurve() public {
        bytes memory exec = abi.encodePacked(
            address(VAULT), VOTE, abi.encodeCall(IMultiVault.deposit, (walletA, triple1, OTHER_CURVE, 0))
        );
        _redeem(walletA, _chain1(_selfA()), entry1, exec);
        assertGt(VAULT.getShares(walletA, triple1, OTHER_CURVE), 0);
    }

    ////////////////////////////// Relay A → B → C (G2, ADR 0046) //////////////////////////////

    function test_Fork_Relay_CarrierCastsInTheWindow() public {
        _toWindow();
        vm.expectEmit(true, true, true, true, address(scope));
        emit QuestScope.VoiceCast(address(MANAGER), quest, walletA, walletC);
        _redeem(walletC, _chain2(_relayBToCForA(), _aToB()), entry1, _depositExec(walletA, triple1, VOTE));
        assertGt(VAULT.getShares(walletA, triple1, curveId), 0, "shares not on the owner's wallet");
        assertTrue(_flag(walletA));
    }

    function test_Fork_RevertWhen_RelayCastsBeforeTheWindow() public {
        Delegation[] memory chain = _chain2(_relayBToCForA(), _aToB());
        bytes memory exec = _depositExec(walletA, triple1, VOTE);
        vm.expectRevert(
            abi.encodeWithSelector(
                QuestScope.OutsideDelegationWindow.selector, quest, start + DELAY, end, block.timestamp
            )
        );
        _redeem(walletC, chain, entry1, exec);
    }

    function test_Fork_RevertWhen_RelayCastsAboveTheCap() public {
        _toWindow();
        Delegation[] memory chain = _chain2(_relayBToCForA(), _aToB());
        bytes memory exec = _depositExec(walletA, triple1, CAP + 1);
        vm.expectRevert(bytes("ValueLteEnforcer:value-too-high"));
        _redeem(walletC, chain, entry1, exec);
    }

    function test_Fork_RevertWhen_RelayRedeems() public {
        _redeem(walletA, _chain1(_selfA()), entry1, _depositExec(walletA, triple1, VOTE));
        _toWindow();
        uint256 shares = VAULT.getShares(walletA, triple1, curveId);
        Delegation[] memory chain = _chain2(_relayBToCForA(), _aToB());
        bytes memory exec = _redeemExec(walletA, triple1, shares);
        vm.expectRevert(bytes("AllowedMethodsEnforcer:method-not-allowed"));
        _redeem(walletC, chain, entry1, exec);
    }

    /// The root link's QuestScope sees every cast of the voice, whichever relay carries it.
    function test_Fork_RevertWhen_RelayCastsAVoiceTheFirstCarrierCast() public {
        _toWindow();
        _redeem(walletB, _chain1(_aToB()), entry1, _depositExec(walletA, triple1, VOTE));
        Delegation[] memory chain = _chain2(_relayBToCForA(), _aToB());
        bytes memory exec = _depositExec(walletA, triple2, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.VoiceAlreadyCast.selector, quest, walletA));
        _redeem(walletC, chain, entry2, exec);
    }

    /// G2: C votes with its own voice, B's and A's in one transaction; each lands on its owner.
    function test_Fork_G2_ThreeVoicesInOneTransaction() public {
        _toWindow();
        bytes[] memory contexts = new bytes[](3);
        bytes[] memory execs = new bytes[](3);
        contexts[0] = _context(_chain1(_selfC()), _one(entry1));
        execs[0] = _depositExec(walletC, triple1, VOTE);
        contexts[1] = _context(_chain1(_bToC()), _one(entry1));
        execs[1] = _depositExec(walletB, triple1, VOTE);
        contexts[2] = _context(_chain2(_relayBToCForA(), _aToB()), _one(entry1));
        execs[2] = _depositExec(walletA, triple1, VOTE);
        _redeemMany(walletC, contexts, execs);
        assertGt(VAULT.getShares(walletC, triple1, curveId), 0, "C's voice");
        assertGt(VAULT.getShares(walletB, triple1, curveId), 0, "B's voice");
        assertGt(VAULT.getShares(walletA, triple1, curveId), 0, "A's voice");
        assertTrue(_flag(walletA) && _flag(walletB) && _flag(walletC));
    }

    ////////////////////////////// G4: the owner stays master //////////////////////////////

    /// The owner withdraws what a delegate cast; the TRUST returns to the owner's wallet.
    function test_Fork_G4_OwnerWithdrawsWhatADelegateCast() public {
        _toWindow();
        _redeem(walletB, _chain1(_aToB()), entry1, _depositExec(walletA, triple1, VOTE));
        uint256 shares = VAULT.getShares(walletA, triple1, curveId);
        uint256 walletBefore = walletA.balance;
        _redeem(walletA, _chain1(_selfA()), entry1, _redeemExec(walletA, triple1, shares));
        assertEq(VAULT.getShares(walletA, triple1, curveId), 0);
        assertGt(walletA.balance, walletBefore);
    }

    /// Revoking an unused delegation frees the voice: the revoked delegate is refused, a new
    /// delegate casts it.
    function test_Fork_G4_RevokingAnUnusedDelegationFreesTheVoice() public {
        _revoke(vaA, pkA, walletA, _aToB());
        _toWindow();
        Delegation[] memory chain = _chain1(_aToB());
        bytes memory exec = _depositExec(walletA, triple1, VOTE);
        vm.expectRevert(IDelegationManager.CannotUseADisabledDelegation.selector);
        _redeem(walletB, chain, entry1, exec);
        assertFalse(_flag(walletA));

        _redeem(walletC, _chain1(_aToC()), entry1, _depositExec(walletA, triple1, VOTE));
        assertTrue(_flag(walletA));
    }

    /// Revoking the first link drops A's voice from C's relay chain (spec ch. 5.3).
    function test_Fork_RevertWhen_RelayRootIsRevoked() public {
        _revoke(vaA, pkA, walletA, _aToB());
        _toWindow();
        Delegation[] memory chain = _chain2(_relayBToCForA(), _aToB());
        bytes memory exec = _depositExec(walletA, triple1, VOTE);
        vm.expectRevert(IDelegationManager.CannotUseADisabledDelegation.selector);
        _redeem(walletC, chain, entry1, exec);
    }
}
