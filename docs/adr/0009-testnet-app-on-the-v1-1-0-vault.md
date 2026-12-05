# 0009 - The testnet build uses the v1.1.0 MultiVault

**Status:** Accepted
**Date:** 2026-12-05
**Triggered by:** spec ch. 6 step 1 ("App on the v1.1.0 testnet vault"), task A of `plan-dev.md`

## Context

The voting account deposits in the wallet's name through `approve(sender, BOTH)`, which only
Intuition Core v1.1.0 has. On testnet 13579 the app pointed at `0x2Ece…AB91`; the v1.1.0 vault
is `0xF76d…C6c6`. Mainnet `0x6E35…Fe7e` already runs v1.1.0.

Checked on 2026-12-05 against `https://testnet.rpc.intuition.systems/http`:

- `cast code 0xF76d6976DeBFbB012ebc53e925BC4AEFCaA7C6c6` returns a proxy (1070 bytes); its
  EIP-1967 implementation slot holds `0x0ae4876b2f64481a5155731bea9cf37e525ea075`.
- `getBondingCurveConfig()` = `(0xb3bf…9052, 1)`, `getAtomCost()` = `getTripleCost()` ≈ 0.1
  tTRUST, `minDeposit` = 0.01 tTRUST (read, not hardcoded by the app).
- On an anvil fork, `approve(votingAccount, 3)` from a wallet, then a deposit and a redeem
  executed by the voting account with `receiver = wallet`, succeed and credit the wallet
  (`app/lib/delegation/voting-account.fork.test.ts`). Without the approval the vault reverts
  `MultiVault_SenderNotApproved()` (selector `0xd76f6ff8`).

## Decision

`INTUITION_NETWORKS.testnet.multivault` becomes `0xF76d6976DeBFbB012ebc53e925BC4AEFCaA7C6c6`.
`scripts/seed-testnet.ts` stops hardcoding chain, RPC, vault and indexer and reads them from
`INTUITION_NETWORKS.testnet`; an atom the indexer names is reused only if the configured vault
has created it.

## Alternatives considered

- **Keep `0x2Ece…AB91` on testnet** - it has no `approve(address,uint8)`, so the voting account
  could not deposit in the wallet's name (ADR 0001).

## Consequences

**Positive:**
- Testnet and mainnet run the same vault version; the voting account works on both.

**Negative:**
- **The testnet indexer does not index the new vault.** `testnet.intuition.sh` serves the old
  vault's data only: its latest event (block 9532359, tx `0x1997…cdde`) targets `0x2Ece…AB91`,
  and transactions on `0xF76d…C6c6` (e.g. `0x016b…7e7b`) return no event. Every GraphQL read
  of the testnet build (quests, entries, positions, `standings.ts`) keeps showing old-vault
  data while writes land on the new vault. Step 1's check ("the vote shows in `standings.ts`
  under the wallet") cannot pass on testnet until an indexer covers `0xF76d…C6c6`.
- Term ids are the same on both vaults, but existence is not: the quest claims seen on the
  indexer do not exist on the new vault until the seed copies them.

**Neutral (worth knowing):**
- The seed was not run (testnet write). Dry run: `cd apps/quest && bun --env-file=.env
  scripts/seed-testnet.ts --dry-run`.

## References

- Spec: `spec-liquid-voting.md` ch. 2, ch. 6 step 1
- Related ADR: 0001
- Test: `apps/quest/app/lib/intuition/network.test.ts`
