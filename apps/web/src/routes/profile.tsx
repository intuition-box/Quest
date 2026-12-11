import { useCallback, useEffect } from "react";
import { Link, useLocation, useSearchParams } from "react-router";

import type { Hex } from "viem";

import { ActivityFeed } from "@/activity/activity-feed";
import { shortAddress } from "@/components/account";
import { AccountSetup } from "@/delegation/account-setup";
import { MyDelegates } from "@/delegation/my-delegates";
import { useAccountSetup } from "@/delegation/use-account-setup";
import { useCarriedVoices } from "@/delegation/use-carried-voices";
import { useDelegationBudget } from "@/delegation/use-delegation-budget";
import { useManagerSecurity } from "@/delegation/use-manager-security";
import { useMyDelegations } from "@/delegation/use-my-delegations";
import { VoicesICarry } from "@/delegation/voices-i-carry";
import { useCurveId } from "@/intuition/multivault";
import { useAuth } from "@/lib/use-auth";
import { useAccountNames } from "@/members/use-account-names";
import { ControlDashboard } from "@/profile/control-dashboard";
import {
  profileTabOf,
  profileTabOfHash,
  type ProfileTab,
} from "@/profile/profile-tab";
import { ProfilePanel, ProfileTabs } from "@/profile/profile-tabs";
import { useAgentAccount } from "@/profile/use-agent-account";
import { useAgentHandoff } from "@/profile/use-agent-handoff";
import { useQuestMembers } from "@/quests/standings";
import { useQuests } from "@/quests/use-quests";

/**
 * The profile page (spec/plan/profile.md, ADR 0015): everything a wallet
 * manages, apart from its personal vote, in four tabs (ADR 0096). Accounts:
 * the setup while it is not done, then its accounts as cards with who
 * controls what (ADR 0080). My delegates. Voices I carry. History: what it
 * did. The tab is in the address (`?tab=`), so a
 * link can open one.
 */
export default function Profile() {
  const { address, authenticated, ready, login } = useAuth();
  const [params, setParams] = useSearchParams();
  const { hash } = useLocation();
  const tab = profileTabOf(params.get("tab"));
  const selectTab = useCallback(
    (next: ProfileTab) =>
      setParams(next === "accounts" ? {} : { tab: next }, {
        replace: true,
        preventScrollReset: true,
      }),
    [setParams],
  );
  // a link written before the tabs names only the element: open the tab that holds it
  const hashTab = params.has("tab") ? null : profileTabOfHash(hash);
  useEffect(() => {
    if (hashTab)
      setParams({ tab: hashTab }, { replace: true, preventScrollReset: true });
  }, [hashTab, setParams]);

  const setup = useAccountSetup();
  const delegations = useMyDelegations();
  const carried = useCarriedVoices();
  const budget = useDelegationBudget();
  const security = useManagerSecurity();
  const agent = useAgentAccount();
  const handoff = useAgentHandoff(agent, address);
  const { nameOf } = useAccountNames([address]);
  const { quests } = useQuests();
  const { members } = useQuestMembers();
  const curveId = useCurveId();

  // stable while the member list is: the delegates form derives counts from it
  const isMember = useCallback(
    (a: string) => members.some((m) => m.toLowerCase() === a.toLowerCase()),
    [members],
  );
  const openQuests = quests
    .filter((q) => q.status === "upcoming" || q.status === "ongoing")
    .map((q) => ({ id: q.id, title: q.title }));
  const domainLabel = (id: Hex) =>
    delegations.collectionId &&
    id.toLowerCase() === delegations.collectionId.toLowerCase()
      ? "Every quest"
      : (quests.find((q) => q.id.toLowerCase() === id.toLowerCase())?.title ??
        shortAddress(id));
  const funded = setup.status.kind === "read" && setup.status.setup.ready;
  // the setup panel waits for both reads: shown on one alone, it flashes for a wallet already set up
  const reading = setup.status.kind === "loading" || security.isLoading;

  return (
    <div className="w-full py-6">
      <h1 className="text-3xl font-semibold tracking-tight text-contrast">
        Profile
      </h1>
      <p className="mt-2 max-w-prose text-base leading-relaxed text-muted">
        Your accounts and who controls them, the people who vote for you when
        you don’t, the voices others gave you, and your history. Your own vote
        stays on each quest’s Vote page.
      </p>

      {/* a wallet known from the last visit is shown while it reconnects, not asked to connect again */}
      {!address || (ready && !authenticated) ? (
        <div className="mt-8 rounded-lg border border-dashed border-edge px-5 py-8 text-center text-muted">
          <p>
            Connect your wallet to see your voting account and your delegates.
          </p>
          <button
            type="button"
            onClick={login}
            className="mt-3 text-sm text-primary hover:text-primary/80 focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:outline-hidden"
          >
            Connect wallet
          </button>
        </div>
      ) : !delegations.collectionId ? (
        <p role="status" className="mt-8 text-sm text-muted">
          Delegation is not available on this network yet: its QuestVoteEnforcer
          is not deployed here.
        </p>
      ) : (
        <div className="mt-8">
          <ProfileTabs active={tab} onSelect={selectTab}>
            <ProfilePanel tab="accounts">
              <div className="space-y-6">
                {!reading && <AccountSetup hook={setup} security={security} />}
                <ControlDashboard
                  wallet={address}
                  walletName={nameOf(address)}
                  setup={setup}
                  budget={budget}
                  security={security}
                  agent={agent}
                  handoff={handoff}
                  given={
                    delegations.data?.kind === "found"
                      ? {
                          delegations: delegations.data.delegations.length,
                          voices: delegations.data.voices,
                          relays: delegations.data.relays,
                        }
                      : null
                  }
                />
              </div>
            </ProfilePanel>
            <ProfilePanel tab="delegates">
              <section aria-labelledby="my-delegates-title">
                <h2
                  id="my-delegates-title"
                  className="text-xl font-semibold text-contrast"
                >
                  My delegates
                </h2>
                <p className="mt-1 mb-4 max-w-prose text-base leading-relaxed text-muted">
                  From three days into a quest until its last day, each delegate
                  votes for you with their own split, up to their cap, from your
                  voting account. Your own vote always has the last word: you
                  can change or withdraw what they cast.{" "}
                  <Link
                    to="/app/onboarding"
                    className="text-primary underline-offset-4 hover:underline"
                  >
                    How delegation works
                  </Link>
                </p>
                {delegations.error ? (
                  <p role="alert" className="text-sm text-danger">
                    Your delegates couldn’t be read:{" "}
                    {
                      (delegations.error instanceof Error
                        ? delegations.error.message
                        : String(delegations.error)
                      ).split("\n")[0]
                    }
                  </p>
                ) : (
                  <MyDelegates
                    hook={delegations}
                    funded={funded}
                    quests={openQuests}
                    isMember={isMember}
                    memberCount={members.length}
                    signalSource={{ quests, curveId }}
                  />
                )}
              </section>
            </ProfilePanel>
            <ProfilePanel tab="voices">
              <section aria-labelledby="voices-title">
                <h2
                  id="voices-title"
                  className="mb-4 text-xl font-semibold text-contrast"
                >
                  Voices I carry
                </h2>
                <VoicesICarry
                  hook={carried}
                  domainLabel={domainLabel}
                  passOnPlan={delegations.passOnPlan}
                  passOn={delegations.passOn}
                  publisher={!!delegations.publisher}
                />
              </section>
            </ProfilePanel>
            <ProfilePanel tab="history">
              <section className="rounded-lg border border-edge bg-surface p-5 md:p-6">
                <ActivityFeed
                  title="History"
                  account={address}
                  compact
                  limit={50}
                />
              </section>
            </ProfilePanel>
          </ProfileTabs>
        </div>
      )}
    </div>
  );
}
