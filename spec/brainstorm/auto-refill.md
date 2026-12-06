# MetaMask auto-refill (later)

Status: brainstorm, after the foundations. Decision in ADR 0012.

## Goal

The voting account never runs dry for MetaMask users: their wallet streams TRUST to it.

## Design

- The wallet is upgraded to a MetaMask smart account (EIP-7702) and grants the voting account an
  ERC-7715 native-token stream permission. A stream keeps accruing when no quest runs.
- The voting account re-delegates the refill right with a caveat restricting the transfer to
  itself. Delegates put the refill chain first in their `redeemDelegations` and pay its gas.
- Other wallets: a hint that MetaMask enables auto-refill; packs otherwise.
- Narrative: automate DAO deposits through Intuition.box governance; suggested allocation
  between 0 and 10 % of the maximum reward.

## Checked on chain (2026-12-06)

Testnet 13579 and mainnet 1155 accept type-4 transactions in estimation;
`EIP7702StatelessDeleGatorImpl` `0x63c0…E32B`, `NativeTokenStreamingEnforcer` `0xD10b…df19` and
`NativeTokenPeriodTransferEnforcer` `0x9BC0…6BD9` are deployed on both.

## Open points [DRAFT - input wanted]

1. Does MetaMask expose ERC-7715 on Intuition? Test with `wallet_getSupportedExecutionPermissions`
   on 13579.
2. Who may trigger the refill: anyone (one signature) or only the delegates?
3. Stream rate and maximum, and its duration (no delegation expiry: does the stream have one?).
