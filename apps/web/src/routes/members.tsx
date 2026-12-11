import { Link } from "react-router";

import { INTUITION } from "@intuition-box/core/intuition/network";
import {
  MEMBER_ORGS,
  MEMBER_PREDICATES,
} from "@intuition-box/core/quests/constants";
import { Triple } from "@intuition-box/ui/triple";
import { buttonVariants } from "@waveso/ui/button";
import { getAddress, isAddress } from "viem";

import { shortAddress } from "@/components/account";
import { useComposerHref } from "@/components/use-composer-href";
import { DelegateCard } from "@/delegation/delegate-card";
import { getUser } from "@/lib/auth.server";
import { QUEST_ADMINS } from "@/lib/constants";
import { useMembershipClaims } from "@/members/members";
import { usePeople } from "@/members/use-people";
import { useQuestMembers } from "@/quests/standings";
import { StakeDistribution } from "@/voting/stake-distribution";

import type { Route } from "./+types/members";

export async function loader({ request }: Route.LoaderArgs) {
  const user = await getUser(request);
  return { userAddress: user?.wallet?.address ?? undefined };
}

const short = shortAddress;

/**
 * Intuition.box members: who is approved (an approver backs the claim with a
 * FOR stake), and the open vote where anyone signals who should be a member.
 */
export default function Members({ loaderData }: Route.ComponentProps) {
  const { userAddress } = loaderData;
  const { members, isLoading: loadingMembers } = useQuestMembers();
  const claims = useMembershipClaims(userAddress);

  // Display name per address: the account atom's label (ENS when known)
  const names = new Map<string, string>();
  for (const t of claims.data?.triples ?? []) {
    const data = t.subject?.data;
    if (data && isAddress(data))
      names.set(getAddress(data), t.subject?.label ?? data);
  }
  // each member is the onboarding's delegate card (ADR 0084)
  const people = usePeople(members);
  const nominateHref = useComposerHref("member");

  return (
    <div className="w-full py-6">
      <h1 className="text-3xl font-semibold tracking-tight text-contrast">
        Intuition.box members
      </h1>
      <p className="mt-2 max-w-prose text-base leading-relaxed text-muted">
        Members pick the quest winners: each member’s vote counts once, whatever
        they stake. Anyone can say who should be a member.
      </p>

      <aside className="mt-6 rounded-lg border border-warning/25 bg-warning/5 p-4 text-sm leading-relaxed text-muted sm:p-5">
        <p className="font-medium text-warning">Interim rule</p>
        <p className="mt-1 max-w-2xl">
          Until we agree on clear membership rules, a small group of long-term
          contributors chooses the Intuition.box members. A member is approved
          when one of them stakes FOR on the claim{" "}
          <Triple
            subject="account"
            predicate={MEMBER_PREDICATES[0]}
            object={MEMBER_ORGS[0]}
            subjectIsKind
          />
          . Everyone else’s FOR and AGAINST stakes don’t approve anyone on their
          own, but they show the group who the community wants.
        </p>
        <p className="mt-2 text-muted">
          Approvers ({QUEST_ADMINS.length}):{" "}
          {QUEST_ADMINS.map((a, i) => (
            <span key={a}>
              {i > 0 && ", "}
              <AddressLink address={a} />
            </span>
          ))}
        </p>
      </aside>

      <section className="mt-10">
        <h2 className="text-xl font-semibold text-contrast">
          Approved members
          {!loadingMembers && (
            <span className="text-subtle"> · {members.length}</span>
          )}
        </h2>
        {loadingMembers ? (
          <p className="mt-4 text-muted">Loading members…</p>
        ) : members.length === 0 ? (
          <p className="mt-4 rounded-lg border border-dashed border-edge px-5 py-8 text-center text-muted">
            No approved members yet.
          </p>
        ) : (
          <ul
            aria-label="Approved members"
            className="mt-4 grid grid-flow-dense items-start gap-3 @2xl:grid-cols-2"
          >
            {members.map((a) => (
              <DelegateCard
                key={a}
                {...people.of(a)}
                memberCount={people.memberCount}
                badge="Approved"
                href={`${INTUITION.explorerUrl}/address/${a}`}
              />
            ))}
          </ul>
        )}
      </section>

      <section className="mt-12">
        <div className="flex flex-col gap-1">
          <h2 className="text-xl font-semibold text-contrast">
            Who should be a member?
          </h2>
          <p className="max-w-prose text-base leading-relaxed text-muted">
            Stake FOR the people you think should be members, AGAINST the ones
            who shouldn’t. Approved or not, every nominee is listed here.
          </p>
        </div>
        {/* opens the composer on a nomination, as the New button would */}
        <Link
          to={nominateHref}
          className={buttonVariants({ variant: "outline", className: "mt-4" })}
        >
          Nominate someone
        </Link>
        <div className="mt-4">
          {claims.isLoading ? (
            <p className="text-muted">Loading nominations…</p>
          ) : claims.error ? (
            <p className="text-danger">
              Nominations couldn’t be loaded. Refresh the page.
            </p>
          ) : claims.data?.triples.length ? (
            <StakeDistribution
              triplesData={claims.data}
              userAddress={userAddress}
              claimHint={{
                noun: "account",
                stakes:
                  "Staking FOR says this person should be a member, AGAINST says they shouldn’t.",
              }}
            />
          ) : (
            <p className="text-muted">No nominations yet.</p>
          )}
        </div>
      </section>
    </div>
  );
}

function AddressLink({
  address,
  className = "",
}: {
  address: string;
  className?: string;
}) {
  const a = isAddress(address) ? getAddress(address) : address;
  return (
    <a
      href={`${INTUITION.explorerUrl}/address/${a}`}
      target="_blank"
      rel="noreferrer"
      className={`font-mono text-muted hover:text-contrast hover:underline ${className}`}
      title={a}
    >
      {short(a)}
    </a>
  );
}
