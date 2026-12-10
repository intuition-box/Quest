import { useCallback } from "react";

import { preflightCall } from "@intuition-box/core/delegation/vote";
import {
  buildApproveCall,
  buildDeployCall,
  buildFundCall,
  buildWithdrawBudgetUserOp,
  deriveVotingAccount,
  readVotingAccountState,
  setupStep,
  type SetupStep,
  type VotingAccount,
  type VotingAccountState,
} from "@intuition-box/core/delegation/voting-account";
import { INTUITION } from "@intuition-box/core/intuition/network";
import { useQuery } from "@tanstack/react-query";
import type { Address, PublicClient } from "viem";

import {
  DELEGATION_CHAIN_ID,
  DELEGATION_KEY,
  DELEGATION_QUERY,
  useDelegationEnv,
} from "./use-delegation-env";

/**
 * The connected wallet's voting account (spec/plan/voting-account.md, ADR
 * 0012): where its setup stands, read from chain state so a reload resumes at
 * the current step, and its actions: deploy, approve for deposits only, fund
 * or top up, and withdraw the budget back to the wallet.
 */

export type VotingAccountInfo = {
  account: VotingAccount;
  state: VotingAccountState;
  step: SetupStep;
};

export type VotingAccountStatus =
  | { kind: "no-wallet" }
  | { kind: "no-client" }
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  | { kind: "read"; info: VotingAccountInfo };

const votingAccountKey = (wallet: string | undefined) => [
  ...DELEGATION_KEY,
  "voting-account",
  wallet ?? null,
];

async function readInfo(
  client: PublicClient,
  wallet: Address,
  fromBlock: bigint,
): Promise<VotingAccountInfo> {
  const account = await deriveVotingAccount(DELEGATION_CHAIN_ID, wallet);
  const state = await readVotingAccountState(client, {
    wallet,
    votingAccount: account.address,
    multivault: INTUITION.multivault,
    fromBlock,
  });
  return { account, state, step: setupStep(state) };
}

export function useVotingAccount() {
  const { wallet, client, scanFrom, ready, send, runAccountOp, refresh } =
    useDelegationEnv();

  const query = useQuery({
    queryKey: votingAccountKey(wallet),
    queryFn: () => {
      if (!client || !wallet || scanFrom === null)
        throw new Error("Connect a wallet first");
      return readInfo(client, wallet, scanFrom);
    },
    enabled: !!client && !!wallet && scanFrom !== null,
    ...DELEGATION_QUERY,
  });

  const info = query.data;
  const requireInfo = useCallback(() => {
    if (!info) throw new Error("Voting account not loaded yet");
    return info;
  }, [info]);

  const deploy = useCallback(async () => {
    await send(buildDeployCall(requireInfo().account));
    await refresh();
  }, [send, refresh, requireInfo]);

  const approve = useCallback(async () => {
    await send(
      buildApproveCall(INTUITION.multivault, requireInfo().account.address),
    );
    await refresh();
  }, [send, refresh, requireInfo]);

  const fund = useCallback(
    async (amount: bigint) => {
      await send(buildFundCall(requireInfo().account.address, amount));
      await refresh();
    },
    [send, refresh, requireInfo],
  );

  /** Sends `amount` of the budget back to the wallet: the account's own user operation (ADR 0012). */
  const withdraw = useCallback(
    async (amount: bigint) => {
      const { account, state } = requireInfo();
      if (amount > state.balance)
        throw new Error("That is more than the voting account holds.");
      const { wallet: owner, client: c } = await ready();
      const check = await preflightCall(c, account.address, {
        to: owner,
        value: amount,
      });
      if (!check.ok) throw new Error(check.message);
      const userOperation = await buildWithdrawBudgetUserOp(c, {
        chainId: DELEGATION_CHAIN_ID,
        votingAccount: account.address,
        wallet: owner,
        amount,
      });
      await runAccountOp(userOperation);
      await refresh();
    },
    [requireInfo, ready, runAccountOp, refresh],
  );

  const status: VotingAccountStatus = !wallet
    ? { kind: "no-wallet" }
    : !client || scanFrom === null
      ? { kind: "no-client" }
      : query.error
        ? {
            kind: "failed",
            message: (query.error instanceof Error
              ? query.error.message
              : String(query.error)
            ).split("\n")[0],
          }
        : info
          ? { kind: "read", info }
          : { kind: "loading" };

  return { status, deploy, approve, fund, withdraw };
}
