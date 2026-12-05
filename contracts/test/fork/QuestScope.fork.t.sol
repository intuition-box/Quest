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
import {Reenterer} from "./Reenterer.sol";

/// @notice Fork suite on Intuition testnet 13579: the real MultiVault v1.1.0, the real
///         DelegationManager v1.3.0, the real standard enforcers and HybridDeleGator voting
///         accounts, with the full caveat set of spec ch. 5.3. Covers G3, G4, G5 and G6 end to
///         end, and pins ADR 0020 (redeemed TRUST goes to the wallet), ADR 0021 (the
///         self-delegation carries no cap), ADR 0025 and 0027 (a delegate redeems only what
///         delegated deposits added) and ADR 0026 (the net budget per quest, kept by QuestScope).
///         Nothing is broadcast: all state lives in the fork.
contract QuestScopeForkTest is Test {
    string internal constant DEFAULT_RPC = "https://testnet.rpc.intuition.systems/http";
    // Pinned so Foundry caches the fork state (the public RPC rate-limits): `cast block-number`
    // on 13579, 2026-12-05. Override with INTUITION_FORK_BLOCK.
    uint256 internal constant DEFAULT_FORK_BLOCK = 9_537_405;

    // The indexed testnet MultiVault (ADR 0028), implementation 0x7b32…2f94 (EIP-1967 slot read
    // with `cast storage`, 2026-12-05); default curve 1, atom cost 1e15 + 1e6 (cast, block
    // 9,537,405). Costs are read on chain in the fixtures, never hardcoded.
    IMultiVault internal constant VAULT = IMultiVault(0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91);
    // Delegation Framework v1.3.0 canonical addresses: CLAUDE.md and the framework's
    // documents/Deployments.md (v1.3.0); code presence checked in setUp.
    IDelegationManager internal constant MANAGER = IDelegationManager(0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3);
    address internal constant HYBRID_IMPL = 0x48dBe696A4D990079e039489bA2053B36E8FFEC4;
    IEntryPoint internal constant ENTRY_POINT = IEntryPoint(0x0000000071727De22E5E9d8BAf0edAc6f37da032);
    address internal constant ALLOWED_TARGETS = 0x7F20f61b1f09b08D970938F6fa563634d65c4EeB;
    address internal constant ALLOWED_METHODS = 0x2c21fD0Cb9DC8445CB3fb0DC5E7Bb0Aca01842B5;

    bytes32 internal constant ROOT_AUTHORITY = bytes32(type(uint256).max);

    // The app's canonical atoms (testnet GraphQL https://testnet.intuition.sh/v1/graphql, query by
    // label 2026-12-05); both exist on 0x2Ece (`isTermCreated`, cast, block 9,537,405). setUp
    // checks each id against `calculateAtomId(data)` and creates it only if missing.
    bytes32 internal constant BEST_OF = 0xda00c8b305eda3350956f78c2d14b6cd7d794cadac6d2bb23d4d425abf002313;
    string internal constant BEST_OF_DATA = "ipfs://bafkreifwfwm2kt5x7ov5w7udfld2g43abxthpypjfwzhwweiuhnve6eqkm";
    bytes32 internal constant COLLECTION = 0xae2a10b4b578a90f843ca9b13ec2d6ee5471e0d67d9290852717e60ecab68659;
    string internal constant COLLECTION_DATA = "ipfs://bafkreiatla64qyodt7o2ytaq6zmzq63nt7hs4kd5cenqsjzxdhvxqtzgqy";

    /// The net budget per quest on voice delegations and relays (ADR 0026).
    uint256 internal constant BUDGET = 1 ether;
    uint256 internal constant VOTE = 0.1 ether;

    QuestScope internal scope;
    uint256 internal curveId;

    // Test-only fixture atoms (plain strings, fork state only). The real phase vocabulary is
    // pending (spec Q4); these ids are never deployment values.
    bytes32 internal phasePredicate;
    bytes32[3] internal phaseAtoms;
    bytes32 internal quest;
    bytes32 internal entry1;
    bytes32 internal entry2;
    bytes32 internal unvalidatedEntry;
    bytes32 internal triple1;
    bytes32 internal triple2;
    bytes32 internal tripleUnvalidated;

    address internal verifier;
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
        (, curveId) = VAULT.getBondingCurveConfig();

        address admin = makeAddr("fixtureAdmin");
        verifier = makeAddr("verifier");
        vm.deal(admin, 100 ether);
        vm.deal(verifier, 10 ether);

        // Atoms.
        assertEq(_atom(admin, BEST_OF_DATA), BEST_OF, "best of id drift");
        assertEq(_atom(admin, COLLECTION_DATA), COLLECTION, "collection id drift");
        phasePredicate = _atom(admin, "quest-scope-fork-fixture: phase predicate");
        phaseAtoms[0] = _atom(admin, "quest-scope-fork-fixture: phase 1 direct votes");
        phaseAtoms[1] = _atom(admin, "quest-scope-fork-fixture: phase 2 delegates");
        phaseAtoms[2] = _atom(admin, "quest-scope-fork-fixture: phase 3 deliberation");
        quest = _atom(admin, "quest-scope-fork-fixture: quest");
        entry1 = _atom(admin, "quest-scope-fork-fixture: entry 1");
        entry2 = _atom(admin, "quest-scope-fork-fixture: entry 2");
        unvalidatedEntry = _atom(admin, "quest-scope-fork-fixture: entry unvalidated");

        // Triples.
        bytes32 questTriple = _triple(admin, quest, BEST_OF, COLLECTION);
        triple1 = _triple(admin, entry1, BEST_OF, quest);
        triple2 = _triple(admin, entry2, BEST_OF, quest);
        tripleUnvalidated = _triple(admin, unvalidatedEntry, BEST_OF, quest);
        for (uint256 i; i < 3; ++i) {
            _triple(admin, quest, phasePredicate, phaseAtoms[i]);
        }

        // The verifier activates the quest, validates entries 1 and 2, opens phase 1 (spec ch. 5.6).
        _verifierDeposit(questTriple);
        _verifierDeposit(triple1);
        _verifierDeposit(triple2);
        _verifierDeposit(VAULT.calculateTripleId(quest, phasePredicate, phaseAtoms[0]));

        scope = new QuestScope(VAULT, BEST_OF, phasePredicate, phaseAtoms[0], phaseAtoms[1], phaseAtoms[2]);

        // Voting accounts (spec ch. 5.1): funded, approved on the vault with BOTH.
        (walletA, pkA) = makeAddrAndKey("walletA");
        (walletB, pkB) = makeAddrAndKey("walletB");
        (walletC, pkC) = makeAddrAndKey("walletC");
        vaA = _votingAccount(walletA);
        vaB = _votingAccount(walletB);
        vaC = _votingAccount(walletC);
    }

    ////////////////////////////// Fixture helpers //////////////////////////////

    function _atom(address admin, string memory data) internal returns (bytes32 id) {
        id = VAULT.calculateAtomId(bytes(data));
        if (VAULT.isTermCreated(id)) return id;
        uint256 cost = VAULT.getAtomCost();
        bytes[] memory datas = new bytes[](1);
        datas[0] = bytes(data);
        uint256[] memory assets = new uint256[](1);
        assets[0] = cost;
        vm.prank(admin);
        VAULT.createAtoms{value: cost}(datas, assets);
    }

    function _triple(address admin, bytes32 s, bytes32 p, bytes32 o) internal returns (bytes32 id) {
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
        vm.prank(admin);
        VAULT.createTriples{value: cost}(ss, ps, os, assets);
    }

    function _verifierDeposit(bytes32 termId) internal {
        vm.prank(verifier);
        VAULT.deposit{value: 0.05 ether}(verifier, termId, curveId, 0);
    }

    /// The verifier moves its phase position: redeems the old phase triple, deposits on the new.
    function _movePhase(uint8 fromIndex, uint8 toIndex) internal {
        bytes32 fromTriple = VAULT.calculateTripleId(quest, phasePredicate, phaseAtoms[fromIndex]);
        uint256 shares = VAULT.getShares(verifier, fromTriple, curveId);
        vm.prank(verifier);
        VAULT.redeem(verifier, fromTriple, curveId, shares, 0);
        _verifierDeposit(VAULT.calculateTripleId(quest, phasePredicate, phaseAtoms[toIndex]));
        assertEq(uint8(scope.currentPhase(quest, verifier)), toIndex + 1, "phase not moved");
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

    ////////////////////////////// Delegation helpers //////////////////////////////

    /// The caveat set of spec ch. 5.3; `owner` is the voice owner's wallet. Every link allows the
    /// four vote methods on the vault (ADR 0025); no link carries NativeTokenTransferAmountEnforcer
    /// (ADR 0026). QuestScope, always the last caveat, carries the 1 TRUST net budget on voice
    /// delegations and relays, none on self-delegations and leaves.
    function _caveats(address owner, bool selfDelegation) internal view returns (Caveat[] memory caveats) {
        caveats = new Caveat[](3);
        caveats[0] = Caveat({enforcer: ALLOWED_TARGETS, terms: abi.encodePacked(address(VAULT)), args: ""});
        bytes memory methods = abi.encodePacked(
            IMultiVault.deposit.selector,
            IMultiVault.depositBatch.selector,
            IMultiVault.redeem.selector,
            IMultiVault.redeemBatch.selector
        );
        caveats[1] = Caveat({enforcer: ALLOWED_METHODS, terms: methods, args: ""});
        uint256 budget = selfDelegation ? 0 : BUDGET;
        caveats[2] =
            Caveat({enforcer: address(scope), terms: abi.encode(owner, COLLECTION, verifier, budget), args: ""});
    }

    function _sign(uint256 pk, address delegator, address delegate, bytes32 authority, address owner, uint256 salt)
        internal
        view
        returns (Delegation memory d)
    {
        // A delegation to the delegator's own wallet is a self-delegation (ADR 0021, 0022).
        bool selfDelegation = delegate == HybridDeleGator(payable(delegator)).owner();
        d = Delegation({
            delegate: delegate,
            delegator: delegator,
            authority: authority,
            caveats: _caveats(owner, selfDelegation),
            salt: salt,
            signature: ""
        });
        bytes32 digest = MessageHashUtils.toTypedDataHash(MANAGER.getDomainHash(), MANAGER.getDelegationHash(d));
        (uint8 v, bytes32 r, bytes32 s_) = vm.sign(pk, digest);
        d.signature = abi.encodePacked(r, s_, v);
    }

    // A's self-delegation: A's voting account to A's wallet (spec ch. 5.2).
    function _selfA() internal view returns (Delegation memory) {
        return _sign(pkA, vaA, walletA, ROOT_AUTHORITY, walletA, 1);
    }

    function _selfB() internal view returns (Delegation memory) {
        return _sign(pkB, vaB, walletB, ROOT_AUTHORITY, walletB, 1);
    }

    // A's voice delegated to B: voting account to voting account (spec ch. 5.3).
    function _aToB() internal view returns (Delegation memory) {
        return _sign(pkA, vaA, vaB, ROOT_AUTHORITY, walletA, 2);
    }

    // B's leaf for A's voice: B's voting account to B's wallet, authority = A → B.
    function _leafBForA() internal view returns (Delegation memory) {
        return _sign(pkB, vaB, walletB, MANAGER.getDelegationHash(_aToB()), walletA, 3);
    }

    // B relays A's voice to C.
    function _bToCForA() internal view returns (Delegation memory) {
        return _sign(pkB, vaB, vaC, MANAGER.getDelegationHash(_aToB()), walletA, 4);
    }

    function _leafCForA() internal view returns (Delegation memory) {
        return _sign(pkC, vaC, walletC, MANAGER.getDelegationHash(_bToCForA()), walletA, 5);
    }

    function _chain1(Delegation memory a) internal pure returns (Delegation[] memory c) {
        c = new Delegation[](1);
        c[0] = a;
    }

    function _chain2(Delegation memory a, Delegation memory b) internal pure returns (Delegation[] memory c) {
        c = new Delegation[](2);
        c[0] = a;
        c[1] = b;
    }

    function _chain3(Delegation memory a, Delegation memory b, Delegation memory d)
        internal
        pure
        returns (Delegation[] memory c)
    {
        c = new Delegation[](3);
        c[0] = a;
        c[1] = b;
        c[2] = d;
    }

    /// Attaches the QuestScope args to every link (args are outside the signed hash).
    function _withArgs(Delegation[] memory chain, bytes32 entry) internal view returns (bytes memory) {
        bytes32[] memory entries = new bytes32[](1);
        entries[0] = entry;
        for (uint256 i; i < chain.length; ++i) {
            chain[i].caveats[chain[i].caveats.length - 1].args = abi.encode(quest, entries);
        }
        return abi.encode(chain);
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

    function _count(bytes32 termId) internal view returns (uint256) {
        return scope.delegatedShares(address(MANAGER), quest, walletA, termId, curveId);
    }

    function _net() internal view returns (uint256) {
        return scope.delegatedNet(address(MANAGER), quest, walletA);
    }

    /// One `redeemDelegations` with one chain, sent by `redeemer`.
    function _redeem(address redeemer, Delegation[] memory chain, bytes32 entry, bytes memory execution) internal {
        bytes[] memory contexts = new bytes[](1);
        contexts[0] = _withArgs(chain, entry);
        ModeCode[] memory modes = new ModeCode[](1);
        modes[0] = ModeLib.encodeSimpleSingle();
        bytes[] memory execs = new bytes[](1);
        execs[0] = execution;
        vm.prank(redeemer);
        MANAGER.redeemDelegations(contexts, modes, execs);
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

    ////////////////////////////// Sanity //////////////////////////////

    function test_Fork_Setup() public view {
        assertEq(address(scope.MULTI_VAULT()), address(VAULT));
        assertEq(uint8(scope.currentPhase(quest, verifier)), uint8(QuestScope.Phase.DirectVotes));
        assertEq(HybridDeleGator(payable(vaA)).owner(), walletA);
    }

    ////////////////////////////// Phase 1 //////////////////////////////

    /// The owner votes through its self-delegation; the shares land on the wallet (G1 shape).
    function test_Fork_Phase1_OwnerVotesThroughSelfDelegation() public {
        uint256 accountBefore = vaA.balance;
        _redeem(walletA, _chain1(_selfA()), entry1, _depositExec(walletA, triple1, VOTE));
        assertGt(VAULT.getShares(walletA, triple1, curveId), 0, "shares not on the wallet");
        assertEq(VAULT.getShares(vaA, triple1, curveId), 0, "shares on the voting account");
        assertEq(accountBefore - vaA.balance, VOTE, "TRUST not paid by the voting account");
        assertEq(scope.lockHolder(address(MANAGER), quest, walletA, QuestScope.Stage.Voting), walletA);
    }

    function test_Fork_Phase1_AgainstVoteOnCounterTriple() public {
        bytes32 counter1 = VAULT.getCounterIdFromTripleId(triple1);
        _redeem(walletA, _chain1(_selfA()), entry1, _depositExec(walletA, counter1, VOTE));
        assertGt(VAULT.getShares(walletA, counter1, curveId), 0);
    }

    function test_Fork_RevertWhen_Phase1DelegateVotes() public {
        Delegation[] memory chain = _chain2(_leafBForA(), _aToB());
        bytes memory exec = _depositExec(walletA, triple1, VOTE);
        vm.expectRevert(
            abi.encodeWithSelector(QuestScope.RedeemerNotOwner.selector, walletB, walletA, QuestScope.Phase.DirectVotes)
        );
        _redeem(walletB, chain, entry1, exec);
    }

    ////////////////////////////// G6: one test per bound //////////////////////////////

    function test_Fork_G6_RevertWhen_EntryNotValidated() public {
        bytes memory exec = _depositExec(walletA, tripleUnvalidated, VOTE);
        Delegation[] memory chain = _chain1(_selfA());
        vm.expectRevert(abi.encodeWithSelector(QuestScope.EntryNotValidated.selector, unvalidatedEntry, quest));
        _redeem(walletA, chain, unvalidatedEntry, exec);
    }

    function test_Fork_G6_RevertWhen_QuestNotActive() public {
        bytes32 questTriple = VAULT.calculateTripleId(quest, BEST_OF, COLLECTION);
        uint256 shares = VAULT.getShares(verifier, questTriple, curveId);
        vm.prank(verifier);
        VAULT.redeem(verifier, questTriple, curveId, shares, 0);

        bytes memory exec = _depositExec(walletA, triple1, VOTE);
        Delegation[] memory chain = _chain1(_selfA());
        vm.expectRevert(abi.encodeWithSelector(QuestScope.QuestNotActive.selector, quest));
        _redeem(walletA, chain, entry1, exec);
    }

    function test_Fork_G6_RevertWhen_ReceiverIsNotTheOwner() public {
        _movePhase(0, 1);
        bytes memory exec = _depositExec(walletB, triple1, VOTE);
        Delegation[] memory chain = _chain2(_leafBForA(), _aToB());
        vm.expectRevert(abi.encodeWithSelector(QuestScope.InvalidReceiver.selector, walletB, walletA));
        _redeem(walletB, chain, entry1, exec);
    }

    /// G6, at most 1 TRUST net per quest: the budget sits in QuestScope's terms on the voice
    /// delegation A -> B; B's leaf carries none (ADR 0026), so A -> B's budget is what stops it.
    function test_Fork_G6_RevertWhen_MoreThanOneTrust() public {
        _movePhase(0, 1);
        bytes memory exec = _depositExec(walletA, triple1, BUDGET + 1);
        Delegation[] memory chain = _chain2(_leafBForA(), _aToB());
        vm.expectRevert(abi.encodeWithSelector(QuestScope.BudgetExceeded.selector, quest, walletA, BUDGET + 1, BUDGET));
        _redeem(walletB, chain, entry1, exec);
    }

    ////////////////////////////// G3, G4: phase 2 and the lock //////////////////////////////

    /// G3: B, then A, then C try A's voice; only B (first) succeeds; A's positions hold B's vote only.
    function test_Fork_G3_FirstVoterHoldsTheVoice() public {
        _movePhase(0, 1);
        _redeem(walletB, _chain2(_leafBForA(), _aToB()), entry1, _depositExec(walletA, triple1, VOTE));
        uint256 sharesAfterB = VAULT.getShares(walletA, triple1, curveId);
        assertGt(sharesAfterB, 0);

        Delegation[] memory ownChain = _chain1(_selfA());
        bytes memory exec = _depositExec(walletA, triple2, VOTE);
        vm.expectRevert(
            abi.encodeWithSelector(
                QuestScope.VoiceHeldByAnother.selector, quest, walletA, QuestScope.Stage.Voting, walletB
            )
        );
        _redeem(walletA, ownChain, entry2, exec);

        Delegation[] memory cChain = _chain3(_leafCForA(), _bToCForA(), _aToB());
        vm.expectRevert(
            abi.encodeWithSelector(
                QuestScope.VoiceHeldByAnother.selector, quest, walletA, QuestScope.Stage.Voting, walletB
            )
        );
        _redeem(walletC, cChain, entry2, exec);

        assertEq(scope.lockHolder(address(MANAGER), quest, walletA, QuestScope.Stage.Voting), walletB);
        assertEq(VAULT.getShares(walletA, triple1, curveId), sharesAfterB);
        assertEq(VAULT.getShares(walletA, triple2, curveId), 0);
    }

    /// G2 shape under the lock: C carries A's voice through B; it lands on A's wallet, C holds it.
    function test_Fork_ChainOfTwoHopsVotesForTheRoot() public {
        _movePhase(0, 1);
        _redeem(walletC, _chain3(_leafCForA(), _bToCForA(), _aToB()), entry1, _depositExec(walletA, triple1, VOTE));
        assertGt(VAULT.getShares(walletA, triple1, curveId), 0);
        assertEq(VAULT.getShares(walletC, triple1, curveId), 0);
        assertEq(scope.lockHolder(address(MANAGER), quest, walletA, QuestScope.Stage.Voting), walletC);
    }

    /// G4 (ADR 0025): a delegate holder edits the split both ways during phase 2 (more FOR,
    /// AGAINST, a redemption within what its deposits added), and not at all in phase 3.
    function test_Fork_G4_DelegateHolderEditsBothWaysUntilPhase2Ends() public {
        _movePhase(0, 1);
        _redeem(walletB, _chain2(_leafBForA(), _aToB()), entry1, _depositExec(walletA, triple1, VOTE));
        uint256 forShares = VAULT.getShares(walletA, triple1, curveId);
        assertEq(_count(triple1), forShares, "the count is what the deposit minted");

        bytes32 counter2 = VAULT.getCounterIdFromTripleId(triple2);
        _redeem(walletB, _chain2(_leafBForA(), _aToB()), entry2, _depositExec(walletA, counter2, VOTE));
        assertGt(VAULT.getShares(walletA, counter2, curveId), 0, "AGAINST");

        uint256 walletBefore = walletA.balance;
        _redeem(walletB, _chain2(_leafBForA(), _aToB()), entry1, _redeemExec(walletA, triple1, forShares / 2));
        assertEq(VAULT.getShares(walletA, triple1, curveId), forShares - forShares / 2, "less FOR");
        assertEq(_count(triple1), forShares - forShares / 2);
        assertGt(walletA.balance, walletBefore, "ADR 0020: the redemption pays A's wallet");
        assertEq(VAULT.getShares(walletB, triple1, curveId), 0, "nothing reaches the delegate");

        _movePhase(1, 2);
        Delegation[] memory chain = _chain2(_leafBForA(), _aToB());
        bytes memory exec = _depositExec(walletA, triple1, VOTE);
        vm.expectRevert(
            abi.encodeWithSelector(
                QuestScope.RedeemerNotOwner.selector, walletB, walletA, QuestScope.Phase.Deliberation
            )
        );
        _redeem(walletB, chain, entry1, exec);
    }

    /// G4: the owner edits its split both ways through its self-delegation. The
    /// redemption pays the owner's wallet, not the voting account (ADR 0020).
    function test_Fork_G4_OwnerEditsBothWays() public {
        _redeem(walletA, _chain1(_selfA()), entry1, _depositExec(walletA, triple1, VOTE));
        uint256 shares = VAULT.getShares(walletA, triple1, curveId);
        uint256 walletBefore = walletA.balance;
        uint256 accountBefore = vaA.balance;
        _redeem(walletA, _chain1(_selfA()), entry1, _redeemExec(walletA, triple1, shares));
        assertEq(VAULT.getShares(walletA, triple1, curveId), 0);
        assertGt(walletA.balance, walletBefore, "ADR 0020: redeemed TRUST goes to the wallet");
        assertEq(vaA.balance, accountBefore, "ADR 0020: nothing returns to the voting account");
        _redeem(walletA, _chain1(_selfA()), entry2, _depositExec(walletA, triple2, VOTE));
        assertGt(VAULT.getShares(walletA, triple2, curveId), 0);
    }

    /// G6, never redeem more than delegations deposited on the voice (ADR 0025): A's own phase-1
    /// shares on the same term stay out of B's reach; B redeems exactly its own deposit's shares.
    function test_Fork_G6_RevertWhen_DelegateRedeemsBeyondTheCount() public {
        // A stakes on the vault directly (no lock taken), then B holds A's voice in phase 2.
        vm.prank(walletA);
        VAULT.deposit{value: VOTE}(walletA, triple1, curveId, 0);
        uint256 ownShares = VAULT.getShares(walletA, triple1, curveId);
        _movePhase(0, 1);
        _redeem(walletB, _chain2(_leafBForA(), _aToB()), entry1, _depositExec(walletA, triple1, VOTE));
        uint256 delegated = VAULT.getShares(walletA, triple1, curveId) - ownShares;
        assertEq(_count(triple1), delegated);

        Delegation[] memory chain = _chain2(_leafBForA(), _aToB());
        bytes memory exec = _redeemExec(walletA, triple1, delegated + 1);
        vm.expectRevert(
            abi.encodeWithSelector(
                QuestScope.RedemptionExceedsDelegatedShares.selector, triple1, curveId, delegated + 1, delegated
            )
        );
        _redeem(walletB, chain, entry1, exec);

        _redeem(walletB, _chain2(_leafBForA(), _aToB()), entry1, _redeemExec(walletA, triple1, delegated));
        assertEq(VAULT.getShares(walletA, triple1, curveId), ownShares, "A's own shares untouched");
        assertEq(_count(triple1), 0);
    }

    ////////////////////////////// Finding 22: nested identical executions //////////////////////////////

    function _signed(uint256 pk, Delegation memory d) internal view returns (Delegation memory) {
        bytes32 digest = MessageHashUtils.toTypedDataHash(MANAGER.getDomainHash(), MANAGER.getDelegationHash(d));
        (uint8 v, bytes32 r, bytes32 s_) = vm.sign(pk, digest);
        d.signature = abi.encodePacked(r, s_, v);
        return d;
    }

    function _scopeCaveat(uint256 budget) internal view returns (Caveat memory) {
        bytes32[] memory entries = new bytes32[](1);
        entries[0] = entry1;
        return Caveat({
            enforcer: address(scope),
            terms: abi.encode(walletA, COLLECTION, verifier, budget),
            args: abi.encode(quest, entries)
        });
    }

    /// The root A -> B with its QuestScope args.
    function _rootWithArgs() internal view returns (Delegation memory root) {
        root = _aToB();
        root.caveats[root.caveats.length - 1] = _scopeCaveat(BUDGET);
    }

    /// [B's leaf for A's voice to B's contract X: QuestScope(A, 0), X] + A -> B.
    function _contextBToX(address x) internal view returns (bytes memory) {
        Caveat[] memory c = new Caveat[](2);
        c[0] = _scopeCaveat(0);
        c[1] = Caveat({enforcer: x, terms: "", args: ""});
        Delegation[] memory chain = new Delegation[](2);
        chain[0] = _signed(
            pkB,
            Delegation({
                delegate: x,
                delegator: vaB,
                authority: MANAGER.getDelegationHash(_aToB()),
                caveats: c,
                salt: 99,
                signature: ""
            })
        );
        chain[1] = _rootWithArgs();
        return abi.encode(chain);
    }

    /// [C's leaf to X: QuestScope(A, 0)] + [B -> C relay: QuestScope(A, budget), X] + A -> B.
    function _contextRelayX(address x) internal view returns (bytes memory) {
        Caveat[] memory relayCaveats = new Caveat[](2);
        relayCaveats[0] = _scopeCaveat(BUDGET);
        relayCaveats[1] = Caveat({enforcer: x, terms: "", args: ""});
        Delegation memory relay = _signed(
            pkB,
            Delegation({
                delegate: vaC,
                delegator: vaB,
                authority: MANAGER.getDelegationHash(_aToB()),
                caveats: relayCaveats,
                salt: 98,
                signature: ""
            })
        );
        Caveat[] memory leafCaveats = new Caveat[](1);
        leafCaveats[0] = _scopeCaveat(0);
        Delegation[] memory chain = new Delegation[](3);
        chain[0] = _signed(
            pkC,
            Delegation({
                delegate: x,
                delegator: vaC,
                authority: MANAGER.getDelegationHash(relay),
                caveats: leafCaveats,
                salt: 97,
                signature: ""
            })
        );
        chain[1] = relay;
        chain[2] = _rootWithArgs();
        return abi.encode(chain);
    }

    /// Finding 22, deposit: X re-enters from its leaf's caveat with the identical execution; the
    /// nested runs settle before A -> B's beforeHook, which refuses to join. Without re-entry the
    /// same redeemer passes, counted once.
    function test_Fork_RevertWhen_RedeemerReentersWithTheSameDeposit() public {
        _movePhase(0, 1);
        Reenterer x = new Reenterer(MANAGER);
        bytes memory context = _contextBToX(address(x));
        bytes memory exec = _depositExec(walletA, triple1, 0.9 ether);
        uint256 accountBefore = vaA.balance;
        vm.expectRevert(abi.encodeWithSelector(QuestScope.NestedExecution.selector, walletA));
        x.go(context, exec, 4);
        assertEq(vaA.balance, accountBefore, "nothing moved");

        x.go(context, exec, 0);
        assertEq(accountBefore - vaA.balance, 0.9 ether);
        assertEq(_net(), 0.9 ether);
    }

    /// Finding 22, redemption: the nested redemptions would burn the owner's own shares; refused.
    function test_Fork_RevertWhen_RedeemerReentersWithTheSameRedemption() public {
        vm.prank(walletA);
        VAULT.deposit{value: 0.5 ether}(walletA, triple1, curveId, 0);
        uint256 own = VAULT.getShares(walletA, triple1, curveId);
        _movePhase(0, 1);
        Reenterer x = new Reenterer(MANAGER);
        bytes memory context = _contextBToX(address(x));
        x.go(context, _depositExec(walletA, triple1, VOTE), 0);
        uint256 count = _count(triple1);

        bytes memory exec = _redeemExec(walletA, triple1, count);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.NestedExecution.selector, walletA));
        x.go(context, exec, 3);

        x.go(context, exec, 0);
        assertEq(VAULT.getShares(walletA, triple1, curveId), own, "the owner's own shares stay");
        assertEq(_count(triple1), 0);
    }

    /// Finding 22, from the relay of a 3-link chain: X sits on B's relay; the root still refuses.
    function test_Fork_RevertWhen_RelayEnforcerReenters() public {
        _movePhase(0, 1);
        Reenterer x = new Reenterer(MANAGER);
        bytes memory context = _contextRelayX(address(x));
        bytes memory exec = _depositExec(walletA, triple1, 0.9 ether);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.NestedExecution.selector, walletA));
        x.go(context, exec, 2);

        x.go(context, exec, 0);
        assertEq(_net(), 0.9 ether);
    }

    /// A redemption of zero shares passes the count (0 <= 0); the vault itself refuses it, so a
    /// delegate cannot take a free voice's lock without moving TRUST. The vault's error
    /// (selector 0x78dd5f88, `cast 4byte`) bubbles up through the DelegationManager.
    function test_Fork_RevertWhen_DelegateTakesAFreeVoiceWithAZeroRedemption() public {
        _movePhase(0, 1);
        Delegation[] memory chain = _chain2(_leafBForA(), _aToB());
        bytes memory exec = _redeemExec(walletA, triple1, 0);
        vm.expectRevert(bytes4(keccak256("MultiVault_DepositOrRedeemZeroShares()")));
        _redeem(walletB, chain, entry1, exec);
        assertEq(scope.lockHolder(address(MANAGER), quest, walletA, QuestScope.Stage.Voting), address(0));
    }

    /// ADR 0027: A redeems in phase 3 what B deposited, stakes again on the same term; back in
    /// phase 2 (a verifier mistake), B is refused on A's new shares.
    function test_Fork_RevertWhen_DelegateRedeemsSharesTheOwnerRestaked() public {
        _movePhase(0, 1);
        _redeem(walletB, _chain2(_leafBForA(), _aToB()), entry1, _depositExec(walletA, triple1, VOTE));
        uint256 delegated = _count(triple1);
        _movePhase(1, 2);
        _redeem(walletA, _chain1(_selfA()), entry1, _redeemExec(walletA, triple1, delegated));
        assertEq(_count(triple1), 0, "capped to the shares left");
        _redeem(walletA, _chain1(_selfA()), entry1, _depositExec(walletA, triple1, VOTE));
        _movePhase(2, 1);

        Delegation[] memory chain = _chain2(_leafBForA(), _aToB());
        bytes memory exec = _redeemExec(walletA, triple1, 1);
        vm.expectRevert(
            abi.encodeWithSelector(QuestScope.RedemptionExceedsDelegatedShares.selector, triple1, curveId, 1, 0)
        );
        _redeem(walletB, chain, entry1, exec);
    }

    /// ADR 0023: the owner deliberates in phase 3 on the voice B locked in phase 2, through its
    /// own self-delegation; the deliberation lock is the owner's and holds; B stays refused.
    function test_Fork_OwnerDeliberatesOnAVoiceADelegateLocked() public {
        _movePhase(0, 1);
        _redeem(walletB, _chain2(_leafBForA(), _aToB()), entry1, _depositExec(walletA, triple1, VOTE));
        _movePhase(1, 2);

        Delegation[] memory ownChain = _chain1(_selfA());
        bytes memory deposit2 = _depositExec(walletA, triple2, VOTE);
        vm.expectEmit(true, true, true, true, address(scope));
        emit QuestScope.VoiceLocked(address(MANAGER), quest, walletA, QuestScope.Stage.Deliberation, walletA);
        _redeem(walletA, ownChain, entry2, deposit2);
        uint256 shares = VAULT.getShares(walletA, triple1, curveId);
        _redeem(walletA, _chain1(_selfA()), entry1, _redeemExec(walletA, triple1, shares));
        assertEq(VAULT.getShares(walletA, triple1, curveId), 0, "the owner reshaped the split");
        assertGt(VAULT.getShares(walletA, triple2, curveId), 0);
        assertEq(scope.lockHolder(address(MANAGER), quest, walletA, QuestScope.Stage.Deliberation), walletA);
        assertEq(scope.lockHolder(address(MANAGER), quest, walletA, QuestScope.Stage.Voting), walletB);

        Delegation[] memory chain = _chain2(_leafBForA(), _aToB());
        bytes memory exec = _depositExec(walletA, triple1, VOTE);
        vm.expectRevert(
            abi.encodeWithSelector(
                QuestScope.RedeemerNotOwner.selector, walletB, walletA, QuestScope.Phase.Deliberation
            )
        );
        _redeem(walletB, chain, entry1, exec);
    }

    /// Several voices in one transaction: B votes its own voice and A's.
    function test_Fork_TwoVoicesInOneTransaction() public {
        _movePhase(0, 1);
        bytes[] memory contexts = new bytes[](2);
        contexts[0] = _withArgs(_chain1(_selfB()), entry1);
        contexts[1] = _withArgs(_chain2(_leafBForA(), _aToB()), entry1);
        ModeCode[] memory modes = new ModeCode[](2);
        modes[0] = ModeLib.encodeSimpleSingle();
        modes[1] = ModeLib.encodeSimpleSingle();
        bytes[] memory execs = new bytes[](2);
        execs[0] = _depositExec(walletB, triple1, VOTE);
        execs[1] = _depositExec(walletA, triple1, VOTE);
        vm.prank(walletB);
        MANAGER.redeemDelegations(contexts, modes, execs);
        assertGt(VAULT.getShares(walletA, triple1, curveId), 0);
        assertGt(VAULT.getShares(walletB, triple1, curveId), 0);
        assertEq(scope.lockHolder(address(MANAGER), quest, walletA, QuestScope.Stage.Voting), walletB);
        assertEq(scope.lockHolder(address(MANAGER), quest, walletB, QuestScope.Stage.Voting), walletB);
        assertEq(_net(), VOTE, "A's voice counted once");
        assertEq(scope.delegatedNet(address(MANAGER), quest, walletB), 0, "B's own voice never counts");
    }

    ////////////////////////////// G5: revocation //////////////////////////////

    /// G5: a voice nobody voted is freed by revoking A → B; the owner then votes it.
    function test_Fork_G5_UnvotedVoiceFreedByRevocation() public {
        _movePhase(0, 1);
        _revoke(vaA, pkA, walletA, _aToB());

        Delegation[] memory chain = _chain2(_leafBForA(), _aToB());
        bytes memory exec = _depositExec(walletA, triple1, VOTE);
        vm.expectRevert(IDelegationManager.CannotUseADisabledDelegation.selector);
        _redeem(walletB, chain, entry1, exec);
        assertEq(
            scope.lockHolder(address(MANAGER), quest, walletA, QuestScope.Stage.Voting), address(0), "voice still free"
        );

        _redeem(walletA, _chain1(_selfA()), entry1, exec);
        assertEq(scope.lockHolder(address(MANAGER), quest, walletA, QuestScope.Stage.Voting), walletA);
    }

    /// G5: a voted voice stays frozen until the end of phase 2: the holder's chain is dead and
    /// the lock refuses the owner.
    function test_Fork_G5_VotedVoiceFrozenAfterRevocation() public {
        _movePhase(0, 1);
        _redeem(walletB, _chain2(_leafBForA(), _aToB()), entry1, _depositExec(walletA, triple1, VOTE));
        _revoke(vaA, pkA, walletA, _aToB());

        Delegation[] memory chain = _chain2(_leafBForA(), _aToB());
        bytes memory exec = _depositExec(walletA, triple2, VOTE);
        vm.expectRevert(IDelegationManager.CannotUseADisabledDelegation.selector);
        _redeem(walletB, chain, entry2, exec);

        Delegation[] memory ownChain = _chain1(_selfA());
        vm.expectRevert(
            abi.encodeWithSelector(
                QuestScope.VoiceHeldByAnother.selector, quest, walletA, QuestScope.Stage.Voting, walletB
            )
        );
        _redeem(walletA, ownChain, entry2, exec);

        // Frozen until the end of phase 2; deliberation starts from a fresh lock (ADR 0023).
        _movePhase(1, 2);
        _redeem(walletA, ownChain, entry2, exec);
        assertEq(scope.lockHolder(address(MANAGER), quest, walletA, QuestScope.Stage.Deliberation), walletA);
    }

    ////////////////////////////// Open-question premises //////////////////////////////

    /// ADR 0021: the self-delegation has no spending cap; a wallet spends more than 1 TRUST in
    /// total on its own votes, in one move and across edits.
    function test_Fork_SelfDelegationSpendsMoreThanOneTrust() public {
        uint256 accountBefore = vaA.balance;
        _redeem(walletA, _chain1(_selfA()), entry1, _depositExec(walletA, triple1, 0.6 ether));
        uint256 shares = VAULT.getShares(walletA, triple1, curveId);
        _redeem(walletA, _chain1(_selfA()), entry1, _redeemExec(walletA, triple1, shares));
        _redeem(walletA, _chain1(_selfA()), entry1, _depositExec(walletA, triple1, BUDGET + 0.5 ether));
        assertEq(accountBefore - vaA.balance, 0.6 ether + BUDGET + 0.5 ether, "spent through the self-delegation");
        assertGt(VAULT.getShares(walletA, triple1, curveId), 0);
    }

    /// ADR 0026: B deposits 0.8, redeems about 0.5 back to A's wallet, deposits 0.6 again: the
    /// net (deposits in, minus what A's wallet received) stays under 1 TRUST and the moves pass;
    /// a deposit taking the net one wei above the budget reverts.
    function test_Fork_DelegateReadjustsWithinTheNetBudget() public {
        _movePhase(0, 1);
        _redeem(walletB, _chain2(_leafBForA(), _aToB()), entry1, _depositExec(walletA, triple1, 0.8 ether));
        assertEq(_net(), 0.8 ether);

        uint256 walletBefore = walletA.balance;
        uint256 shares = _count(triple1) * 5 / 8;
        _redeem(walletB, _chain2(_leafBForA(), _aToB()), entry1, _redeemExec(walletA, triple1, shares));
        uint256 paid = walletA.balance - walletBefore;
        assertEq(_net(), 0.8 ether - paid, "recredited by what A's wallet received");

        _redeem(walletB, _chain2(_leafBForA(), _aToB()), entry2, _depositExec(walletA, triple2, 0.6 ether));
        uint256 net = _net();
        assertEq(net, 1.4 ether - paid);
        assertApproxEqAbs(net, 0.9 ether, 0.05 ether, "about 0.9 after fees");

        uint256 over = BUDGET - net + 1;
        Delegation[] memory chain = _chain2(_leafBForA(), _aToB());
        bytes memory exec = _depositExec(walletA, triple1, over);
        vm.expectRevert(abi.encodeWithSelector(QuestScope.BudgetExceeded.selector, quest, walletA, BUDGET + 1, BUDGET));
        _redeem(walletB, chain, entry1, exec);
    }

    /// [C leaf for A, B -> C relay, A -> B]: QuestScope runs on all three links; the counters
    /// move once per execution, both ways.
    function test_Fork_ChainOfThreeLinksCountsOnce() public {
        _movePhase(0, 1);
        _redeem(walletC, _chain3(_leafCForA(), _bToCForA(), _aToB()), entry1, _depositExec(walletA, triple1, VOTE));
        uint256 minted = VAULT.getShares(walletA, triple1, curveId);
        assertEq(_net(), VOTE, "net counted once");
        assertEq(_count(triple1), minted, "shares counted once");

        uint256 walletBefore = walletA.balance;
        _redeem(walletC, _chain3(_leafCForA(), _bToCForA(), _aToB()), entry1, _redeemExec(walletA, triple1, minted));
        assertEq(_count(triple1), 0);
        assertEq(_net(), VOTE - (walletA.balance - walletBefore), "payout subtracted once");
    }

    /// Two executions on A's voice in one redeemDelegations: each counted once, snapshots apart.
    function test_Fork_TwoExecutionsOnOneVoiceInOneTransaction() public {
        _movePhase(0, 1);
        bytes[] memory contexts = new bytes[](2);
        contexts[0] = _withArgs(_chain2(_leafBForA(), _aToB()), entry1);
        contexts[1] = _withArgs(_chain2(_leafBForA(), _aToB()), entry2);
        ModeCode[] memory modes = new ModeCode[](2);
        modes[0] = ModeLib.encodeSimpleSingle();
        modes[1] = ModeLib.encodeSimpleSingle();
        bytes[] memory execs = new bytes[](2);
        execs[0] = _depositExec(walletA, triple1, VOTE);
        execs[1] = _depositExec(walletA, triple2, 2 * VOTE);
        vm.prank(walletB);
        MANAGER.redeemDelegations(contexts, modes, execs);
        assertEq(_net(), 3 * VOTE);
        assertEq(_count(triple1), VAULT.getShares(walletA, triple1, curveId));
        assertEq(_count(triple2), VAULT.getShares(walletA, triple2, curveId));
    }

    /// No phase position: the quest takes no vote.
    function test_Fork_RevertWhen_NoPhase() public {
        bytes32 p1 = VAULT.calculateTripleId(quest, phasePredicate, phaseAtoms[0]);
        uint256 shares = VAULT.getShares(verifier, p1, curveId);
        vm.prank(verifier);
        VAULT.redeem(verifier, p1, curveId, shares, 0);

        bytes memory exec = _depositExec(walletA, triple1, VOTE);
        Delegation[] memory chain = _chain1(_selfA());
        vm.expectRevert(abi.encodeWithSelector(QuestScope.NoActivePhase.selector, quest));
        _redeem(walletA, chain, entry1, exec);
    }
}
