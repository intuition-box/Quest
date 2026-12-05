import type { Address } from 'viem'

import { questScopeDeployment, type QuestScopeDeployment } from './quest-scope'

/**
 * The `QuestScope` manifests shipped with the app: `apps/quest/deployments/<chainId>.json`,
 * one per chain, written by the deployment (ADR 0033). The folder sits inside the
 * app, so the Docker build copies it with the app. No file for a chain means
 * `QuestScope` is not deployed there.
 */
const files = import.meta.glob<unknown>('../../../deployments/*.json', { eager: true, import: 'default' })

export const QUEST_SCOPE_MANIFESTS: Readonly<Record<number, unknown>> = Object.fromEntries(
  Object.entries(files).flatMap(([path, json]) => {
    const chainId = /\/(\d+)\.json$/.exec(path)?.[1]
    return chainId ? [[Number(chainId), json]] : []
  }),
)

/** The `QuestScope` deployment the app signs against on `chainId`. */
export function loadQuestScope(chainId: number, multivault: Address): QuestScopeDeployment {
  return questScopeDeployment(chainId, QUEST_SCOPE_MANIFESTS, { multivault })
}
