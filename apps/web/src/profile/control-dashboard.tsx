import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";

import { LOW_BALANCE_CASTS } from "@intuition-box/core/delegation/delegate-split";
import { countPassedOn } from "@intuition-box/core/delegation/voices-passed-on";
import {
  Detail,
  DetailList,
  ModalSection,
} from "@intuition-box/ui/modal-layout";
import { NoValue } from "@intuition-box/ui/no-value";
import { Button, buttonVariants } from "@waveso/ui/button";
import { ArrowRight } from "lucide-react";
import { formatEther, type Address, type Hex } from "viem";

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
import { ControlBand, Wire } from "./control-band";
import { controlView, policyOf, type AccountId } from "./control-view";
import {
  MultiVaultCard,
  MultiVaultPermissionDialog,
  type VaultPermission,
} from "./multivault-permission";

/** The voting account card's element id: the header's low-balance badge links here. */
export const VOTING_ACCOUNT_ID = "voting-account";

type CardId = "wallet" | "browser" | "voting" | "manager" | "multivault";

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
  given,
}: {
  wallet: Address;
  walletName: string;
  setup: ReturnType<typeof useAccountSetup>;
  budget: DelegationBudget | null;
  security: ReturnType<typeof useManagerSecurity>;
  /** The delegations the wallet gave, the voices it carries and its live relays; null until read. */
  given: {
    delegations: number;
    voices: ReadonlyArray<{ hash: Hex }>;
    relays: ReadonlyArray<{ parent: Hex }>;
  } | null;
}) {
  const [open, setOpen] = useState<CardId | null>(null);
  const toggle = (id: CardId) => () => setOpen((o) => (o === id ? null : id));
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
  const keyCount = security.data?.keys.length ?? 0;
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

  const facts = {
    manager: !!manager,
    takenOver: recovery?.kind === "taken-over",
    keys: keyCount,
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

  return (
    // the cards go side by side when this column is wide enough, not the
    // screen, since the sidebar takes part of the screen (the band follows too)
    <div
      aria-label="Your accounts"
      role="group"
      className="@container/accounts"
    >
      <div className="grid gap-4 @3xl/accounts:grid-cols-3">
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
                  value={state ? fmtTrust(state.keyFloat) : <NoValue />}
                  label="this key’s gas"
                />
              </>
            )
          }
          open={open === "browser"}
          onToggle={toggle("browser")}
        >
          {manager && (
            <BrowserKeys security={security}>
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
                    {state ? fmtTrust(state.keyFloat) : <NoValue />}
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
          title="Agent account"
          emphasis={emphasis("agent")}
          onPoint={point("agent")}
          subtitle="Coming soon"
          subtitleId="agent-coming-soon"
          state="coming-soon"
          note="An agent that votes and delegates for you, under the rules you set."
          action={
            <Button
              title="Coming soon"
              aria-describedby="agent-coming-soon"
              variant="outline"
              size="xs"
              disabled
              focusableWhenDisabled
            >
              Add
            </Button>
          }
        />
      </div>

      <div className="hidden grid-cols-3 @3xl/accounts:grid" aria-hidden>
        <Wire lit={lit("wallet")} />
        <Wire lit={lit("browser")} />
        <Wire lit={lit("agent")} dashed />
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
      <div className="hidden grid-cols-2 @3xl/accounts:grid" aria-hidden>
        <Wire lit={lit("voting")} />
        <Wire lit={lit("manager")} />
      </div>

      <div className="grid items-stretch gap-4 @3xl/accounts:grid-cols-[1fr_auto_1fr]">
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
                    budget?.casts != null ? (
                      budget.casts.toString()
                    ) : (
                      <NoValue />
                    )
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
                    Two wallet popups: a signature for the voting account, then
                    the transaction that runs it.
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

        <div
          className={`flex items-center justify-center text-xs motion-color ${view.link ? "text-primary" : "text-muted"}`}
        >
          <span aria-hidden className="hidden @3xl/accounts:inline">
            ── delegate ──▶
          </span>
          <span className="@3xl/accounts:sr-only">
            The voting account delegates to the delegation account through your
            manager link.
          </span>
        </div>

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
                <span className="font-mono">{voices.passedOn}</span> passed on ·{" "}
                <span className="font-mono">{voices.kept}</span> you cast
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
                  </Detail>
                  {/* the delegation account is a MultiSigDeleGator of threshold 1: any one signer suffices (ADR 0032) */}
                  <Detail label="Policy">
                    Multisig,{" "}
                    <span className="font-mono">{policyOf(facts)}</span>: one
                    signature is enough, from any signer.
                  </Detail>
                </DetailList>
              </ModalSection>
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
      </div>
    </div>
  );
}
