import {
  delegationLinksThroughManager,
  type DelegationLink,
} from "@intuition-box/core/delegation/published-delegations";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";

import { useDelegationEnv, indexerRequest } from "./use-delegation-env";

const DOMAIN_LABELS = /* GraphQL */ `
  query DelegationDomains($ids: [String!]!) {
    atoms(where: { term_id: { _in: $ids } }) {
      term_id
      label
    }
  }
`;
const domainsSchema = z.object({
  atoms: z.array(
    z.object({ term_id: z.string(), label: z.string().nullable() }),
  ),
});

export type DelegationGraphData =
  | {
      kind: "found";
      links: DelegationLink[];
      domainLabels: Record<string, string>;
      collectionId: string;
    }
  /** No `delegates to` predicate on the graph yet: nobody has published a delegation. */
  | { kind: "predicate-missing" };

/**
 * Every live delegation and relay published on the graph through the delegation accounts (`delegationLinksThroughManager`, ADR 0047),
 * with the label of each domain. Read without a wallet. Not verified link by
 * link: the page shows who points at whom, a vote checks each chain again.
 */
export function useDelegationGraph() {
  const { published, deployment } = useDelegationEnv();
  const deployed = deployment.kind === "deployed";
  const query = useQuery({
    queryKey: ["delegation-graph"],
    enabled: deployed,
    staleTime: 30_000,
    queryFn: async (): Promise<DelegationGraphData> => {
      const found = await published();
      if (found.kind !== "found") return { kind: "predicate-missing" };
      const links = await delegationLinksThroughManager(found.ctx);
      const ids = [
        ...new Set(links.flatMap((l) => (l.domainId ? [l.domainId] : []))),
      ];
      const { atoms } = ids.length
        ? domainsSchema.parse(await indexerRequest(DOMAIN_LABELS, { ids }))
        : { atoms: [] };
      return {
        kind: "found",
        links,
        domainLabels: Object.fromEntries(
          atoms.map((a) => [a.term_id.toLowerCase(), a.label ?? ""]),
        ),
        collectionId: found.ctx.config.collectionId.toLowerCase(),
      };
    },
  });
  return { ...query, deployed };
}
