import type { Address } from "viem";

import {
  questVoteEnforcerDeployment,
  type EnforcerDeployment,
} from "./quest-vote-enforcer";

/**
 * The `QuestVoteEnforcer` manifests shipped with the app:
 * `packages/core/deployments/<chainId>.json`, one per chain, written by the
 * deployment (ADR 0014). The folder sits inside the app, so the Docker build
 * copies it with the app. No file for a chain means not deployed there.
 */
const files = import.meta.glob<unknown>("../../deployments/*.json", {
  eager: true,
  import: "default",
});

export const ENFORCER_MANIFESTS: Readonly<Record<number, unknown>> =
  Object.fromEntries(
    Object.entries(files).flatMap(([path, json]) => {
      const chainId = /\/(\d+)\.json$/.exec(path)?.[1];
      return chainId ? [[Number(chainId), json]] : [];
    }),
  );

/** The `QuestVoteEnforcer` deployment the app signs and votes against on `chainId`. */
export function loadQuestVoteEnforcer(
  chainId: number,
  multivault: Address,
): EnforcerDeployment {
  return questVoteEnforcerDeployment(chainId, ENFORCER_MANIFESTS, {
    multivault,
  });
}
