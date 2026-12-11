import { ROOT_AUTHORITY, type Delegation } from "@metamask/smart-accounts-kit";
import { concatHex, encodePacked, pad, type Address, type Hex } from "viem";

import {
  SCOPE_METHODS,
  type AgentScope,
} from "../delegation/agent-permissions";
import { FRAMEWORK } from "../delegation/framework";

/**
 * A ceiling as the Intuition agent skill signs it (`sign-eoa --via-account`),
 * for the tests: the app only reads ceilings, the skill builds them. The
 * caveats and their order are the skill's.
 */
export function ceilingOf({
  scope,
  wallet,
  account,
  agent,
  multivault,
  cap,
  expiresAt,
  salt,
}: {
  scope: AgentScope;
  wallet: Address;
  account: Address;
  agent: Address;
  multivault: Address;
  cap: bigint | null;
  expiresAt: bigint | null;
  salt: Hex;
}): Delegation {
  const E = FRAMEWORK.enforcers;
  const caveat = (enforcer: Address, terms: Hex) => ({
    enforcer,
    terms,
    args: "0x" as const,
  });
  return {
    delegate: account,
    delegator: wallet,
    authority: ROOT_AUTHORITY,
    caveats: [
      caveat(E.allowedTargets, multivault),
      caveat(E.allowedMethods, concatHex([...SCOPE_METHODS[scope]])),
      ...(scope === "positions"
        ? [
            caveat(
              E.allowedCalldata,
              encodePacked(
                ["uint256", "bytes32"],
                [4n, pad(wallet, { size: 32 })],
              ),
            ),
          ]
        : []),
      ...(cap === null
        ? []
        : [
            caveat(
              E.nativeTokenTransferAmount,
              encodePacked(["uint256"], [cap]),
            ),
          ]),
      ...(expiresAt === null
        ? []
        : [
            caveat(
              E.timestamp,
              encodePacked(["uint128", "uint128"], [0n, expiresAt]),
            ),
          ]),
      caveat(E.redeemer, agent),
    ],
    salt,
    signature: "0x",
  };
}
