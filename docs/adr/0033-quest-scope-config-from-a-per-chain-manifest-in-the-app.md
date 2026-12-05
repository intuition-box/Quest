# 0033 - The app reads QuestScope from a per-chain manifest inside `apps/quest`

**Status:** Proposed
**Date:** 2026-12-05
**Triggered by:** step 3 (voice delegations need `QuestScope` terms); ported from branch
`feat/voice-delegation` to the MVP design (ADRs 0041-0049)

## Context

This ADR was first written on `feat/voice-delegation` for the previous `QuestScope` (terms
`(wallet, collectionId, verifier, budget)`, ADR 0016). That branch was never merged; this version
keeps its number and corrects it for the MVP design: terms are `abi.encode(wallet, collectionId)`
(ADR 0048), there is no verifier (ADR 0044) and no budget (ADR 0041, 0046).

Every self-delegation and voice delegation carries `QuestScope` (ADR 0046). The app must know,
per chain, the `QuestScope` address, the vault it was deployed against and the collection atom.
`security.md` asks for "one JSON manifest per chain, the single source for tests, app and
script". `QuestScope` is not deployed anywhere yet; nothing may be invented. The production image
(`Dockerfile`, Jérémy's) copies only `apps/quest` and `packages`, so a manifest elsewhere (e.g.
`contracts/deployments/`) would be missing from the build.

## Decision

- Manifests live at `apps/quest/deployments/<chainId>.json`. The app loads them with Vite's
  eager `import.meta.glob` (`lib/delegation/quest-scope-manifests.ts`); the deployment task
  writes the file, the resolution script reads the same file.
- A manifest is validated with zod at load. The app reads four fields: `chainId`, `multivault`,
  `questScope`, `collectionId`; any other field (best-of id, delay, block) is allowed and
  ignored. Zero addresses, a zero or malformed term id, a `chainId` other than the file's, or a
  vault other than the app's network vault are refused.
- The loader returns a typed value, never throws: `deployed` with the config, `not-deployed`
  when the chain has no manifest, `invalid` with the reason. Builders receive the config as an
  argument; with `not-deployed` the app keeps step 1's behaviour (self-delegation without
  `QuestScope`, ADR 0012) and no voice delegation can be built.
- `DELEGATION_DELAY` and `MAX_TERMS_PER_CALL` are not manifest fields: the delay is read from
  the contract (ADR 0050), the term bound is a constant of the contract mirrored in code. The
  1 TRUST cap per delegated cast is a `ValueLte` term the app signs (ADR 0046), a signing policy
  in code, not a property of the deployment.

## Alternatives considered

- **`contracts/deployments/<chainId>.json`** - next to the deploy script, but outside the
  Docker build context; changing the Dockerfile is outside our seam.
- **Environment variables (`VITE_QUEST_SCOPE_*`)** - one more set of Coolify build variables
  per chain, nothing for tests and the script to share, and a typo becomes a signed delegation.
- **The cap in the manifest** - lets a deployment change what users sign.

## Consequences

**Positive:**
- One file per chain feeds the app, the script and tests; no address in code.
- A missing or broken manifest is a visible state, not a crash or a silent default.

**Negative:**
- The deploy script must write outside `contracts/`, or the manifest is written by hand from the
  broadcast record and verified on the explorer (deployment task).

**Neutral (worth knowing):**
- A test checks every shipped manifest against the network's vault; with no manifest it has
  nothing to check, which is today's state.

## References

- Spec: `spec-liquid-voting.md` ch. 5.3, 5.5
- Code: `apps/quest/app/lib/delegation/quest-scope.ts`, `quest-scope-manifests.ts`
- Related rule: `.claude/rules/security.md` (deployment posture)
- Related ADR: 0012, 0028, 0041, 0044, 0046, 0048, 0050
