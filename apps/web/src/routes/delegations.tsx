import { useId } from "react";
import { useSearchParams } from "react-router";

import { linksFor } from "@intuition-box/core/delegation/delegation-graph";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@waveso/ui/select";
import { getAddress, isAddress } from "viem";

import { DelegationGraph } from "@/delegation/delegation-graph";
import { useDelegationGraph } from "@/delegation/use-delegation-graph";
import { useMembershipClaims } from "@/members/members";
import { useAccountNames } from "@/members/use-account-names";
import { useQuestMembers } from "@/quests/standings";
import { useQuests } from "@/quests/use-quests";

/**
 * The delegation graph: who hands its voice to whom, across every quest.
 * Read from what is published on the Intuition graph, without a wallet.
 */
export default function Delegations() {
  const perspectiveLabel = useId();
  const graph = useDelegationGraph();
  const { members, isLoading: loadingMembers } = useQuestMembers();
  const claims = useMembershipClaims();

  // display name per address: the account atom's label (ENS when known)
  const names = new Map<string, string>();
  for (const t of claims.data?.triples ?? []) {
    const data = t.subject?.data;
    if (data && isAddress(data))
      names.set(getAddress(data).toLowerCase(), t.subject?.label ?? data);
  }

  // the perspective lives in the URL (?quest=0x…) so it can be linked to
  const [params, setParams] = useSearchParams();
  const { quests } = useQuests();
  const data = graph.data?.kind === "found" ? graph.data : null;
  const all = data?.links ?? [];
  const collectionId = data?.collectionId ?? "";
  // a delegate need not be a member: every wallet of a link gets its Intuition name too, as on the profile page
  const linked = all.flatMap((l) => [
    l.from,
    l.to,
    ...(l.owner ? [l.owner] : []),
  ]);
  const { nameOf, hasName } = useAccountNames(linked);
  for (const a of linked) if (hasName(a)) names.set(a.toLowerCase(), nameOf(a));
  // the quests to pick from: the scheduled ones, then any other domain a delegation was signed for
  const scheduled = quests
    .filter((q) => q.status !== "proposed")
    .map((q) => ({ id: q.id.toLowerCase(), title: q.title }));
  const listed = new Set(scheduled.map((q) => q.id));
  const others = [
    ...new Set(
      all.flatMap((l) => (l.domainId ? [l.domainId.toLowerCase()] : [])),
    ),
  ]
    .filter((d) => d !== collectionId && !listed.has(d))
    .map((d) => ({
      id: d,
      title: data?.domainLabels[d] || `${d.slice(0, 10)}…`,
    }));
  const options = [...scheduled, ...others];
  const asked = params.get("quest")?.toLowerCase();
  const questId = asked && options.some((o) => o.id === asked) ? asked : null;
  const links = linksFor(all, { collectionId, questId });
  const questOnly = questId
    ? links.filter((l) => l.domainId?.toLowerCase() === questId).length
    : 0;
  const elsewhere = all.filter(
    (l) => l.domainId && l.domainId.toLowerCase() !== collectionId,
  ).length;

  return (
    <div className="w-full py-6">
      <h1 className="text-3xl font-semibold tracking-tight text-contrast">
        Delegations
      </h1>
      <p className="mt-2 max-w-prose text-base leading-relaxed text-muted">
        Who hands its voice to whom. A wallet can delegate part of its vote to
        others, and a delegate can pass a voice on. Every member still counts
        once on a quest, and can vote itself at any time.
      </p>

      <div className="mt-6 rounded-lg border border-edge bg-surface p-5 md:p-6">
        {!graph.deployed ? (
          <p className="text-sm text-muted">
            Delegation is not deployed on this network, so there is no graph to
            show.
          </p>
        ) : graph.isLoading || loadingMembers ? (
          <p className="text-sm text-muted" role="status">
            Reading the published delegations…
          </p>
        ) : graph.error ? (
          <p className="text-sm text-danger" role="alert">
            The delegations could not be read:{" "}
            {graph.error instanceof Error
              ? graph.error.message
              : "unknown error"}
          </p>
        ) : !data || all.length === 0 ? (
          <p className="text-sm text-muted">
            Nobody has published a delegation yet.
          </p>
        ) : (
          <>
            <div className="mb-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
              <p className="max-w-prose text-sm text-muted">
                {questId
                  ? `What applies on this quest: the delegations for every quest${questOnly > 0 ? `, and ${questOnly} signed for this quest alone` : ". None was signed for this quest alone"}.`
                  : `The delegations that apply to every quest.${elsewhere > 0 ? ` ${elsewhere} more ${elsewhere > 1 ? "were" : "was"} signed for one quest only: pick that quest to see ${elsewhere > 1 ? "them" : "it"}.` : ""}`}
              </p>
              <div className="flex shrink-0 items-center gap-2 text-sm text-muted">
                <span id={perspectiveLabel}>Perspective</span>
                <Select
                  items={[
                    { value: "", label: "All quests" },
                    ...options.map((o) => ({ value: o.id, label: o.title })),
                  ]}
                  value={questId ?? ""}
                  onValueChange={(next) =>
                    setParams(
                      (prev) => {
                        const params = new URLSearchParams(prev);
                        if (next) params.set("quest", String(next));
                        else params.delete("quest");
                        return params;
                      },
                      { replace: true, preventScrollReset: true },
                    )
                  }
                >
                  <SelectTrigger
                    size="sm"
                    aria-labelledby={perspectiveLabel}
                    className="max-w-72"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="">All quests</SelectItem>
                    {options.map((o) => (
                      <SelectItem key={o.id} value={o.id}>
                        {o.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            {links.length === 0 ? (
              <p className="text-sm text-muted">No delegation applies here.</p>
            ) : (
              <DelegationGraph
                // a new perspective is a new drawing: drop the selection
                key={questId ?? "all"}
                links={links}
                members={members}
                names={names}
                domainLabels={data.domainLabels}
                collectionId={collectionId}
              />
            )}
          </>
        )}
      </div>

      <p className="mt-3 max-w-2xl text-xs text-subtle">
        Shown: the delegations and relays published on the Intuition graph that
        are readable, signed by their publisher and not revoked. Signatures and
        expiry are checked again when a delegate votes, so a link here is not a
        guarantee that the voice is cast.
      </p>
    </div>
  );
}
