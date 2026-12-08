import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

import { BEST_OF, CURRENCY_SYMBOL, META, QUEST_ADMINS, QUEST_COLLECTION } from '@consts/general'
import { loadQuestVoteEnforcer } from '@lib/delegation/deployments'
import { resolveDelegatesTo } from '@lib/delegation/publication'
import { gqlRequest } from '@lib/intuition/graphql'
import { INTUITION } from '@lib/intuition/network'
import { EMPTY_STATE, runPass, stateSchema, type NotifierDeps, type NotifierState } from '@lib/notifications/notifier'

import { publicClient } from './viem'

/**
 * The Discord notifier (spec/brainstorm/discord-notifications.md): the app
 * server posts to one Discord channel what happens to people's voices: a
 * delegate cast for someone, a new delegation or relay, delegates can vote,
 * the last day opened. It reads the chain and the indexer and writes to
 * Discord; it holds no wallet key and sends no transaction.
 *
 * Off unless QUEST_DISCORD_WEBHOOK_URL is set (a channel's webhook, a secret:
 * it stays in the git-ignored `.env` or the deployment's settings).
 *
 * - QUEST_DISCORD_WEBHOOK_URL: the channel's webhook
 * - QUEST_APP_URL: optional, the app's public address, for links to the quest
 * - QUEST_NOTIFIER_STATE: optional, the state file (default `.quest-notifier.json`
 *   in the working folder); on a deployment, a path on a mounted volume, so a
 *   new release resumes where the last one stopped
 * - QUEST_NOTIFIER_INTERVAL_SECONDS: optional, seconds between passes (default 60)
 */

const DISCORD_WEBHOOK = /^https:\/\/(?:[a-z]+\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/

function settings() {
  const webhook = process.env.QUEST_DISCORD_WEBHOOK_URL?.trim()
  if (!webhook) return null
  if (!DISCORD_WEBHOOK.test(webhook)) {
    console.error('[notifier] QUEST_DISCORD_WEBHOOK_URL is not a Discord webhook address: notifications stay off')
    return null
  }
  const seconds = Number(process.env.QUEST_NOTIFIER_INTERVAL_SECONDS)
  return {
    webhook,
    appUrl: process.env.QUEST_APP_URL?.trim().replace(/\/+$/, '') || null,
    statePath: resolve(process.env.QUEST_NOTIFIER_STATE?.trim() || '.quest-notifier.json'),
    intervalMs: (Number.isFinite(seconds) && seconds >= 15 ? seconds : 60) * 1000,
  }
}

/** Posts one message. Nobody is pinged and no link is unfurled. A refusal throws: the pass stops and resumes later. */
async function postToDiscord(webhook: string, content: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${webhook}?wait=true`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // flags 4: SUPPRESS_EMBEDS
      body: JSON.stringify({ content, allowed_mentions: { parse: [] }, flags: 4 }),
    })
    if (res.ok) return
    // rate limited: Discord says how long to wait; once, then the next pass takes over
    if (res.status === 429 && attempt === 0) {
      const body = (await res.json().catch(() => null)) as { retry_after?: number } | null
      await new Promise((r) => setTimeout(r, Math.min(10_000, Math.ceil((body?.retry_after ?? 1) * 1000))))
      continue
    }
    throw new Error(`Discord refused the message (HTTP ${res.status})`)
  }
}

async function loadState(path: string): Promise<NotifierState> {
  try {
    return stateSchema.parse(JSON.parse(await readFile(path, 'utf8')))
  } catch (error) {
    // no file yet: the first pass; an unreadable one starts over from now rather than replaying the past
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error('[notifier] state unreadable, starting from now:', (error as Error).message)
    return EMPTY_STATE
  }
}

/** Written beside the file, then moved over it: a stop mid-write never leaves half a state. */
async function saveState(path: string, state: NotifierState): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const draft = `${path}.tmp`
  await writeFile(draft, JSON.stringify(state))
  await rename(draft, path)
}

type Running = { timer: ReturnType<typeof setInterval>; busy: boolean; state: NotifierState | null }
const slot = globalThis as typeof globalThis & { __questNotifier?: Running }

/**
 * Starts the notifier once per server process (a dev reload keeps the first).
 * Passes never overlap; a failed pass is logged and the next one retries from
 * the saved state. When the state cannot be written, it is kept in memory:
 * nothing is sent twice while the process lives.
 */
export function startNotifier(): void {
  if (slot.__questNotifier) return
  const config = settings()
  if (!config) return
  const deployment = loadQuestVoteEnforcer(INTUITION.chain.id, INTUITION.multivault)
  if (deployment.kind !== 'deployed') {
    console.error('[notifier] QuestVoteEnforcer is not deployed on this chain: notifications stay off')
    return
  }
  const gql: NotifierDeps['gql'] = (query, variables) => gqlRequest(query, variables)

  const pass = async (running: Running) => {
    if (running.busy) return
    running.busy = true
    try {
      const predicate = await resolveDelegatesTo(gql)
      const state = running.state ?? (await loadState(config.statePath))
      running.state = await runPass(
        {
          client: publicClient,
          gql,
          config: deployment.config,
          predicateId: predicate.kind === 'found' ? predicate.predicateId : null,
          publisher: deployment.publisher ?? null,
          admins: QUEST_ADMINS,
          labels: { bestOf: BEST_OF, collection: QUEST_COLLECTION, startsOn: META.startsOn, endsOn: META.endsOn },
          post: (content) => postToDiscord(config.webhook, content),
          message: { appUrl: config.appUrl, symbol: CURRENCY_SYMBOL },
          log: (line) => console.info(`[notifier] ${line}`),
        },
        state,
        async (next) => {
          running.state = next
          await saveState(config.statePath, next).catch((error) => console.error('[notifier] state not saved:', (error as Error).message))
        },
      )
    } catch (error) {
      console.error('[notifier] pass failed:', (error as Error).message.split('\n')[0])
    } finally {
      running.busy = false
    }
  }

  const running: Running = { timer: setInterval(() => void pass(running), config.intervalMs), busy: false, state: null }
  // the timer never keeps the process alive on its own
  running.timer.unref?.()
  slot.__questNotifier = running
  console.info(`[notifier] on: a pass every ${config.intervalMs / 1000} s, state in ${config.statePath}`)
  void pass(running)
}
