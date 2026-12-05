# 0010 - Smart Accounts Kit 0.3.0, with the framework environment injected for 13579 and 1155

**Status:** Accepted
**Date:** 2026-12-05
**Triggered by:** task A of `plan-dev.md` (voting account services)

## Context

The voting account, the self-delegation and the vote need the Delegation Framework v1.3.0
types, encoders and EIP-712 payload. Mission 10 (`Liquid-Voting`) used
`@metamask/smart-accounts-kit` 0.3.0. The SDK ships no deployment map for chains 13579 or 1155
(`getSmartAccountsEnvironment(13579, "1.3.0")` throws "No contracts found").

The app had a vitest config (`vitest.config.ts`, jsdom, Testing Library setup) but none of
those packages installed, so no test could run.

## Decision

- Add `@metamask/smart-accounts-kit` pinned at exactly `0.3.0`, as Mission 10.
- `app/lib/delegation/framework.ts` injects the SDK's chain-1 v1.3.0 environment for 13579 and
  1155 (`overrideDeployedEnvironment`), and refuses any other chain. The framework is
  CREATE2-deployed, so the addresses are the same; each one used was checked on both chains
  on 2026-12-05 with `cast code` (length and keccak of the runtime code):

  | Contract | Address | 13579 | 1155 |
  | --- | --- | --- | --- |
  | DelegationManager | `0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3` | 11503 bytes | 11503 bytes |
  | HybridDeleGatorImpl | `0x48dBe696A4D990079e039489bA2053B36E8FFEC4` | 20203 bytes | 20203 bytes |
  | SimpleFactory | `0x69Aa2f9fe1572F1B640E1bbc512f5c3a734fc77c` | 751 bytes, same hash | same |
  | EntryPoint v0.7 | `0x0000000071727De22E5E9d8BAf0edAc6f37da032` | same hash | same |
  | AllowedTargetsEnforcer | `0x7F20f61b1f09b08D970938F6fa563634d65c4EeB` | same hash | same |
  | AllowedMethodsEnforcer | `0x2c21fD0Cb9DC8445CB3fb0DC5E7Bb0Aca01842B5` | same hash | same |
  | NativeTokenTransferAmountEnforcer | `0xF71af580b9c3078fbc2BBF16FbB8EEd82b330320` | same hash | same |

  DelegationManager and HybridDeleGatorImpl differ in hash between the chains but not in
  length: their immutables embed the chain's EIP-712 domain. A unit test pins the four
  canonical addresses of `CLAUDE.md` against the SDK's map.
- Install `vitest` 2, `jsdom`, `@testing-library/react`, `@testing-library/jest-dom` and
  `@testing-library/dom` as dev dependencies so the existing config runs unchanged; add a
  `test` script (`vitest run`). Service tests opt into the node environment per file.

## Alternatives considered

- **A newer SDK** - nothing in this step needs it, and Mission 10's behaviour on 13579 is
  known for 0.3.0.
- **Hardcode the framework addresses** - duplicates the SDK's map; the injected environment
  keeps one source and the test pins it.
- **Write the encoders by hand, no SDK** - Mission 10 partly did; the SDK's
  `encodePermissionContexts`, `encodeSingleExecution` and typed data are audited code.

## Consequences

**Positive:**
- One source for the framework addresses; any other chain fails loudly.
- `bun run --cwd apps/quest test` runs the app's tests.

**Negative:**
- The SDK pins its own viem (2.31.4) beside the app's.

## References

- Spec: `spec-liquid-voting.md` ch. 2, ch. 5.8
- Rules: `.claude/rules/metamask-delegation.md` (framework facts)
- Related ADR: 0011, 0012
