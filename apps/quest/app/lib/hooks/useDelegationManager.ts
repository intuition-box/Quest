import { useCallback } from 'react'

import { buildRemoveKeyUserOp, createBrowserKey, isKeyRegistered, type BrowserKey } from '@lib/delegation/browser-key'
import { deleteBrowserKey, loadBrowserKey, saveBrowserKey } from '@lib/delegation/browser-key-store'
import { buildManagerLink, buildManagerSetupUserOp, deriveDelegationManager } from '@lib/delegation/delegation-manager'
import { findCarried, type PublishedContext } from '@lib/delegation/published-delegations'
import { signDelegation, type SignedDelegation } from '@lib/delegation/signing'
import { deriveVotingAccount } from '@lib/delegation/voting-account'
import { useQuery } from '@tanstack/react-query'
import type { Address } from 'viem'

import { DELEGATION_CHAIN_ID, DELEGATION_KEY, DELEGATION_QUERY, useDelegationEnv } from './useDelegationEnv'
import { usePublishDelegation } from './usePublishDelegation'

/**
 * The connected wallet's delegation manager (`lib/delegation/delegation-manager.ts`):
 * the account delegations name, derived from the wallet.
 * - `deployed`: it has code;
 * - `key`: this browser's key for it: `none`, `unregistered` (kept here, not a
 *   signer of the manager) or `active` (it signs delegations, relays,
 *   revocations and carried votes with no wallet signature);
 * - `link`: the voting account's link to the manager, signed by the wallet and
 *   published; null until then. No delegation can be given without it.
 */
export type DelegationManagerState = {
  manager: Address
  deployed: boolean
  key: { kind: 'none' } | { kind: 'unregistered'; key: BrowserKey } | { kind: 'active'; key: BrowserKey }
  link: SignedDelegation | null
  /** No `delegates to` predicate on this network: the link cannot be published or found. */
  predicateMissing: boolean
}

/** The wallet's published link to its delegation manager, verified; null until it is signed. */
export async function readManagerLink(ctx: PublishedContext, wallet: Address): Promise<SignedDelegation | null> {
  // the link is published to the wallet's own account: found among what it "carries"
  const found = (await findCarried(ctx, wallet)).find((p) => p.usable && p.link)
  return found?.usable ? found.chain[0] : null
}

export function useDelegationManager() {
  const { wallet, client, deployment, published, ready, runAccountOp, refresh } = useDelegationEnv()
  const publish = usePublishDelegation()

  const query = useQuery({
    queryKey: [...DELEGATION_KEY, 'manager', wallet ?? null],
    queryFn: async (): Promise<DelegationManagerState> => {
      if (!wallet || !client) throw new Error('Connect a wallet first')
      const manager = (await deriveDelegationManager(DELEGATION_CHAIN_ID, wallet)).address
      const [code, kept, reads] = await Promise.all([
        client.getCode({ address: manager }),
        // a browser that cannot keep a key still shows the manager
        typeof indexedDB === 'undefined' ? null : loadBrowserKey(DELEGATION_CHAIN_ID, manager),
        published(),
      ])
      const deployed = !!code && code !== '0x'
      const key: DelegationManagerState['key'] = !kept
        ? { kind: 'none' }
        : deployed && (await isKeyRegistered(client, manager, kept))
          ? { kind: 'active', key: kept }
          : { kind: 'unregistered', key: kept }
      const link = reads.kind === 'found' ? await readManagerLink(reads.ctx, wallet) : null
      return { manager, deployed, key, link, predicateMissing: reads.kind !== 'found' }
    },
    enabled: !!wallet && !!client && deployment.kind === 'deployed',
    ...DELEGATION_QUERY,
  })

  /**
   * Makes this browser a signer of the manager: a new key, kept here, and one
   * operation the wallet signs and sends, which also deploys the manager when
   * it has no code yet. A key kept but unregistered is registered again.
   */
  const addThisBrowser = useCallback(async () => {
    const { wallet: owner, client: c } = await ready()
    const manager = await deriveDelegationManager(DELEGATION_CHAIN_ID, owner)
    let key = await loadBrowserKey(DELEGATION_CHAIN_ID, manager.address)
    const code = await c.getCode({ address: manager.address })
    if (key && code && code !== '0x' && (await isKeyRegistered(c, manager.address, key))) return
    if (!key) {
      key = await createBrowserKey()
      await saveBrowserKey(DELEGATION_CHAIN_ID, manager.address, key)
    }
    await runAccountOp(await buildManagerSetupUserOp(c, { chainId: DELEGATION_CHAIN_ID, manager, key }))
    await refresh()
  }, [ready, runAccountOp, refresh])

  /**
   * Links the voting account to the manager: the wallet signs the link, once,
   * and it is published so every delegate can build its chain from it.
   */
  const signLink = useCallback(async () => {
    const { wallet: owner, client: c, walletClient } = await ready()
    const reads = await published()
    if (reads.kind !== 'found') throw new Error(`No “${reads.label}” predicate on this network: the link cannot be published yet.`)
    if (await readManagerLink(reads.ctx, owner)) return
    const [account, manager] = await Promise.all([deriveVotingAccount(DELEGATION_CHAIN_ID, owner), deriveDelegationManager(DELEGATION_CHAIN_ID, owner)])
    const code = await c.getCode({ address: account.address })
    if (!code || code === '0x') throw new Error('Set up your voting account first.')
    const unsigned = buildManagerLink({ multivault: reads.ctx.config.multivault, votingAccount: account.address, manager })
    const signed = await signDelegation(walletClient, unsigned, DELEGATION_CHAIN_ID)
    await publish(reads.ctx, { chainId: DELEGATION_CHAIN_ID, delegation: signed, delegatorWallet: owner, delegateWallet: owner })
    await refresh()
  }, [ready, published, publish, refresh])

  /** Everything the manager needs before a delegation: this browser as a signer, then the link. */
  const setUp = useCallback(async () => {
    await addThisBrowser()
    await signLink()
  }, [addThisBrowser, signLink])

  /**
   * Stops this browser signing: the key removes itself from the manager (it
   * signs that operation; the wallet sends it), then is deleted here.
   */
  const removeThisBrowser = useCallback(async () => {
    const { wallet: owner, client: c } = await ready()
    const manager = (await deriveDelegationManager(DELEGATION_CHAIN_ID, owner)).address
    const key = await loadBrowserKey(DELEGATION_CHAIN_ID, manager)
    const code = await c.getCode({ address: manager })
    if (key && code && code !== '0x' && (await isKeyRegistered(c, manager, key))) {
      await runAccountOp(await buildRemoveKeyUserOp(c, { chainId: DELEGATION_CHAIN_ID, votingAccount: manager, keyId: key.keyId }), undefined, key)
    }
    await deleteBrowserKey(DELEGATION_CHAIN_ID, manager)
    await refresh()
  }, [ready, runAccountOp, refresh])

  const state = query.data
  return {
    state,
    isLoading: query.isLoading,
    error: query.error,
    /** The key that signs for the manager in this browser, when registered. */
    activeKey: state?.key.kind === 'active' ? state.key.key : null,
    /** The manager can give delegations: it has code and the voting account is linked to it. */
    ready: !!state?.deployed && !!state.link,
    setUp,
    addThisBrowser,
    signLink,
    removeThisBrowser,
  }
}
