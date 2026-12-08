import { isAddressEqual, type Address, type PublicClient } from 'viem'

import { MANAGER_VERSIONS } from '../quest/resolution'
import { deriveDelegationManager, type DelegationManager } from './delegation-manager'
import { delegateLinkOf, isManagerLinkLive, type DelegateLink } from './manager-link'
import type { QuestVoteEnforcerConfig } from './quest-vote-enforcer'
import type { SignedDelegation } from './signing'

/**
 * The active delegation manager of a wallet (ADR 0036): the DM its live
 * manager link names, DM v1 when it has none. Nothing is inferred from a DM's
 * signer set, which a thief holding the key can change.
 */

/** Where the candidate manager links of a wallet come from; this module does not know the publication format. */
export type ManagerLinkReader = {
  managerLinksOf(wallet: Address): Promise<SignedDelegation[]>
}

export type ActiveManagerContext = {
  config: QuestVoteEnforcerConfig
  client: Pick<PublicClient, 'readContract'>
  links: ManagerLinkReader
}

/** A manager link checked to be the wallet's, live, and naming one of its DMs v1..`MANAGER_VERSIONS`. */
export type LiveManagerLink = {
  manager: DelegationManager
  link: SignedDelegation
  delegateLink: DelegateLink
}

export type ActiveManager =
  | ({ kind: 'linked' } & LiveManagerLink)
  /** No live manager link: the wallet has not onboarded, or disabled its link without signing a new one. */
  | { kind: 'default'; manager: DelegationManager }
  /** More than one distinct live manager link: no DM is picked (see `activeManager`). */
  | { kind: 'ambiguous'; links: LiveManagerLink[] }

/**
 * The wallet's active DM. Each candidate link must pass `delegateLinkOf`
 * (the wallet's own, from its voting account, delegate = the DM its terms
 * name), name one of the wallet's DMs v1..`MANAGER_VERSIONS` (the bound the
 * resolution uses), and not be disabled on the DelegationManager; the others
 * are ignored. The same link handed in twice counts once.
 *
 * Two or more distinct live links make the result `ambiguous`, whether they
 * name different DMs or the same DM (their `delegateLink`s differ, and
 * delegations name one of them, ADR 0039). The tie rule is an open question to
 * the user (step 4 plan, Q4): until it is settled, no link is picked.
 */
export async function activeManager(ctx: ActiveManagerContext, wallet: Address): Promise<ActiveManager> {
  const [candidates, managers] = await Promise.all([ctx.links.managerLinksOf(wallet), managersOf(ctx.config.chainId, wallet)])
  const checked = await Promise.all(candidates.map((link) => checkLink(ctx, wallet, managers, link)))
  const live = new Map<string, LiveManagerLink>()
  for (const entry of checked) if (entry) live.set(entry.delegateLink.toLowerCase(), entry)
  const links = [...live.values()]
  if (links.length === 0) return { kind: 'default', manager: managers[0] }
  if (links.length === 1) return { kind: 'linked', ...links[0] }
  return { kind: 'ambiguous', links }
}

/** DMs v1..`MANAGER_VERSIONS` of the wallet, v1 first. */
function managersOf(chainId: number, wallet: Address): Promise<DelegationManager[]> {
  return Promise.all(Array.from({ length: MANAGER_VERSIONS }, (_, i) => deriveDelegationManager(chainId, wallet, i + 1)))
}

async function checkLink(
  ctx: ActiveManagerContext,
  wallet: Address,
  managers: DelegationManager[],
  link: SignedDelegation,
): Promise<LiveManagerLink | null> {
  const shape = await delegateLinkOf(ctx.config, wallet, link)
  if (!shape.ok) return null
  const manager = managers.find((dm) => isAddressEqual(dm.address, link.delegate))
  if (!manager) return null
  // the hash recomputed by `delegateLinkOf`, never the `hash` field the reader handed in
  if (!(await isManagerLinkLive(ctx.client, shape.delegateLink))) return null
  return { manager, link, delegateLink: shape.delegateLink }
}
