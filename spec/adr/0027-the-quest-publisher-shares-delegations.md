# 0027 — The Quest publisher shares delegations

**Status:** Accepted (user, 2026-12-06)
**Date:** 2026-12-06
**Amends:** 0014 ("Who publishes", "Discovery")
**Details:** `apps/quest/app/.server/publisher.ts`, `apps/quest/app/routes/resources+/publish-delegation.ts`,
`unpublish-delegations.ts`, `apps/quest/app/lib/delegation/published-delegations.ts`, `quest-vote-enforcer.ts`,
`apps/quest/app/lib/hooks/useMyDelegations.ts`, `apps/quest/deployments/13579.json`

## Context

ADR 0014 has the signer publish each delegation and relay: after its signature, the owner's
wallet pins the payload and sends `createAtoms` and `createTriples`, two more popups and two
costs per delegate. Every claim then has the owner's wallet as creator, and the ontology is
fixed by what each wallet published: a claim we later find wrong (for example one that does not
say whether a delegation covers every quest or one) stays on the graph under thousands of
creators, and only they can change it. Reading the active delegations means collecting every
wallet's publications.

The signed delegation on IPFS already carries everything that matters (domain, cap, delegate,
signature). The claim `(delegation, delegates to, delegate)` is only an index: it can be
rebuilt at any time from the payloads.

## Decision

### Who publishes

- **The Quest publisher.** The app's server publishes signed delegations and relays with its own
  wallet. The owner only signs (create), the publisher shares: it pins the payload, creates the
  atoms and the triple, and pays for them.
- **Its wallet** is the deployment manifest's optional `publisher` field
  (`apps/quest/deployments/<chainId>.json`), reviewed like code. Testnet: `0x0bCA…A234`,
  index 10 of the test mnemonic (`trust-testing-account11` in OWS). A deployment without the
  field has no publisher.
- **Its key stays in an Open Wallet Standard vault.** The vault holds that one private key, not
  a mnemonic: OWS signs with any index of a mnemonic wallet, so a key scoped to a mnemonic
  wallet reaches every account derived from it. The server holds an OWS API key scoped to that
  wallet and to the Intuition chain (`allowed_chains`), and the vault's path. It checks that the
  wallet is the manifest's publisher before signing anything.
- **It stands behind a claim with a position.** It deposits the vault's minimum deposit on top
  of the triple's cost, or on an existing triple where it holds nothing. A claim counts while
  the publisher holds that position.

### What it checks before publishing

- The payload decodes as a Quest delegation for this chain.
- The wallet asking is the one that signed it (the owner whose terms it names, the carrier of a
  relay). The cookie that says so is not a proof: it is the rate-limit key, 40 publications
  per wallet per hour.
- The chain verifies on chain, as discovery verifies it: shape, root = the owner's derived
  voting account, every signature, no link disabled; a relay's parents must be published.
- It holds at least 0.05 TRUST.
- A refusal (not a delegation, not the signer, does not verify, rate limit) is final. When the
  publisher is unavailable (not configured, out of funds, down), the app falls back to the
  signer's wallet, as ADR 0014.

### Revocation

- After the app revokes a delegation or relay, it asks the publisher to withdraw from the
  revoked claims. The publisher reads each claim's payload, and redeems its position only if
  the DelegationManager has disabled that delegation. Anyone may ask; only a revocation on chain
  makes it act.
- A claim the publisher withdrew from reads as `withdrawn` and is never used.

### Discovery

- A publication counts when its signer created it, or when the Quest publisher created it and
  still holds a position. Anything a third party published is still `not-published-by-signer`.
- "What a wallet signed" reads its own claims, and the publisher's whose payload names the
  wallet (an owner's terms, a relay's delegator); a row signed by another wallet is left out.
- The cycle graph draws each edge from the signer, never from the publisher.
- The attestation is never proof: every chain is verified on chain before use, as before.

### Changing the ontology

The publisher can redo its index: withdraw from the claims of the old shape, then publish the
new shape from the same payloads. Atoms and triples are never deleted; a claim without the
publisher's position stops counting.

## Alternatives considered

- **Keep self-publishing only (ADR 0014)**: two popups and two costs per delegate, and an index
  nobody can fix.
- **A browser key that signs and an embedded gas wallet**: zero popups too, but a key in every
  browser, and the claims still scattered across wallets.
- **Count the publisher's claims by creator alone**: a claim it can no longer withdraw from
  would count for ever.
- **A mnemonic wallet in the vault**: simpler to import, but the scoped API key could sign as
  every account of the mnemonic.
- **No fallback**: the publisher down would mean no new delegation.

## Consequences

- Saving a delegation asks for one signature and no transaction; a revocation still asks for a
  signature and a transaction (the voting account's operation).
- The publisher's wallet is a hot key to fund, monitor and rotate: a rotation is a manifest
  change, and the new wallet re-publishes (or takes positions on) the live claims.
- The publisher pays about 0.004 TRUST per delegation on testnet (two atoms, a triple, its
  position), refunded in part when it withdraws.
- Censorship is bounded: the publisher can refuse or lag, but a signer can still publish from
  its wallet, and the app reads those claims too.
- A revocation made outside the app leaves the publisher's position until someone asks; the
  claim still fails verification (`disabled`), so it is never used. A sweep of all its
  positions is a follow-up.
- The claims no longer show the owner's wallet as creator.
