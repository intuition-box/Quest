import { useState, type FormEvent } from "react";

import { INTUITION } from "@intuition-box/core/intuition/network";
import {
  MEMBER_ORGS,
  MEMBER_PREDICATES,
} from "@intuition-box/core/quests/constants";
import { useQueryClient } from "@tanstack/react-query";
import { Input } from "@waveso/ui/input";
import { formatEther, getAddress, isAddress, parseEther } from "viem";

import { shortAddress, type AccountStatus } from "@/components/account";
import { AccountPicker } from "@/components/account-picker";
import { Field, SubmitButton, TxError } from "@/components/forms";
import { useTxAction } from "@/components/use-tx-action";
import { DelegateCard } from "@/delegation/delegate-card";
import { refreshAfterTx } from "@/intuition/indexer";
import { useProtocolConfig } from "@/intuition/multivault";
import { getUser } from "@/lib/auth.server";
import { CURRENCY_SYMBOL, QUEST_ADMINS } from "@/lib/constants";
import { useMembershipClaims, useNominate } from "@/members/members";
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

  return (
    <div className="w-full py-6">
      <h1 className="text-3xl font-semibold tracking-tight text-contrast">
        Intuition.box members
      </h1>
      <p className="mt-2 max-w-prose text-base leading-relaxed text-muted">
        Members pick the quest winners: each member’s vote counts once, whatever
        they stake. Anyone can say who should be a member.
      </p>

      <aside className="mt-6 rounded-lg border border-warning/25 bg-amber-400/[0.05] p-4 text-sm leading-relaxed text-muted sm:p-5">
        <p className="font-medium text-warning">Interim rule</p>
        <p className="mt-1 max-w-2xl">
          Until we agree on clear membership rules, a small group of long-term
          contributors chooses the Intuition.box members. A member is approved
          when one of them stakes FOR on the claim{" "}
          <Code>
            account — {MEMBER_PREDICATES[0]} — {MEMBER_ORGS[0]}
          </Code>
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
            className="mt-4 grid grid-flow-dense items-start gap-3 xl:grid-cols-2"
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

      <section className="mt-12">
        <Nominate
          statusOf={(a) =>
            members.includes(a as `0x${string}`)
              ? "member"
              : names.has(a)
                ? "nominated"
                : undefined
          }
        />
      </section>
    </div>
  );
}

/** Parses a TRUST amount; null when invalid. */
const toWei = (v: string) => {
  try {
    return v.trim() ? parseEther(v.trim()) : null;
  } catch {
    return null;
  }
};
const fmt = (wei: bigint) =>
  `${Number(formatEther(wei)).toLocaleString(undefined, { maximumFractionDigits: 6 })} ${CURRENCY_SYMBOL}`;

function Nominate({
  statusOf,
}: {
  statusOf: (address: string) => AccountStatus;
}) {
  const nominate = useNominate();
  const queryClient = useQueryClient();
  const { data: config } = useProtocolConfig();
  const { state, run, authenticated } = useTxAction();
  const [address, setAddress] = useState("");
  const [amount, setAmount] = useState("0.01");
  const [done, setDone] = useState<{
    address: string;
    created: boolean;
    stake: bigint;
  } | null>(null);
  const [syncing, setSyncing] = useState(false);

  const trimmed = address.trim();
  const addressError =
    trimmed && !isAddress(trimmed)
      ? "Enter a wallet address: 0x followed by 40 characters."
      : "";
  const stake = toWei(amount);
  const minDeposit = config?.minDeposit ?? 0n;
  const stakeError =
    stake === null
      ? "Enter an amount."
      : stake < minDeposit
        ? `At least ${fmt(minDeposit)}.`
        : "";
  const valid = isAddress(trimmed) && !stakeError && stake !== null;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    void run(async () => {
      const res = await nominate(trimmed, stake!);
      setDone({
        address: getAddress(trimmed),
        created: res.created,
        stake: stake!,
      });
      setAddress("");
      setSyncing(true);
      try {
        await refreshAfterTx(queryClient, [res.hash]);
      } finally {
        setSyncing(false);
      }
    });
  };

  return (
    <form
      onSubmit={onSubmit}
      className="max-w-2xl space-y-4 rounded-lg border border-edge bg-surface p-5 md:p-6"
    >
      <div>
        <h2 className="text-xl font-semibold text-contrast">
          Nominate someone
        </h2>
        <p className="mt-1 text-base leading-relaxed text-muted">
          Publishes{" "}
          <Code>
            account — {MEMBER_PREDICATES[0]} — {MEMBER_ORGS[0]}
          </Code>{" "}
          and stakes FOR on it, in one transaction. It doesn’t make them a
          member: an approver still has to back it. If they’re already
          nominated, your stake is added to the claim.
        </p>
      </div>
      <Field
        id="nominee"
        label="Who"
        hint={
          addressError ||
          "Click to see people active in quests, or search any Intuition account."
        }
      >
        <AccountPicker
          id="nominee"
          value={address}
          onChange={(v) => {
            setAddress(v);
            setDone(null);
          }}
          statusOf={statusOf}
          invalid={!!addressError}
        />
      </Field>
      <Field
        id="nominee-stake"
        label={`Your FOR stake (${CURRENCY_SYMBOL})`}
        hint={
          stakeError ||
          "Deposited on the FOR side of the claim. You can withdraw it later."
        }
      >
        <Input
          id="nominee-stake"
          type="number"
          inputMode="decimal"
          min="0"
          step="any"
          className="max-w-48 tabular-nums"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          aria-invalid={!!stakeError}
        />
      </Field>
      {config && stake !== null && !stakeError && (
        <p className="text-sm text-muted">
          You pay{" "}
          <span className="text-contrast">
            {fmt(config.tripleCost + stake)}
          </span>{" "}
          if the claim is new (creation fee {fmt(config.tripleCost)} + stake),
          or {fmt(stake)} if it already exists. Creating their account atom
          first, when missing, adds {fmt(config.atomCost)} and one transaction.
        </p>
      )}
      {state.kind === "error" && <TxError message={state.message} />}
      {done && (
        <p className="text-sm text-primary">
          {done.created ? "Nominated" : "Staked on the nomination of"}{" "}
          {short(done.address)} with {fmt(done.stake)} FOR.{" "}
          {syncing ? (
            <span className="text-muted">Updating the list…</span>
          ) : (
            "The list above is up to date."
          )}
        </p>
      )}
      <SubmitButton
        busy={state.kind === "busy"}
        authenticated={authenticated}
        disabled={authenticated && !valid}
      >
        Nominate and stake
      </SubmitButton>
    </form>
  );
}

function Code({ children }: { children: React.ReactNode }) {
  return (
    <code className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[0.85em] whitespace-nowrap text-contrast">
      {children}
    </code>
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
