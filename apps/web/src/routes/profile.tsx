import { useCallback } from "react";
import { Link } from "react-router";

import type { Hex } from "viem";

import { ActivityFeed } from "@/activity/activity-feed";
import { shortAddress } from "@/components/account-picker";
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
import { useQuestMembers } from "@/quests/standings";
import { useQuests } from "@/quests/use-quests";

/**
 * The profile page (spec/plan/profile.md, ADR 0015): everything a wallet
 * manages, apart from its personal vote. On top, the setup while it is not
 * done, then its accounts as cards with who controls what (ADR 0080); below,
 * its delegates, the voices it carries and its history.
 */
export default function Profile() {
  const { address, authenticated, login } = useAuth();
  const setup = useAccountSetup();
  const delegations = useMyDelegations();
  const carried = useCarriedVoices();
  const budget = useDelegationBudget();
  const security = useManagerSecurity();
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

  return (
    <div className="w-full py-6">
      <h1 className="text-3xl font-semibold tracking-tight text-white">
        Profile
      </h1>
      <p className="mt-2 max-w-[64ch] text-[15px] leading-relaxed text-ib-text">
        Your accounts and who controls them, the people who vote for you when
        you don’t, the voices others gave you, and your history. Your own vote
        stays on each quest’s Vote page.
      </p>

      {!authenticated || !address ? (
        <div className="mt-8 rounded-xl border border-dashed border-white/10 px-5 py-8 text-center text-white/55">
          <p>
            Connect your wallet to see your voting account and your delegates.
          </p>
          <button
            type="button"
            onClick={login}
            className="mt-3 text-sm text-ib-brand hover:text-ib-brand/80 focus-visible:ring-2 focus-visible:ring-ib-brand/40 focus-visible:outline-hidden"
          >
            Connect wallet
          </button>
        </div>
      ) : !delegations.collectionId ? (
        <p role="status" className="mt-8 text-sm text-white/55">
          Delegation is not available on this network yet: its QuestVoteEnforcer
          is not deployed here.
        </p>
      ) : (
        <>
          <div className="mt-8 space-y-6">
            <AccountSetup hook={setup} security={security} />
            <ControlDashboard
              wallet={address}
              walletName={nameOf(address)}
              setup={setup}
              budget={budget}
              security={security}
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

          <section className="mt-10" aria-labelledby="my-delegates-title">
            <h2
              id="my-delegates-title"
              className="text-xl font-semibold text-white"
            >
              My delegates
            </h2>
            <p className="mt-1 mb-4 max-w-[70ch] text-[15px] leading-relaxed text-ib-text">
              From three days into a quest until its last day, each delegate
              votes for you with their own split, up to their cap, from your
              voting account. Your own vote always has the last word: you can
              change or withdraw what they cast.{" "}
              <Link
                to="/app/onboarding"
                className="text-ib-brand underline-offset-4 hover:underline"
              >
                How delegation works
              </Link>
            </p>
            {delegations.error ? (
              <p role="alert" className="text-sm text-ib-red">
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

          <section className="mt-10" aria-labelledby="voices-title">
            <h2
              id="voices-title"
              className="mb-4 text-xl font-semibold text-white"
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

          <section className="mt-10 rounded-2xl border border-white/10 bg-ib-card p-5 md:p-6">
            <ActivityFeed
              title="History"
              account={address}
              compact
              limit={50}
            />
          </section>
        </>
      )}
    </div>
  );
}
