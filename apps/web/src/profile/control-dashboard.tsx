import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";

import { LOW_BALANCE_CASTS } from "@intuition-box/core/delegation/delegate-split";
import { countPassedOn } from "@intuition-box/core/delegation/voices-passed-on";
import {
  Detail,
  DetailList,
  ModalSection,
} from "@intuition-box/ui/modal-layout";
import { Button, buttonVariants } from "@waveso/ui/button";
import { ArrowRight } from "lucide-react";
import { formatEther, isAddressEqual, type Address, type Hex } from "viem";

import { shortAddress } from "@/components/account";
import { DEFAULT_FLOAT, fmtTrust } from "@/components/amount";
import { AmountForm } from "@/components/amount-form";
import { BrowserKeys, RevokeEverything } from "@/delegation/manager-security";
import type { useAccountSetup } from "@/delegation/use-account-setup";
import type { DelegationBudget } from "@/delegation/use-delegation-budget";
import { needsRecovery } from "@/delegation/use-manager-security";
import type { useManagerSecurity } from "@/delegation/use-manager-security";
import { BLOCK_EXPLORER_URL, CURRENCY_SYMBOL } from "@/lib/constants";

import {
  AccountCard,
  Figure,
  type CardEmphasis,
  type CardState,
} from "./account-card";
import {
  AgentDelegationAccountSettings,
  AgentSettings,
  Confirmed,
} from "./agent-account";
import { SCOPE_LABEL } from "./agent-prompt";
import { ControlBand, Wire } from "./control-band";
import { controlView, policyOf, type AccountId } from "./control-view";
import {
  MultiVaultCard,
  MultiVaultPermissionDialog,
  type VaultPermission,
} from "./multivault-permission";
import { isInForce, type AgentAccountHook } from "./use-agent-account";
import type { AgentHandoff } from "./use-agent-handoff";

/** The voting account card's element id: the header's low-balance badge links here. */
export const VOTING_ACCOUNT_ID = "voting-account";

type CardId =
  | "wallet"
  | "browser"
  | "agent"
  | "agentAccount"
  | "voting"
  | "manager"
  | "multivault";

/** How long the band keeps its subject after the pointer left: the time to cross from a card to the band. */
const POINT_GRACE_MS = 250;

/** The account on the explorer, its full address in mono. */
const Explorer = ({ address }: { address: Address }) => (
  <a
    href={`${BLOCK_EXPLORER_URL}/address/${address}`}
    target="_blank"
    rel="noreferrer"
    className="underline decoration-line underline-offset-2 hover:text-contrast focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:outline-hidden"
  >
    {address} <span aria-hidden>↗</span>
  </a>
);

/**
 * The top of the profile (ADR 0080, spec/plan/profile-dashboard.md): the
 * wallet's accounts as cards, and who controls whom. The wallet owns the
 * voting account and signs for the delegation account; the browser keys sign
 * for the delegation account; the voting account delegates to it through the
 * manager link. Each card holds its object's settings, one card open at a time.
 */
export function ControlDashboard({
  wallet,
  walletName,
  setup,
  budget,
  security,
  agent,
  handoff,
  given,
}: {
  wallet: Address;
  walletName: string;
  setup: ReturnType<typeof useAccountSetup>;
  budget: DelegationBudget | null;
  security: ReturnType<typeof useManagerSecurity>;
  agent: AgentAccountHook;
  /** The hand-over with the agent, when it opened this page (ADR 0104). */
  handoff?: AgentHandoff;
  /** The delegations the wallet gave, the voices it carries and its live relays; null until read. */
  given: {
    delegations: number;
    voices: ReadonlyArray<{ hash: Hex }>;
    relays: ReadonlyArray<{ parent: Hex }>;
  } | null;
}) {
  const [open, setOpen] = useState<CardId | null>(null);
  const toggle = (id: CardId) => () => setOpen((o) => (o === id ? null : id));
  // an agent that just handed its setup over: its card opens, once
  const [welcomed, setWelcomed] = useState(false);
  if (handoff?.arrived && !welcomed) {
    setWelcomed(true);
    // the limits are signed in the agent delegation account; the setup is taken in the agent's card
    setOpen(agent.read?.setup ? "agentAccount" : "agent");
  }
  // the account under the pointer or the focus: the band explains it, its controllers light up
  const [pointed, setPointed] = useState<AccountId | null>(null);
  // leaving is delayed: the band holds a control (the MultiVault's "Manage") the pointer has to reach
  const leaving = useRef<number | undefined>(undefined);
  const stay = () => window.clearTimeout(leaving.current);
  const leave = (clear: (current: AccountId | null) => AccountId | null) => {
    stay();
    leaving.current = window.setTimeout(
      () => setPointed(clear),
      POINT_GRACE_MS,
    );
  };
  useEffect(() => stay, []);
  const point = (id: AccountId) => (on: boolean) => {
    if (on) {
      stay();
      setPointed(id);
    } else leave((current) => (current === id ? null : current));
  };
  const pointBand = (on: boolean) => (on ? stay() : leave(() => null));

  // until both are read a card cannot say "not set up": it holds its place instead
  const loading = setup.status.kind === "loading" || security.isLoading;
  const read = setup.status.kind === "read" ? setup.status.setup : null;
  const state = read?.state ?? null;
  const ready = read?.ready ?? false;
  const recovery = security.data?.recovery;
  const manager =
    recovery && "manager" in recovery && recovery.kind !== "not-set-up"
      ? recovery.manager.address
      : null;
  // the agent's key among the signers is not a browser key (ADR 0105)
  const agentKey = agent.read?.setup?.agent ?? null;
  const isAgentKey = (address: Address) =>
    !!agentKey && isAddressEqual(address, agentKey);
  const allKeys = security.data?.keys ?? [];
  const agentSigns = allKeys.some((k) => isAgentKey(k.address));
  const browserKeys = allKeys.filter((k) => !isAgentKey(k.address));
  const keyCount = browserKeys.length;
  const browserSecurity =
    agentSigns && security.data
      ? { ...security, data: { ...security.data, keys: browserKeys } }
      : security;
  const voices = given ? countPassedOn(given.voices, given.relays) : null;
  // what the wallet lets the voting account do on the MultiVault (ADR 0100)
  const permission: VaultPermission = !state
    ? null
    : state.depositApproved
      ? "deposit-only"
      : "none";
  // deployed, then its approval taken back: it exists, and its deposits are refused
  const approvalRemoved =
    !!state && state.votingAccountDeployed && !state.depositApproved;

  const browserState: CardState = !manager
    ? "not-set-up"
    : needsRecovery(security)
      ? "attention"
      : "live";
  const managerState: CardState =
    recovery?.kind === "taken-over"
      ? "attention"
      : manager
        ? "live"
        : "not-set-up";

  // the agent (ADR 0101): set up once a setup code is kept, live while an agent link is in force
  const agentRead = agent.read;
  const agentSetup = agentRead?.setup ?? null;
  const agentLinks = agentRead
    ? agentRead.links.filter((link) => isInForce(link, agentRead.now))
    : [];
  const agentBroken =
    !!agentRead &&
    !!agentSetup &&
    (!agentRead.isUpgraded ||
      (agentRead.state.deployed && !agentRead.state.isWalletOnly));
  // the first agent link to end: when the member has to sign limits again
  const agentDaysLeft =
    agentRead && agentLinks.length > 0
      ? Number(
          (agentLinks.reduce(
            (soonest, link) =>
              link.expiresAt < soonest ? link.expiresAt : soonest,
            agentLinks[0].expiresAt,
          ) -
            agentRead.now) /
            86_400n,
        )
      : null;
  // the agent delegation account (ADR 0101): live once created and owned by the wallet alone
  const agentAccountBroken =
    !!agentRead &&
    !!agentSetup &&
    agentRead.state.deployed &&
    !agentRead.state.isWalletOnly;
  const agentAccountState: CardState =
    !agentSetup || !agentRead?.state.deployed
      ? "not-set-up"
      : agentAccountBroken
        ? "attention"
        : "live";
  const agentState: CardState = !agentSetup
    ? "not-set-up"
    : agentBroken || agentLinks.length === 0
      ? "attention"
      : "live";

  const facts = {
    manager: !!manager,
    takenOver: recovery?.kind === "taken-over",
    keys: keyCount,
    agent: !!agentSetup,
    agentSigns,
  };
  const view = controlView(pointed, facts);
  const emphasis = (id: AccountId): CardEmphasis | undefined =>
    pointed === null
      ? undefined
      : pointed === id
        ? "focus"
        : view.related.includes(id)
          ? "related"
          : "dim";
  const lit = (id: AccountId) =>
    pointed !== null && (pointed === id || view.related.includes(id));

  const agentAccountShown = agentSetup && Boolean(agentRead);

  return (
    <div aria-label="Your accounts" role="group" className="space-y-0">
      <div className="grid gap-4 md:grid-cols-3">
        <AccountCard
          title={walletName}
          emphasis={emphasis("wallet")}
          onPoint={point("wallet")}
          account={wallet}
          subtitle={
            walletName === shortAddress(wallet)
              ? "No name on Intuition"
              : undefined
          }
          state="live"
          note="Your wallet (EOA): it owns your voting account and signs for your delegation account."
          open={open === "wallet"}
          onToggle={toggle("wallet")}
        >
          <ModalSection title="Details">
            <DetailList>
              <Detail label="Name">
                {walletName === shortAddress(wallet)
                  ? "No name on Intuition"
                  : walletName}
              </Detail>
              <Detail label="Address" mono>
                <Explorer address={wallet} />
              </Detail>
            </DetailList>
          </ModalSection>
        </AccountCard>

        <AccountCard
          title="Browser account"
          emphasis={emphasis("browser")}
          onPoint={point("browser")}
          account={state?.key ?? undefined}
          subtitle={
            browserState === "attention" ? "No key in this browser" : undefined
          }
          state={browserState}
          loading={loading}
          noteInModal={browserState !== "attention"}
          note={
            browserState === "attention"
              ? "No working key in this browser: add it to vote and delegate from here."
              : "The keys that sign for your delegation account without a wallet popup, one per browser."
          }
          figures={
            manager && (
              <>
                <Figure
                  value={keyCount}
                  label={keyCount === 1 ? "key" : "keys"}
                />
                <Figure
                  value={state ? fmtTrust(state.keyFloat) : "–"}
                  label="this key’s gas"
                />
              </>
            )
          }
          open={open === "browser"}
          onToggle={toggle("browser")}
        >
          {manager && (
            <BrowserKeys security={browserSecurity}>
              <ModalSection title="Details">
                <DetailList>
                  <Detail label="This browser’s key" mono>
                    {state?.key ? (
                      <span title={state.key}>{shortAddress(state.key)}</span>
                    ) : (
                      "None"
                    )}
                  </Detail>
                  <Detail label="Its gas" mono>
                    {state ? fmtTrust(state.keyFloat) : "–"}
                  </Detail>
                  <Detail label="Keys" mono>
                    {keyCount}
                  </Detail>
                </DetailList>
              </ModalSection>
              {state?.key && (
                <ModalSection title="Top up">
                  <AmountForm
                    id="key-topup"
                    label={`Key gas (${CURRENCY_SYMBOL})`}
                    defaultAmount={DEFAULT_FLOAT}
                    cta="Top up key"
                    success="Key topped up."
                    action={async (wei) => {
                      await setup.topUpKey(wei);
                    }}
                  />
                </ModalSection>
              )}
            </BrowserKeys>
          )}
        </AccountCard>

        <AccountCard
          title="Agent"
          emphasis={emphasis("agent")}
          onPoint={point("agent")}
          account={agentSetup?.agent}
          state={agentState}
          loading={agent.isLoading}
          note={
            !agentSetup
              ? "An agent that acts as your wallet on Intuition, inside limits you set."
              : agentBroken
                ? "Your agent cannot act safely: open it to see why."
                : agentLinks.length === 0
                  ? "Your agent has no limits in force: set them in its agent delegation account."
                  : "Your agent acts as your wallet on Intuition, inside the limits you signed."
          }
          noteInModal={!agentBroken}
          figures={
            agentSetup && (
              <>
                <Figure
                  value={agentRead?.key ? fmtTrust(agentRead.key.balance) : "–"}
                  label="for its gas"
                />
                <Figure
                  value={agentRead?.key?.transactions ?? "–"}
                  label={
                    agentRead?.key?.transactions === 1
                      ? "transaction"
                      : "transactions"
                  }
                />
              </>
            )
          }
          open={open === "agent"}
          onToggle={toggle("agent")}
          action={
            agentSetup ? undefined : (
              <Button
                aria-haspopup="dialog"
                aria-label="Add an agent"
                variant="outline"
                size="xs"
                onClick={toggle("agent")}
              >
                Add
              </Button>
            )
          }
        >
          <AgentSettings agent={agent} wallet={wallet} handoff={handoff} />
        </AccountCard>
      </div>

      <div className="hidden grid-cols-3 md:grid" aria-hidden>
        <Wire lit={lit("wallet")} />
        <Wire lit={lit("browser")} />
        <Wire lit={lit("agent")} dashed={!agentSetup} />
      </div>
      <ControlBand
        view={view}
        onPoint={pointBand}
        aside={
          pointed === "voting" && !loading && state?.votingAccountDeployed ? (
            <MultiVaultCard
              permission={permission}
              onManage={() => setOpen("multivault")}
            />
          ) : undefined
        }
      />
      <MultiVaultPermissionDialog
        open={open === "multivault"}
        onClose={() => setOpen(null)}
        permission={permission}
        votingAccount={state?.votingAccount}
        setAllowed={setup.setDepositApproval}
      />
      <div className="flex flex-col">
        <div className="hidden grid-cols-3 md:grid" aria-hidden>
          <Wire lit={lit("voting")} />
          <Wire lit={lit("manager")} />
          {agentAccountShown && <Wire lit={lit("agentAccount")} />}
        </div>

        <div className="relative grid flex-1 items-stretch gap-4 md:grid-cols-3">
          <AccountCard
            id={VOTING_ACCOUNT_ID}
            title="Voting account"
            emphasis={emphasis("voting")}
            onPoint={point("voting")}
            account={state?.votingAccount}
            state={
              approvalRemoved || (ready && budget?.low)
                ? "attention"
                : ready
                  ? "live"
                  : "not-set-up"
            }
            loading={loading}
            note={
              approvalRemoved && !loading
                ? "Your wallet no longer lets it deposit on the MultiVault: your delegates cannot vote for you. Allow deposits again under “MultiVault permission”."
                : !ready && !loading
                  ? "Not set up yet: the setup above creates it. It will hold the TRUST your delegates vote with."
                  : budget?.low
                    ? `Covers fewer than ${LOW_BALANCE_CASTS.toString()} casts at ${fmtTrust(budget.totalPerQuest)} per quest: top it up so your delegates keep voting for you.`
                    : "Holds the TRUST your votes and your delegates’ votes use. Every vote lands on your wallet."
            }
            figures={
              ready &&
              state && (
                <>
                  <Figure
                    value={fmtTrust(state.budget)}
                    label="budget"
                    tone={budget?.low ? "warn" : undefined}
                  />
                  <Figure
                    value={
                      budget?.casts != null ? budget.casts.toString() : "–"
                    }
                    label={
                      budget?.casts != null
                        ? `casts at ${fmtTrust(budget.totalPerQuest)}`
                        : "no delegates yet"
                    }
                  />
                </>
              )
            }
            open={open === "voting"}
            onToggle={toggle("voting")}
          >
            {ready && state && (
              <>
                <ModalSection title="Details">
                  <DetailList>
                    <Detail label="Address" mono>
                      <Explorer address={state.votingAccount} />
                    </Detail>
                    <Detail label="Budget" mono>
                      {fmtTrust(state.budget)}
                    </Detail>
                    {budget && (
                      <Detail label="Per quest, all delegates" mono>
                        {fmtTrust(budget.totalPerQuest)}
                      </Detail>
                    )}
                    <Detail label="Casts left" mono={budget?.casts != null}>
                      {budget?.casts != null
                        ? budget.casts.toString()
                        : "No delegates yet"}
                    </Detail>
                  </DetailList>
                </ModalSection>
                <ModalSection title="MultiVault permission">
                  <p className="text-sm text-muted">
                    {permission === "none"
                      ? "Your wallet does not let this account deposit on the MultiVault."
                      : "Your wallet lets this account deposit on the MultiVault in its name, never withdraw."}
                  </p>
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => setOpen("multivault")}
                  >
                    Manage the permission <ArrowRight aria-hidden />
                  </Button>
                </ModalSection>
                <ModalSection title="Top up">
                  <p className="text-sm text-muted">One wallet popup.</p>
                  <AmountForm
                    id="va-topup"
                    label={`Add ${CURRENCY_SYMBOL}`}
                    defaultAmount=""
                    cta="Top up"
                    success="Voting account topped up."
                    action={setup.fundBudget}
                  />
                </ModalSection>
                {state.budget > 0n && (
                  <ModalSection title="Withdraw">
                    <p className="text-sm text-muted">
                      Two wallet popups: a signature for the voting account,
                      then the transaction that runs it.
                    </p>
                    <AmountForm
                      id="va-withdraw"
                      label={`Withdraw ${CURRENCY_SYMBOL}`}
                      defaultAmount={formatEther(state.budget)}
                      cta="Withdraw"
                      success="Withdrawn to your wallet."
                      action={setup.withdraw}
                    />
                  </ModalSection>
                )}
              </>
            )}
          </AccountCard>

          {/* over the gap between the two cards, only while one of them is pointed */}
          <span
            aria-hidden
            className={`bg-background pointer-events-none absolute top-1/2 left-[calc(100%/3-0.167rem)] z-10 hidden -translate-x-1/2 -translate-y-1/2 rounded-full border px-2 py-0.5 text-xs whitespace-nowrap transition-opacity md:inline ${view.link ? "border-primary/40 text-primary" : "border-line text-muted"} ${pointed === "voting" || pointed === "manager" ? "opacity-100" : "opacity-0"}`}
          >
            delegate ▶
          </span>
          <span className="text-center text-xs text-muted md:sr-only">
            The voting account delegates to the delegation account through your
            manager link.
          </span>

          <AccountCard
            title="Delegation account"
            emphasis={emphasis("manager")}
            onPoint={point("manager")}
            badge={manager ? `Multisig ${policyOf(facts)}` : undefined}
            account={manager ?? undefined}
            state={managerState}
            loading={loading}
            note={
              managerState === "attention"
                ? "Your wallet no longer signs for this delegation account: a browser key removed it. Revoke everything, then set up again."
                : "Signs your delegations and relays, and casts your own votes, under the link from your voting account."
            }
            figures={
              manager &&
              given &&
              voices && (
                <>
                  <Figure
                    value={given.delegations}
                    label={
                      given.delegations === 1
                        ? "delegation given"
                        : "delegations given"
                    }
                  />
                  <Figure
                    value={given.voices.length}
                    label={
                      given.voices.length === 1
                        ? "voice carried"
                        : "voices carried"
                    }
                  />
                </>
              )
            }
            summary={
              manager && voices && given && given.voices.length > 0 ? (
                <>
                  <span className="font-mono">{voices.passedOn}</span> passed on
                  · <span className="font-mono">{voices.kept}</span> you cast
                  yourself
                </>
              ) : undefined
            }
            open={open === "manager"}
            onToggle={toggle("manager")}
          >
            {manager && (
              <>
                <ModalSection title="Details">
                  <DetailList>
                    <Detail label="Address" mono>
                      <Explorer address={manager} />
                    </Detail>
                    <Detail label="Signers">
                      {facts.takenOver ? "" : "your wallet · "}
                      <span className="font-mono">{keyCount}</span> browser{" "}
                      {keyCount === 1 ? "key" : "keys"}
                      {agentSigns ? " · your agent" : ""}
                    </Detail>
                    {/* the delegation account is a MultiSigDeleGator of threshold 1: any one signer suffices (ADR 0032) */}
                    <Detail label="Policy">
                      Multisig,{" "}
                      <span className="font-mono">{policyOf(facts)}</span>: one
                      signature is enough, from any signer.
                    </Detail>
                  </DetailList>
                </ModalSection>
                {agentKey && !facts.takenOver && (
                  <ModalSection title="Your agent">
                    {agentSigns ? (
                      <>
                        <p className="max-w-prose text-sm leading-relaxed text-contrast">
                          Your agent signs for this account: it can relay the
                          voices you carry, give and revoke delegations, and
                          cast votes.
                        </p>
                        <Confirmed
                          label="Remove my agent as a signer"
                          confirmLabel="Yes, remove my agent"
                          explanation="What your agent signed for this account stops counting: delegations and relays it signed need a new signature. Your wallet signs, this browser sends."
                          action={() => security.declareLost([agentKey])}
                        />
                      </>
                    ) : (
                      <Confirmed
                        label="Add my agent as a signer"
                        confirmLabel="Yes, add my agent"
                        explanation="Lets your agent relay the voices you carry, give and revoke delegations, and cast votes, without you. A signer can do everything this account can: spend your whole voting budget as votes, sign delegations to anyone, and add or remove signers. Add only an agent you run yourself. It cannot withdraw: every vote lands on your wallet, and your wallet can revoke everything at any time. Your wallet signs, this browser sends."
                        action={() => security.addAgent(agentKey)}
                      />
                    )}
                  </ModalSection>
                )}
                <ModalSection title="Go to">
                  {/* each has its own tab: the modal closes as the page goes there */}
                  <div className="flex flex-wrap gap-2">
                    <Link
                      to="?tab=delegates#my-delegates-title"
                      className={buttonVariants({
                        variant: "outline",
                        size: "xs",
                      })}
                      onClick={() => setOpen(null)}
                    >
                      My delegates <ArrowRight aria-hidden />
                    </Link>
                    <Link
                      to="?tab=voices#voices-title"
                      className={buttonVariants({
                        variant: "outline",
                        size: "xs",
                      })}
                      onClick={() => setOpen(null)}
                    >
                      Voices I carry <ArrowRight aria-hidden />
                    </Link>
                  </div>
                </ModalSection>
                <RevokeEverything security={security} />
              </>
            )}
          </AccountCard>

          {/* the account between the wallet and its agent: shown once an agent is set up */}
          {agentAccountShown && agentRead && (
            <AccountCard
              title="Agent delegation account"
              emphasis={emphasis("agentAccount")}
              onPoint={point("agentAccount")}
              badge="Smart account"
              account={agentRead.account.address}
              state={agentAccountState}
              loading={agent.isLoading}
              note={
                agentAccountBroken
                  ? "Someone else than your wallet can sign for it: open it to see what to do."
                  : !agentRead.state.deployed
                    ? "Not created yet: signing your agent’s first limits creates it."
                    : agentLinks.length === 0
                      ? "No limits in force: set them here for your agent to act."
                      : "Only your wallet owns it. It gives your agent its limits, under the ceilings you signed."
              }
              noteInModal={!agentAccountBroken}
              figures={
                <>
                  <Figure
                    value={agentLinks.length}
                    label={
                      agentLinks.length === 1
                        ? "limit in force"
                        : "limits in force"
                    }
                    tone={agentLinks.length === 0 ? "warn" : undefined}
                  />
                  <Figure
                    value={agentDaysLeft ?? "–"}
                    label={agentDaysLeft === 1 ? "day left" : "days left"}
                  />
                </>
              }
              summary={
                agentLinks.length > 0
                  ? agentLinks
                      .map((link) => SCOPE_LABEL[link.scope])
                      .join(" · ")
                  : undefined
              }
              open={open === "agentAccount"}
              onToggle={toggle("agentAccount")}
            >
              <AgentDelegationAccountSettings
                agent={agent}
                read={agentRead}
                handoff={handoff}
              />
            </AccountCard>
          )}
        </div>
      </div>
    </div>
  );
}
