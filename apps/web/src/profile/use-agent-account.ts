import { useCallback } from "react";

import {
  buildDeployAgentAccountCall,
  buildDisableAgentLinksUserOp,
  buildDisableCeilingCall,
  deriveAgentAccount,
  readAgentAccountState,
  signAgentAccountUserOp,
  type AgentAccount,
  type AgentAccountState,
} from "@intuition-box/core/delegation/agent-account";
import {
  buildAgentLink,
  decodeLinkCode,
  decodeSetupCode,
  encodeLinkCode,
  isWalletUpgraded,
  readPermissionState,
  type AgentLimits,
  type AgentLink,
  type AgentScope,
  type AgentSetup,
  type Ceiling,
  type PermissionState,
  type SetupCodeFault,
  signAgentLink,
} from "@intuition-box/core/delegation/agent-permissions";
import {
  forgetAgent,
  keepAgent,
  loadKeptAgent,
} from "@intuition-box/core/delegation/agent-store";
import { runUserOp } from "@intuition-box/core/delegation/user-operation";
import { INTUITION } from "@intuition-box/core/intuition/network";
import { useQuery } from "@tanstack/react-query";

import {
  DELEGATION_CHAIN_ID,
  DELEGATION_KEY,
  DELEGATION_QUERY,
  useDelegationEnv,
} from "@/delegation/use-delegation-env";

/** Why a pasted setup code is refused, as the member reads it. */
const FAULTS: Record<SetupCodeFault, string> = {
  "not-a-code":
    "This is not a setup code. Copy the whole line the skill printed.",
  "wrong-chain": `This setup code is for another network, not ${INTUITION.chain.name}.`,
  "wrong-wallet":
    "This setup code is for another wallet than the one connected.",
  "wrong-account":
    "This setup code names another agent delegation account than yours. Run the setup again from the prompt above.",
  "agent-is-wallet": "This setup code names your own wallet as the agent.",
  "unknown-ceiling":
    "This setup code holds a permission this app does not know. Update the skill, then run the setup again.",
  "wrong-contract":
    "This setup code allows another contract than the MultiVault.",
  "wrong-receiver":
    "This setup code would credit deposits to someone else than your wallet.",
  "wrong-redeemer":
    "This setup code lets someone else than your agent use the permission.",
  "bad-signature": "Your wallet did not sign what this setup code holds.",
  "scope-twice": "This setup code holds the same permission twice.",
};

export type CeilingRead = Ceiling & PermissionState;
export type LinkRead = AgentLink & PermissionState;

/** The wallet's agent, as this browser and the chain know it. */
export interface AgentRead {
  account: AgentAccount;
  state: AgentAccountState;
  /** Whether the wallet runs the EIP-7702 delegator: its ceilings count only then. */
  isUpgraded: boolean;
  /** The chain's time, in seconds. */
  now: bigint;
  /** Null until the member pastes a setup code this app accepts. */
  setup: AgentSetup | null;
  ceilings: CeilingRead[];
  /** The agent links this browser keeps, disabled ones included. */
  links: LinkRead[];
  /** The link code to hand the agent: null when no kept link is in force. */
  linkCode: string | null;
  /** The setup code as pasted, to read the record back. */
  setupCode: string | null;
  /** What the agent key holds to pay its gas and how many transactions it sent: null without a setup. */
  key: { balance: bigint; transactions: number } | null;
}

/** A link in force: not disabled, not expired, under a ceiling in the same state. */
export const isInForce = (
  item: PermissionState & { expiresAt: bigint | null },
  now: bigint,
): boolean =>
  !item.isDisabled && (item.expiresAt === null || item.expiresAt > now);

/**
 * The agent cards' data and actions (spec/plan/agent-account.md,
 * ADRs 0101-0103): what the member pasted, what the chain says of it, and
 * the three things the wallet does from here: set limits, stop the agent,
 * remove it.
 */
export function useAgentAccount() {
  const env = useDelegationEnv();
  const { wallet, client, keys } = env;

  const query = useQuery({
    queryKey: [...DELEGATION_KEY, "agent", wallet ?? null],
    enabled: !!wallet && !!client,
    ...DELEGATION_QUERY,
    queryFn: async (): Promise<AgentRead> => {
      if (!wallet || !client) throw new Error("Connect a wallet first");
      const account = await deriveAgentAccount(DELEGATION_CHAIN_ID, wallet);
      const [state, isUpgraded, block, kept] = await Promise.all([
        readAgentAccountState(client, account),
        isWalletUpgraded(client, wallet),
        client.getBlock(),
        loadKeptAgent(DELEGATION_CHAIN_ID, wallet, keys),
      ]);
      const base = { account, state, isUpgraded, now: block.timestamp };
      const none = {
        ...base,
        setup: null,
        ceilings: [],
        links: [],
        linkCode: null,
        setupCode: null,
        key: null,
      };
      if (!kept) return none;
      const decoded = await decodeSetupCode(kept.setupCode, {
        chainId: DELEGATION_CHAIN_ID,
        wallet,
        account: account.address,
        multivault: INTUITION.multivault,
      });
      // a kept record this app no longer accepts counts as none: the member sets up again
      if (!decoded.ok) return none;
      const { setup } = decoded;
      const keptLinks = kept.linkCode
        ? (decodeLinkCode(kept.linkCode, setup) ?? [])
        : [];
      const [ceilings, links, balance, transactions] = await Promise.all([
        Promise.all(
          setup.ceilings.map(async (ceiling) => ({
            ...ceiling,
            ...(await readPermissionState(client, ceiling.delegation)),
          })),
        ),
        Promise.all(
          keptLinks.map(async (link) => ({
            ...link,
            ...(await readPermissionState(client, link.delegation)),
          })),
        ),
        client.getBalance({ address: setup.agent }),
        client.getTransactionCount({ address: setup.agent }),
      ]);
      const live = links.filter((link) => isInForce(link, block.timestamp));
      return {
        ...base,
        setup,
        ceilings,
        links,
        linkCode:
          live.length > 0
            ? encodeLinkCode(
                setup,
                live.map((link) => link.delegation),
              )
            : null,
        setupCode: kept.setupCode,
        key: { balance, transactions },
      };
    },
  });
  const read = query.data ?? null;
  const { refetch } = query;

  /** Checks the pasted setup code and keeps it; throws the reason it is refused. */
  const addSetup = useCallback(
    async (code: string) => {
      if (!wallet || !read) throw new Error("Connect a wallet first");
      const decoded = await decodeSetupCode(code, {
        chainId: DELEGATION_CHAIN_ID,
        wallet,
        account: read.account.address,
        multivault: INTUITION.multivault,
      });
      if (!decoded.ok) throw new Error(FAULTS[decoded.fault]);
      await keepAgent(
        DELEGATION_CHAIN_ID,
        wallet,
        { setupCode: code.trim(), linkCode: null },
        keys,
      );
      await refetch();
    },
    [wallet, read, keys, refetch],
  );

  /** The wallet signs the agent delegation account's operation that disables `links`, then sends it. */
  const disableLinks = useCallback(
    async (links: readonly LinkRead[]) => {
      if (!read) throw new Error("Connect a wallet first");
      const { client: c, walletClient } = await env.ready();
      const op = await buildDisableAgentLinksUserOp(c, {
        chainId: DELEGATION_CHAIN_ID,
        account: read.account,
        links: links.map((link) => link.delegation),
        withInitCode: !read.state.deployed,
      });
      const result = await runUserOp({
        chainId: DELEGATION_CHAIN_ID,
        op,
        sign: (unsigned) =>
          signAgentAccountUserOp(walletClient, unsigned, DELEGATION_CHAIN_ID),
        submitter: await env.walletSubmitter(),
      });
      if (!result.ok) throw new Error(result.message);
    },
    [env, read],
  );

  /**
   * Sets the agent's limits: the links in force are disabled first, so a
   * signature cancelled halfway leaves the agent with less, never with more;
   * then the wallet signs one agent link per scope.
   */
  const setLimits = useCallback(
    async (limits: Partial<Record<AgentScope, AgentLimits>>) => {
      if (!wallet || !read?.setup || !read.setupCode)
        throw new Error("Set up your agent first");
      const { setup, setupCode } = read;
      const { client: c, walletClient } = await env.ready();
      if (!read.state.deployed)
        await env.send(buildDeployAgentAccountCall(read.account));
      const live = read.links.filter((link) => !link.isDisabled);
      if (live.length > 0) {
        await disableLinks(live);
        await keepAgent(
          DELEGATION_CHAIN_ID,
          wallet,
          { setupCode, linkCode: null },
          keys,
        );
      }
      const now = (await c.getBlock()).timestamp;
      const signed = [];
      for (const ceiling of read.ceilings) {
        const chosen = limits[ceiling.scope];
        if (!chosen || !isInForce(ceiling, now)) continue;
        signed.push(
          await signAgentLink(
            walletClient,
            buildAgentLink({ setup, ceiling, limits: chosen, now }),
            setup,
          ),
        );
      }
      if (signed.length === 0) throw new Error("No limit to sign");
      await keepAgent(
        DELEGATION_CHAIN_ID,
        wallet,
        { setupCode, linkCode: encodeLinkCode(setup, signed) },
        keys,
      );
      await refetch();
    },
    [wallet, read, env, keys, disableLinks, refetch],
  );

  /** Stops the agent: its agent links are disabled, the ceilings stay for new limits later. */
  const stop = useCallback(async () => {
    if (!wallet || !read?.setupCode) throw new Error("Set up your agent first");
    const live = read.links.filter((link) => !link.isDisabled);
    if (live.length > 0) await disableLinks(live);
    await keepAgent(
      DELEGATION_CHAIN_ID,
      wallet,
      { setupCode: read.setupCode, linkCode: null },
      keys,
    );
    await refetch();
  }, [wallet, read, keys, disableLinks, refetch]);

  /** Removes the agent: the wallet disables each ceiling, one transaction each, then this browser forgets it. */
  const remove = useCallback(async () => {
    if (!wallet || !read) throw new Error("Connect a wallet first");
    for (const ceiling of read.ceilings) {
      if (ceiling.isDisabled) continue;
      await env.send(buildDisableCeilingCall(ceiling.delegation, wallet));
    }
    await forgetAgent(DELEGATION_CHAIN_ID, wallet, keys);
    await refetch();
  }, [wallet, read, env, keys, refetch]);

  return {
    read,
    isLoading: query.isLoading,
    error: query.error,
    addSetup,
    setLimits,
    stop,
    remove,
  };
}

export type AgentAccountHook = ReturnType<typeof useAgentAccount>;
