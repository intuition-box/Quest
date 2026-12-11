import { useState, type FormEvent } from "react";

import {
  MEMBER_ORGS,
  MEMBER_PREDICATES,
} from "@intuition-box/core/quests/constants";
import { Triple } from "@intuition-box/ui/triple";
import { useQueryClient } from "@tanstack/react-query";
import { Input } from "@waveso/ui/input";
import { formatEther, getAddress, isAddress, parseEther } from "viem";

import { shortAddress, type AccountStatus } from "@/components/account";
import { AccountPicker } from "@/components/account-picker";
import { Field, SubmitButton, TxError } from "@/components/forms";
import { useTxAction } from "@/components/use-tx-action";
import { refreshAfterTx } from "@/intuition/indexer";
import { useProtocolConfig } from "@/intuition/multivault";
import { CURRENCY_SYMBOL } from "@/lib/constants";
import { useAuth } from "@/lib/use-auth";
import { useMembershipClaims, useNominate } from "@/members/members";
import { useQuestMembers } from "@/quests/standings";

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

/**
 * Nominate someone: publishes (account, is member of, intuition.box) and
 * stakes FOR on it, in one transaction. Shown in the composer.
 */
export function NominateForm() {
  const nominate = useNominate();
  const queryClient = useQueryClient();
  const { data: config } = useProtocolConfig();
  const { state, run, authenticated } = useTxAction();
  const { address: userAddress } = useAuth();
  const { members } = useQuestMembers();
  const claims = useMembershipClaims(userAddress);
  const [address, setAddress] = useState("");
  const [amount, setAmount] = useState("0.01");
  const [done, setDone] = useState<{
    address: string;
    created: boolean;
    stake: bigint;
  } | null>(null);
  const [syncing, setSyncing] = useState(false);

  // who the picker marks: a member, or someone already nominated
  const nominated = new Set<string>();
  for (const t of claims.data?.triples ?? []) {
    const data = t.subject?.data;
    if (data && isAddress(data)) nominated.add(getAddress(data));
  }
  const statusOf = (a: string): AccountStatus =>
    members.includes(a as `0x${string}`) // a checksummed address from the picker
      ? "member"
      : nominated.has(a)
        ? "nominated"
        : undefined;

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
    <form onSubmit={onSubmit} className="space-y-5">
      <p className="text-sm leading-relaxed text-muted">
        Publishes{" "}
        <Triple
          subject="account"
          predicate={MEMBER_PREDICATES[0]}
          object={MEMBER_ORGS[0]}
          subjectIsKind
        />{" "}
        and stakes FOR on it, in one transaction. It doesn’t make them a member:
        an approver still has to back it. If they’re already nominated, your
        stake is added to the claim.
      </p>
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
          {shortAddress(done.address)} with {fmt(done.stake)} FOR.{" "}
          {syncing ? (
            <span className="text-muted">Updating the members page…</span>
          ) : (
            "The members page is up to date."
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
