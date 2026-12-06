# 0028 — The browser key signs for the voting account

**Status:** Accepted (user, 2026-12-06)
**Date:** 2026-12-06
**Extends:** 0012 (the voting account), 0027 (the Quest publisher)
**Details:** `apps/quest/app/lib/delegation/browser-key.ts`, `browser-key-store.ts`, `browser-key.fork.test.ts`,
`delegation.fork.test.ts`, `apps/quest/app/lib/hooks/useBrowserKey.ts`, `useDelegationEnv.ts`, `useMyDelegations.ts`,
`apps/quest/app/components/profile/VotingAccountSetup.tsx`, `MyDelegates.tsx`

## Context

With the Quest publisher (ADR 0027), saving a delegate asks the wallet for one signature per
delegation: the voting account's, which only its owner gave so far. A revocation asks for a
signature and a transaction. The voting account is a HybridDeleGator (ADR 0012): besides its EOA
owner, it accepts any number of P-256 keys (`addKey`, `removeKey`) as signers, checked by the
same `_isValidSignature` for ERC-1271 and for its user operations.

## Decision

- **A key this browser keeps.** "Sign in this browser" creates a WebCrypto P-256 key, its private
  half non-extractable, kept in IndexedDB per chain and voting account. The page can sign with it;
  no code, ours included, can read it as bytes.
- **Registered by the wallet, once.** The voting account's own user operation calls
  `addKey(keyId, x, y)`; the wallet signs it and sends `handleOps` (two popups, once per browser).
  Its id is `quest-browser-<first 8 bytes of x>`. Registering after deployment keeps the account's
  address, derived from the owner alone.
- **What it signs, with no popup:** the delegations the voting account gives, and the voting
  account's user operations (revocations, its own removal). Relays stay the wallet's: their
  delegator is the wallet itself, not the voting account.
- **Signature format** (`HybridDeleGator._isValidSignature`, 96 bytes):
  `abi.encode(keccak256(keyId), r, s)` over `sha256(hash)`, with `s` folded to `n − s` above
  `n/2` (the verifier refuses high `s`).
- **Verification gas.** 13579 has no P-256 precompile (RIP-7212): the Solidity verifier runs,
  about 250k gas per check (fork test). A user operation the key signs gets 600k verification
  gas. A delegate redeeming a key-signed delegation pays that check (a carried vote measured
  661k gas on the fork).
- **Removal.** "Remove this browser's key": the key signs `removeKey` for itself, the wallet sends
  it, then the key is deleted here. A key kept here but no longer registered reads `unregistered`
  and is offered again or removed.
- **The transaction still needs gas.** A revocation's `handleOps` stays the wallet's transaction.

## Alternatives considered

- **A second EOA in the browser, and a MultiSigDeleGator with threshold 1**: another account type
  and address, and an EOA key the page could export.
- **A WebAuthn passkey**: a prompt for each signature, which is what we remove.
- **An ERC-7715 permission from MetaMask**: MetaMask only, and it grants spending, not signing for
  the account.
- **Registering the key at deployment**: changes the derived address.

## Consequences

- With the publisher, saving delegates asks the wallet for nothing; a revocation asks for one
  transaction.
- The key is a full signer of the voting account: it could move its balance, never the owner's
  positions (the MultiVault approval is deposits only, ADR 0012). A script running on the page
  could use it while the page is open. The UI says so and keeps the removal one click away; the
  balance should stay what the delegates need.
- Each browser has its own key; clearing the site's data loses it, and the wallet should remove
  it from the account then.
- Delegates pay about 250k more gas per key-signed link they redeem; a P-256 precompile on the
  chain would bring it to a few thousand.
