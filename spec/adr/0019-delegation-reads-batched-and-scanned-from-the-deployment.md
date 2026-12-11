# 0019 — Delegation reads: one batched client, scans from the deployment block

**Status:** Accepted (user, 2026-12-06)
**Date:** 2026-12-06
**Supersedes in part:** 0016 (the "cast by" read from block 0 now starts at the deployment block)
**Details:** `apps/quest/app/lib/delegation/rpc-client.ts`, `chain-verification.ts`, `published-delegations.ts`, `quest-vote-enforcer.ts`, `cast-history.ts`, `voting-account.ts`, `apps/quest/app/lib/hooks/useDelegationEnv.ts`, `apps/quest/tests/profile-rpc-load.test.tsx`

## Context

The user's local test of the profile page failed: the testnet RPC answered 429 and `-31002
Bandwidth limit exceeded`, and all three sections showed "RPC Request failed". The delegation
hooks read through wagmi's default `http()` transport (no batching, no multicall), scanned
`ApprovalTypeUpdated` and `RedeemedDelegation` logs from block 0, retried each failed query three
times, refetched on window focus, and verified every published chain link by link, with the code,
the ERC-1271 answer and the revocation flag read one after another.

## Decision

- **One client for every delegation read**, created once in `rpc-client.ts` and used by
  `useDelegationEnv` instead of wagmi's: `http(url, { batch, retryCount: 2 })` and
  `batch: { multicall }`, both with a 16 ms window. Multicall3 is its canonical address
  `0xcA11bde05977b3631167028862bE2a173976CA11`, verified on the 13579 explorer and read with
  `cast code` on 1155. Jeremie's `lib/utils/wagmi.ts` is unchanged; wallet writes still go through
  wagmi.
- **Log scans start at the enforcer's deployment block**, the manifest's `deployBlock` (now a
  required manifest field, 9 564 199 on 13579). A voting account is approved and redeemed through
  only in the delegation flow, which needs the enforcer, so nothing of ours predates it.
- **Every delegation query** retries once, stays fresh 30 s and does not refetch on focus
  (`DELEGATION_QUERY`). The header badge and the profile page already share the voting-account
  and delegations keys; "My delegates" now takes the carried voices from "Voices I carry"'s query
  (`queryClient.fetchQuery`) instead of reading them again.
- **Fewer round trips per chain**: a link's code and ERC-1271 answer are read together, and the
  signatures together with the revocation flags; account atom ids are read once per read context.

Measured in `tests/profile-rpc-load.test.tsx` (one profile load plus the header badge, a fixture
of two delegations given, one carried and passed on, one relay below): 35 HTTP requests over an
unbatched client like wagmi's, 12 HTTP requests carrying 19 JSON-RPC calls over the batched one.
The same load measured before the verification reads were parallelised gave 33 unbatched requests
and 16 batched ones.

## Alternatives considered

- **Batching in wagmi's config**: changes every read of Jeremie's app, outside our layer.
- **Reading approvals from a getter**: the MultiVault keeps approvals in a mapping with no getter.
- **A paid RPC**: a secret and a cost for a load our code caused.

## Consequences

- A manifest without `deployBlock` is invalid: every deployment records it.
- A code-less delegator now costs one `isValidSignature` call that fails and is ignored, folded
  into the same multicall.
- Reads wait up to 16 ms to batch.
