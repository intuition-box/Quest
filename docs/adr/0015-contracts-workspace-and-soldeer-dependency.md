# 0015 - The contracts workspace pulls the Delegation Framework through Soldeer

**Status:** Proposed (taken in task B, `feat/quest-scope`; the user to confirm)
**Date:** 2026-12-05
**Triggered by:** task B (spec ch. 6 step 2): a new Foundry workspace in `contracts/`

## Context

`QuestScope` extends the framework's `CaveatEnforcer` and its tests deploy or call the real
`DelegationManager`, so the workspace needs MetaMask/delegation-framework v1.3.0 and its own
pinned libraries (OpenZeppelin, account-abstraction, erc7579, FCL, SCL, forge-std).
Mission 10 used `forge install`, a git submodule under `contracts/lib/` declared in the
repository's root `.gitmodules`. In Quest the repo root is Jérémy's bun workspace, and the task
keeps every change under `contracts/`.

## Decision

The dependency is a Soldeer git dependency, declared in `contracts/foundry.toml`:
`delegation-framework = { version = "1.3.0", git = "https://github.com/MetaMask/delegation-framework.git", tag = "v1.3.0" }`.
`contracts/soldeer.lock` pins the commit `bfbdf9795a976833ed2fa000baf42fbb83958b03` (the
`v1.3.0` tag, the commit Mission 10 used). It is installed with
`forge soldeer install --recursive-deps`, which also fetches the framework's own submodules.
`contracts/dependencies/` is git-ignored. `forge-std` 1.11.0 comes from the Soldeer registry
(checksum in the lockfile): the framework's own copy (1.7.6) has non-view assertions, which
forces every view test to drop `view`. `contracts/remappings.txt` is written by hand
(`remappings_generate = false`) and maps the framework's import aliases.

## Alternatives considered

- **`forge install` as a git submodule** - needs `.gitmodules` at the repo root, outside
  `contracts/`, and a submodule in Jérémy's workspace.
- **`forge install --no-git` (vendored copy)** - pins nothing verifiable and commits
  thousands of third-party files.
- **The framework's forge-std 1.7.6** - one dependency fewer, but its non-view assertions
  break `view` tests.

## Consequences

**Positive:**
- Nothing outside `contracts/` changes; no submodule in the bun workspace.
- The lockfile names the exact commit; a fresh clone rebuilds the same tree.

**Negative:**
- A fresh clone must run `forge soldeer install --recursive-deps` in `contracts/` before
  `forge build` (documented at the top of `contracts/.env.example`).
- Two dependencies to keep pinned instead of one.

**Neutral (worth knowing):**
- `evm_version = "cancun"`. Facts (2026-12-05, block 9,537,405 of 13579): the testnet vault is
  `0x2Ece…AB91` (ADR 0028), implementation `0x7b32…2f94` (EIP-1967 slot, `cast storage`); the
  whole fork suite passes on it with `FOUNDRY_EVM_VERSION=shanghai`, so the vault paths it
  exercises need no Cancun opcode. The earlier vault `0xF76d…C6c6` (implementation
  `0x0AE4…a075`) executed `TSTORE`/`TLOAD` and failed under Shanghai (`NotActivated`), which
  shows the 13579 chain runs Cancun. The setting stays `cancun` to execute tests under the
  chain's own rules; it is not required by `0x2Ece`. solc 0.8.23 has no Cancun target, so
  Foundry compiles `QuestScope` for Shanghai (recorded in the artifact metadata) either way.
- Fork tests pin block 9,537,405 of 13579 so Foundry caches the fork state; the public RPC
  answers HTTP 429 to a full unpinned run.
- The Coolify Dockerfile builds only the app; it never touches `contracts/`.

## References

- Related rule: `.claude/rules/solidity.md` (Foundry only, 0.8.23)
- Related doc: `spec-liquid-voting.md` ch. 5.8, ch. 6 step 2
