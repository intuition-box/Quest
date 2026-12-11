import { useEffect, useMemo, useRef, useState } from "react";

import {
  isDelegated,
  signalAccount,
} from "@intuition-box/core/delegation/delegated-votes";
import { historySignalFilter } from "@intuition-box/core/delegation/redeemed-votes";
import {
  gqlRequest,
  gqlSubscribe,
} from "@intuition-box/core/intuition/graphql";
import {
  SUB_ACTIVITY_SIGNALS,
  SUB_ACTIVITY_TRIPLES,
  type ActivitySignal,
  type ActivitySignalsData,
  type ActivityTriple,
  type ActivityTriplesData,
  type ActivityVars,
} from "@intuition-box/core/intuition/queries";
import {
  BEST_OF,
  QUEST_COLLECTION,
} from "@intuition-box/core/quests/constants";
import { getAddress, isAddress } from "viem";

import { useRedeemedTxs } from "./use-redeemed-txs";

export type ActivityKind = "submitted" | "voted" | "withdrew" | "flipped";

export interface ActivityEvent {
  id: string;
  kind: ActivityKind;
  /** FOR / AGAINST for votes and withdrawals; the new side for a flip */
  side?: "for" | "against";
  /** flips only: the side that was withdrawn */
  fromSide?: "for" | "against";
  /** flips only: assets withdrawn from the old side (wei) */
  withdrawnAmount?: bigint;
  at: Date;
  txHash: string;
  account: { id: string; label: string; image: string | null };
  /** a deposit a delegate cast from the owner's voting account (ADR 0020): `account` is the owner */
  delegated: boolean;
  submission: { id: string; label: string; image: string | null };
  quest: { id: string; label: string };
  /** assets moved, in wei (initial stake for a submission) */
  amount: bigint;
}

export type FeedStatus = "connecting" | "live" | "polling" | "error";

const POLL_MS = 10_000;

/**
 * Claim filter: one quest's entries; or, app-wide, every entry to any quest
 * plus the quest proposals themselves.
 */
const submissionFilter = (questId?: string) =>
  questId
    ? {
        object_id: { _eq: questId },
        predicate: { label: { _eq: BEST_OF } },
      }
    : {
        predicate: { label: { _eq: BEST_OF } },
        _or: [
          { object: { label: { _eq: QUEST_COLLECTION } } },
          {
            object: {
              as_subject_triples: {
                predicate: { label: { _eq: BEST_OF } },
                object: { label: { _eq: QUEST_COLLECTION } },
              },
            },
          },
        ],
      };

const asQuery = (doc: string) => doc.replace(/^\s*subscription/, "query");

const accountOf = (a: ActivitySignal["account"]) =>
  a ?? {
    id: "0x0000000000000000000000000000000000000000",
    label: "",
    image: null,
  };

/**
 * Merge both feeds into one timeline. A submission's creation also emits a
 * deposit signal (the proposer's initial stake) in the same transaction: fold
 * it into the "submitted" event instead of listing it twice.
 */
function merge(
  signals: ActivitySignal[],
  triples: ActivityTriple[],
  limit: number,
): ActivityEvent[] {
  const created = new Map(
    triples.map((t) => [`${t.transaction_hash}:${t.term_id}`, t]),
  );
  const initialStake = new Map<string, bigint>();
  const events: ActivityEvent[] = [];

  for (const s of signals) {
    const triple = s.term?.triple;
    if (!triple?.subject || !triple.object) continue;
    const side = s.term?.type === "CounterTriple" ? "against" : "for";
    const key = `${s.transaction_hash}:${triple.term_id}`;
    if (s.deposit_id && side === "for" && created.has(key)) {
      initialStake.set(key, (initialStake.get(key) ?? 0n) + BigInt(s.delta));
      continue;
    }
    events.push({
      id: s.id,
      kind: s.redemption_id ? "withdrew" : "voted",
      side,
      at: new Date(s.created_at),
      txHash: s.transaction_hash,
      account: accountOf(signalAccount(s)),
      delegated: isDelegated(s),
      submission: {
        id: triple.subject.term_id,
        label: triple.subject.label,
        image: triple.subject.image,
      },
      quest: { id: triple.object.term_id, label: triple.object.label },
      amount: BigInt(s.delta),
    });
  }

  for (const t of triples) {
    if (!t.subject || !t.object) continue;
    events.push({
      id: `submitted:${t.term_id}`,
      kind: "submitted",
      at: new Date(t.created_at),
      txHash: t.transaction_hash,
      account: accountOf(t.creator),
      delegated: false,
      submission: {
        id: t.subject.term_id,
        label: t.subject.label,
        image: t.subject.image,
      },
      quest: { id: t.object.term_id, label: t.object.label },
      amount: initialStake.get(`${t.transaction_hash}:${t.term_id}`) ?? 0n,
    });
  }

  return groupFlips(
    events.sort((a, b) => b.at.getTime() - a.at.getTime()),
  ).slice(0, limit);
}

/** Max gap between the withdrawal and the vote of one flip (two transactions). */
const FLIP_WINDOW_MS = 10 * 60 * 1000;

/**
 * A flip is sent as two transactions: withdraw side A, then vote side B on the
 * same submission. Show the pair as one "flipped" event. Input/output are
 * newest first.
 */
function groupFlips(events: ActivityEvent[]): ActivityEvent[] {
  const used = new Set<string>();
  const out: ActivityEvent[] = [];
  for (let i = 0; i < events.length; i++) {
    const vote = events[i];
    if (used.has(vote.id)) continue;
    if (vote.kind !== "voted") {
      out.push(vote);
      continue;
    }
    // the matching withdrawal is older (later in the list), within the window
    const w = events
      .slice(i + 1)
      .find(
        (e) =>
          !used.has(e.id) &&
          e.kind === "withdrew" &&
          e.account.id.toLowerCase() === vote.account.id.toLowerCase() &&
          e.submission.id === vote.submission.id &&
          e.quest.id === vote.quest.id &&
          e.side !== vote.side &&
          vote.at.getTime() - e.at.getTime() >= 0 &&
          vote.at.getTime() - e.at.getTime() <= FLIP_WINDOW_MS,
      );
    if (!w) {
      out.push(vote);
      continue;
    }
    used.add(w.id);
    out.push({
      ...vote,
      id: `flip:${vote.id}`,
      kind: "flipped",
      fromSide: w.side,
      withdrawnAmount: w.amount,
    });
  }
  return out;
}

/**
 * Live activity for one quest (`questId`) or all
 * quests: submissions, votes and withdrawals, newest first. `account` keeps
 * one wallet's own: its votes (the deposits a delegate cast for it included,
 * read as its own, ADR 0020), the votes it cast for others as a delegate
 * (ADR 0023) and its submissions.
 * Uses GraphQL subscriptions over websocket (Hasura live queries re-send the
 * result on every change); falls back to polling if the socket fails.
 * `freshIds` = events that arrived after the first load (for highlighting).
 */
export function useActivityFeed({
  questId,
  account,
  limit = 50,
}: {
  questId?: string;
  /** a wallet address: only its activity (spec/plan/profile.md "Decided" 7) */
  account?: string;
  limit?: number;
}) {
  const [signals, setSignals] = useState<ActivitySignal[] | null>(null);
  const [triples, setTriples] = useState<ActivityTriple[] | null>(null);
  const [status, setStatus] = useState<FeedStatus>("connecting");
  const [error, setError] = useState<unknown>(null);

  const claim = useMemo(() => submissionFilter(questId), [questId]);
  // the indexer's account ids are checksummed
  const who = useMemo(
    () => (account && isAddress(account) ? getAddress(account) : null),
    [account],
  );
  // the History waits for the transactions the wallet redeemed, so their votes come with the first load
  const redeemed = useRedeemedTxs(who);

  // another quest, wallet or page size starts the feed again: the rows clear at once,
  // so another wallet's rows never show while this one's hashes load
  const [feedFor, setFeedFor] = useState({
    claim,
    who,
    limit,
    settled: redeemed.settled,
    hashes: redeemed.hashes,
  });
  if (
    feedFor.claim !== claim ||
    feedFor.who !== who ||
    feedFor.limit !== limit ||
    feedFor.settled !== redeemed.settled ||
    feedFor.hashes !== redeemed.hashes
  ) {
    setFeedFor({
      claim,
      who,
      limit,
      settled: redeemed.settled,
      hashes: redeemed.hashes,
    });
    setSignals(null);
    setTriples(null);
    setStatus("connecting");
  }

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!redeemed.settled) return;
    // Over-fetch each source a little: the merge folds and re-slices.
    const sigVars: ActivityVars = {
      // a delegated deposit's signal belongs to the voting account; its receiver is the wallet (ADR 0020)
      where: {
        term: { triple: claim },
        ...(who ? historySignalFilter(who, redeemed.hashes) : {}),
      },
      limit: limit * 2,
    };
    const triVars: ActivityVars = {
      where: who ? { ...claim, creator_id: { _eq: who } } : claim,
      limit,
    };

    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let disposed = false;
    const unsubs: Array<() => void> = [];

    const poll = async () => {
      try {
        const [s, t] = await Promise.all([
          gqlRequest<ActivitySignalsData, ActivityVars>(
            asQuery(SUB_ACTIVITY_SIGNALS),
            sigVars,
          ),
          gqlRequest<ActivityTriplesData, ActivityVars>(
            asQuery(SUB_ACTIVITY_TRIPLES),
            triVars,
          ),
        ]);
        if (disposed) return;
        setSignals(s.signals);
        setTriples(t.triples);
        setStatus("polling");
      } catch (e) {
        if (!disposed) {
          setError(e);
          setStatus("error");
        }
      }
    };

    const fallback = (e: unknown) => {
      if (disposed || pollTimer) return;
      console.warn("[activity] subscription failed, polling instead", e);
      unsubs.forEach((u) => u());
      void poll();
      pollTimer = setInterval(poll, POLL_MS);
    };

    try {
      unsubs.push(
        gqlSubscribe<ActivitySignalsData, ActivityVars>(
          SUB_ACTIVITY_SIGNALS,
          sigVars,
          {
            next: (d) => {
              setSignals(d.signals);
              setStatus((st) => (st === "connecting" ? "live" : st));
            },
            error: fallback,
          },
        ),
        gqlSubscribe<ActivityTriplesData, ActivityVars>(
          SUB_ACTIVITY_TRIPLES,
          triVars,
          {
            next: (d) => setTriples(d.triples),
            error: fallback,
          },
        ),
      );
    } catch (e) {
      fallback(e);
    }

    return () => {
      disposed = true;
      unsubs.forEach((u) => u());
      if (pollTimer) clearInterval(pollTimer);
    };
  }, [claim, who, limit, redeemed.settled, redeemed.hashes]);

  const events = useMemo(
    () => (signals && triples ? merge(signals, triples, limit) : null),
    [signals, triples, limit],
  );

  // Remember what was there at first load so newer events can be highlighted.
  const seen = useRef<Set<string> | null>(null);
  const [freshIds, setFreshIds] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!events) return;
    if (!seen.current) {
      seen.current = new Set(events.map((e) => e.id));
      return;
    }
    const fresh = events
      .filter((e) => !seen.current!.has(e.id))
      .map((e) => e.id);
    if (fresh.length) {
      fresh.forEach((id) => seen.current!.add(id));
      setFreshIds((prev) => new Set([...prev, ...fresh]));
      // highlight fades after a few seconds
      setTimeout(
        () =>
          setFreshIds((prev) => {
            const next = new Set(prev);
            fresh.forEach((id) => next.delete(id));
            return next;
          }),
        6000,
      );
    }
  }, [events]);

  return {
    events: events ?? [],
    loading: events === null && status !== "error",
    status,
    error,
    freshIds,
    /** the transactions the wallet redeemed as a delegate (ADR 0023), for the History's chips (ADR 0024) */
    redeemedTxs: redeemed.hashes,
  };
}
