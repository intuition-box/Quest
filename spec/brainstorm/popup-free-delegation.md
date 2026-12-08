# Delegating without popups: the options

Status: brainstorm, 2026-12-07. Follows ADRs 0027 (the Quest publisher) and 0028 (the browser key),
and the security review of PR #27. Leaning stated at the end; nothing here is decided yet.

Play with the scenarios: `cd spec/brainstorm && bun dev`, then http://localhost:4400 (`playground/`).

## Goal

Saving delegates, relaying a voice and revoking either should ask the wallet for as little as
possible, without giving a key in the page more power than the delegation itself carries. The
design must hold at the scale we aim for: onboarding recommends 5 to 10 delegates per member, a
few hundred members, so a popular delegate carries hundreds of voices.

## The rule that decides everything

**Whoever a delegation names is who must sign the next link.** A relay's `authority` is the hash
of one parent delegation, and its delegator must be that parent's delegate. Revoking
(`DelegationManager.disableDelegation`) must be called by the delegator itself. So:

- the delegator side is popup-free when something the browser controls signs for the delegator;
- the delegate side is popup-free when the delegation names something the delegate's browser (or
  agent) can sign for.

Example used below: Max delegates to Saulo, Saulo relays Max's voice to Zet.

## Today (PR #27)

```
Max's voting account ──▶ Saulo's wallet ──▶ Zet's wallet
  signed by Max's browser key     signed by Saulo's MetaMask (relay)
```

| Action | Popups |
|---|---|
| Max delegates | none (browser key signs, publisher shares) |
| Max revokes | 1 transaction (`handleOps`; the key signs the operation) |
| Saulo relays | 1 signature (publisher shares) |
| Saulo revokes his relay | 1 transaction (his wallet is the delegator) |
| Zet votes | 1 transaction (as any vote) |

## Option 1: browser key as a full signer of the voting account (current, ADR 0028)

The browser's P-256 key is registered on the voting account (HybridDeleGator `addKey`).

- **Pros**
  - Built and fork-tested; delegators save with no popup.
  - The key is non-extractable (WebCrypto).
  - Delegations still name the delegate's wallet: nothing changes for delegates or agents.
- **Cons**
  - The key is a full signer (review, point 1): it can `transferOwnership`, add keys,
    `upgradeToAndCall`, and deposit through the MultiVault approval outside `QuestVoteEnforcer`.
    An XSS, a malicious dependency or a stolen browser profile takes the account for good.
  - A key-signed delegation costs its delegates a little more gas per vote than a wallet-signed
    one (the P-256 check goes through the chain's precompile, see "Cost at scale").
  - Relays and the delegate side are unchanged: Saulo still signs each relay.
- **Hardening if kept:**
  - a strict CSP;
  - a wallet-signed "remove every key" built from `AddedP256Key` logs;
  - honest wording in the UI and the ADR;
  - revoking the MultiVault approval from the wallet as the kill switch;
  - optionally, the key registered only during a save.

## Option 2: a delegator-side browser account, scoped by a delegation

```
Max's voting account ─(1)─▶ Max's browser account ─(2)─▶ Saulo's wallet ─(3)─▶ Zet's wallet
     MetaMask, once               browser key, no popup
```

The browser account is a small HybridDeleGator signed by the browser's P-256 key. It holds no
funds and no approvals. Link 1 carries `QuestVoteEnforcer` with Max's overall limits; each link 2
narrows it per delegate.

- **Pros**
  - A stolen key can only hand out votes within link 1's limits, through the enforcer. It cannot
    change the owner, upgrade or move the balance.
  - Kill switch: MetaMask revokes link 1, which disables everything the browser signed at once.
  - Max's revocations become popup-free: the browser account is the delegator, and the publisher
    can send its `disableDelegation` operations, the only calls it would relay.
  - Delegations still name the delegate's wallet.
- **Cons**
  - One more link in every chain: more gas per vote, longer chains to discover and display.
  - Discovery and the UI must collapse link 1 into "Max".
  - Revoking link 1 disables every delegation the browser signed; a new key must sign them again
    (automatic, but a republish).
  - One browser account to deploy (the publisher can pay: a factory deployment needs no
    signature).
  - Needs checking in `QuestVoteEnforcer`:
    - whether a root link can cover several domains (this ties into the domain-escape bug at
      line 416);
    - whether caps count per link, so that link 1's cap bounds the total.
  - Delegate side unchanged.

## Option 3: delegations name the delegate's browser account

```
Max's VA ─(1)─▶ Max's browser account ─(2)─▶ Saulo's browser account ─(3)─▶ Zet's browser account
```

There is one browser account per wallet, its address derived from the wallet (owner) as the
voting account is, and usable before deployment. Each browser adds its key once; the wallet stays
its owner.

- **Pros**
  - Popup-free on both sides: Saulo relays and revokes from his browser, the publisher sends
    the operations.
  - Delegates need not be onboarded before receiving delegations: the address is derived and
    deployed on first use. The wallet, as owner, can always sign for it with MetaMask.
  - The browser account holds nothing: its keys can be full signers safely.
- **Cons**
  - Delegations name an app-specific account, not the person's wallet.
  - A delegate running an agent must register the agent's key on that account too: an extra
    layer for no gain.
  - The derivation (factory, implementation, salt) can never change, or delegations given point
    at accounts nobody controls.
  - Voting: the leaf browser account must call `redeemDelegations`, through a user operation the
    delegate's wallet sends (fee 0 in the operation).
  - Every browser-signed link adds a P-256 check to each vote (cheap: the chain has the
    precompile).
  - Discovery must map browser accounts to people.

## Option 4: Option 2, plus a hand-off from the delegate's wallet to the delegate's browser account

```
… ─(2)─▶ Saulo's wallet ─(2b)─▶ Saulo's browser account ─(3)─▶ Zet's wallet
           authority = hash(2), MetaMask
```

- **Pros**
  - Delegations keep naming wallets.
  - After 2b, Saulo relays and revokes that voice with no popup.
- **Cons**
  - Not one-time: a relay's authority names one parent, so 2b costs one popup per voice received
    (an "accept this voice" step). A blanket hand-off cannot be expressed.
  - The longest chains (5 links) and the most gas per vote; one more link to publish per voice.

## Option 5: delegates act through an agent (OWS), delegations name wallets

Busy delegates import a wallet into OWS and let an agent (the Intuition agent skill) relay, revoke
and vote for them. Delegators use Option 1 or 2.

- **Pros**
  - Agents sign programmatically: no popups for delegates, whatever the number of voices.
  - The delegation names the wallet the person identifies with. It works the same for an EOA, a
    smart account or an EIP-7702 wallet (ECDSA or ERC-1271).
  - No app-specific account in the chain; fits the use beyond Quest.
- **Cons**
  - Importing the main wallet gives the agent the whole wallet. Recommend instead a dedicated
    delegate wallet, or an OWS policy limited to:
    - typed data for the DelegationManager (`allowed_typed_data_contracts`);
    - transactions on the Intuition chain.
  - Delegates who stay in the browser still sign each relay in MetaMask.

## Orthogonal: the publisher sends `handleOps`

For operations signed by a key (revocations, `removeKey`), the Quest publisher submits
`handleOps` and pays the gas. It relays only `disableDelegation` batches (and `removeKey`), after
simulation; when unavailable, the wallet sends it.

- **Pros**: removes the last popup on the delegator side.
- **Cons**: another publisher cost to bound, alongside the review's drain points: unsigned-cookie
  identity, in-memory rate limit, unlimited relay fan-out, non-canonical payloads.
- Under Option 1 a key-signed revocation is already allowed; under Option 2 it is the browser
  account's own revocation. Wait for the choice between them before building it.
- In the playground this is "1 + relayed revocations": Option 1 already uses the publisher to
  share delegations; this adds the revocations it sends.

## The publisher in every option

Every option assumes the Quest publisher (ADR 0027) is up. What it does grows with the option:

| Option | The publisher |
|---|---|
| 1 (PR #27) | pins and publishes delegations and relays, stakes on them, withdraws after a revocation |
| 1 + relayed revocations | the above, and sends the browser-signed revocations (`handleOps`) |
| 2 | the above, and deploys Max's browser account |
| 3 | the above, and deploys every browser account, sends their `addKey` and their revocations |
| 4 | as 2, and Saulo's browser account |

When it is down, the app falls back to the signer's wallet (ADR 0027): nothing breaks, but the
popups come back and the person pays the gas.

- Sharing a delegation or a relay: two more transactions (`createAtoms`, `createTriples`).
- Options 2 to 4: a revocation or an `addKey` becomes the wallet's `handleOps` (one more
  transaction). The browser accounts hold no funds, so they cannot pay their own gas.

The more an option relies on the publisher, the more popups return when it is unavailable:
Option 3 relies on it most. Its availability (funding, monitoring, the drain points of the
review) becomes part of the UX.

## Rejected earlier (ADR 0028)

- **A second EOA in the browser and a MultiSigDeleGator, threshold 1**: another account type and
  address, and an exportable key.
- **A WebAuthn passkey**: a prompt for every signature.
- **An ERC-7715 permission from MetaMask**: MetaMask only, and it grants spending, not signing.

## Popups per option (after one-time setup)

| | Max delegates | Max revokes | Saulo relays | Saulo revokes relay | Zet votes |
|---|---|---|---|---|---|
| Today | 0 | 1 tx | 1 sig | 1 tx | 1 tx |
| 1 + publisher sends | 0 | 0 | 1 sig | 1 tx | 1 tx |
| 2 + publisher sends | 0 | 0 | 1 sig | 1 tx | 1 tx |
| 3 | 0 | 0 | 0 | 0 | 1 tx |
| 4 | 0 | 0 | 1 sig per voice received, then 0 | 0 | 1 tx |
| 5 (agent delegate) | 0 | 0 | 0 (agent) | 0 (agent) | 0 (agent) |

## Cross-cutting: cost at scale

- **Gas per vote.** Every voice a delegate carries is a chain to redeem on each vote. A
  wallet-signed voice is roughly 400k gas. A key-signed one is expected at about 448k: it measured
  661k on a plain anvil fork, which lacks the P-256 precompile, and the precompile saves 213k per
  check (see "P-256" below). Not measured end to end with the precompile.
- **Limits (read from `ArbGasInfo.getGasAccountingParams`, 2026-12-07, same on 13579 and 1155).**
  Intuition is an Arbitrum Orbit chain: 32M gas per transaction, 7M gas per second sustained (the
  reported block limit of 2^50 is not the real one). One transaction redeems about 71 key-signed
  voices or about 78 wallet-signed ones; a delegate with 100 voices needs 2 transactions.
- **Price.** The minimum base fee is 0.1 gwei on testnet and 0.01 gwei on mainnet: a key-signed
  voice costs about 0.000045 TRUST on testnet and 0.0000045 on mainnet. That is under 0.5 % of the
  0.001 minimum deposit on mainnet. Above 7M gas per second
  the base fee rises: many delegates voting in the last minutes of a quest would pay more.
- **P-256 (corrected 2026-12-08).** Both chains already have the RIP-7212 precompile at `0x100`
  (a valid signature returns 1 on 13579 and 1155, checked 2026-12-07), and the framework's
  verifier uses it. A whole `isValidSignature` call with the browser key is estimated at 40,181
  gas on a fork with the precompile (`anvil --odyssey`), against 253,340 on a plain anvil fork.
  The earlier "about 250k per check" in this document came from plain forks and was wrong for the
  chain. Browser-key links are nearly as cheap as wallet-signed ones: gas is no longer an argument
  against them. Fork tests must run with `--odyssey` to see the chain's gas.
- **Batching.** Batch redemptions, and skip voices whose line is too small (ADR 0026 already does
  this under the minimum deposit). Measure the enforcer's own cost per link.
- **Discovery.** The 250- and 1000-row limits in `published-delegations.ts` will be hit by popular
  delegates; page or index differently.
- **Publisher cost.** About 0.004 TRUST per delegation on testnet, more with relay fan-out.

## Leaning

- Delegations name the delegate's **wallet** (Options 1, 2, 5). Busy delegates are expected to run
  agents; an app-specific delegate account (Option 3) only helps people clicking in a browser.
  Option 4 costs a popup per voice and the longest chains.
- Delegator side: keep Option 1, hardened, on testnet. Decide between Option 1 and Option 2
  before mainnet, after the enforcer checks.
- The publisher sends `handleOps` once that choice is made.

## Open points [DRAFT - input wanted]

1. ~~Can Intuition enable RIP-7212 on 13579 and 1155?~~ Closed 2026-12-08: both chains have it
   (see "P-256"). Left to do: measure a whole carried vote on a fork with the precompile.
2. `QuestVoteEnforcer`: a multi-domain root link, caps per link, cost per link. Is Option 2 possible
   without a contract change?
3. The agent skill: a dedicated delegate wallet, or the main wallet under an OWS policy? What does
   the Intuition skill recommend?
4. How many voices can one vote redeem per transaction, and who pays when it takes several?
5. Is the Option 1 hardening enough for mainnet, or is Option 2 required there?
