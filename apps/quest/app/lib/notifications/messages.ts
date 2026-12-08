import { formatEther, type Address } from 'viem'

import type { Notice } from './notices'

/**
 * The words of each Discord message (spec/brainstorm/discord-notifications.md
 * "What a message says"). Plain text with Discord's markdown; no user is
 * mentioned, so nobody is pinged and no Discord account is tied to a wallet
 * (option C of the brainstorm: a public channel that names wallets).
 */

export type MessageContext = {
  /** The app's public address, no trailing slash; null: messages carry no link. */
  appUrl: string | null
  /** The currency's symbol, "TRUST" or "tTRUST". */
  symbol: string
  /** A wallet's name on Intuition, or null. */
  nameOf: (address: Address) => string | null
}

/** Discord refuses a message over 2000 characters. */
export const MAX_LENGTH = 2000
/** Entry lines shown before the rest is summed up. */
const MAX_LINES = 12

const short = (a: Address) => `${a.slice(0, 6)}…${a.slice(-4)}`

/** Text from the graph, made safe for a Discord message: no markdown, no mention, no link preview, one line. */
export const plain = (text: string) =>
  text
    .replace(/[\r\n]+/g, ' ')
    .replace(/([\\*_~`|>#\[\]()])/g, '\\$1')
    .replace(/@/g, '@​')
    .replace(/:\/\//g, ':​//')
    .slice(0, 120)

/** At most 4 decimals, no trailing zeros: amounts are caps and stakes, not accounting. */
export function amount(wei: bigint, symbol: string): string {
  const [whole, fraction = ''] = formatEther(wei).split('.')
  const kept = fraction.slice(0, 4).replace(/0+$/, '')
  return `${kept ? `${whole}.${kept}` : whole} ${symbol}`
}

/** "8 December 2026, 14:00 UTC". */
export const utc = (seconds: bigint) =>
  `${new Date(Number(seconds) * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }).replace(' at ', ', ')} UTC`

export function formatNotice(notice: Notice, ctx: MessageContext): string {
  const who = (a: Address) => {
    const name = ctx.nameOf(a)
    return name ? `**${plain(name)}** (\`${short(a)}\`)` : `\`${a}\``
  }
  const questLink = (questId: string, path = '') => (ctx.appUrl ? `\n${ctx.appUrl}/app/quest/${questId}${path}` : '')
  const text = (() => {
    switch (notice.kind) {
      case 'cast': {
        const shown = notice.lines.slice(0, MAX_LINES)
        const rest = notice.lines.length - shown.length
        const lines = shown.map((l) => `• ${l.side === 'for' ? 'FOR' : 'AGAINST'} ${plain(l.label)}: ${l.percent} %`)
        if (rest > 0) lines.push(`• and ${rest} more`)
        const until =
          notice.ownerUntil === null
            ? ''
            : `\n${who(notice.owner)} keeps the last word: they can change or withdraw it until ${utc(notice.ownerUntil)}.`
        return (
          `🗳️ ${who(notice.delegate)} voted for ${who(notice.owner)} on **${plain(notice.questTitle)}** with ${amount(notice.total, ctx.symbol)}:\n` +
          lines.join('\n') +
          until +
          questLink(notice.questId, '/vote')
        )
      }
      case 'delegates-open':
        return (
          `📣 Delegates can now vote on **${plain(notice.questTitle)}**, until ${utc(notice.closesAt)}.\n` +
          `If you carry voices, cast them from the quest’s Vote page: each one is cast once.` +
          questLink(notice.questId, '/vote')
        )
      case 'last-day': {
        const owners =
          notice.owners.length === 0
            ? 'No delegate voted for anyone on this quest.'
            : `Delegates voted for ${notice.owners.length === 1 ? 'one person' : `${notice.owners.length} people`}: ${notice.owners.map(who).join(', ')}.`
        return (
          `⏳ Last day on **${plain(notice.questTitle)}**: delegates can no longer vote. ${owners}\n` +
          `Until ${utc(notice.end)}, only you can change where your voice stands.` +
          questLink(notice.questId, '/vote')
        )
      }
      case 'new-voice': {
        const scope = notice.questTitle === null ? 'every quest' : `the quest **${plain(notice.questTitle)}**`
        const expiry = notice.expiresAt === null ? '' : `, until ${utc(notice.expiresAt)}`
        const how = notice.relay
          ? `${who(notice.from)} passed ${who(notice.owner)}’s voice on to ${who(notice.delegate)}`
          : `${who(notice.owner)} delegated their voice to ${who(notice.delegate)}`
        return `🤝 ${how}: ${scope}, up to ${amount(notice.capPerQuest, ctx.symbol)} per quest${expiry}.`
      }
    }
  })()
  return text.length > MAX_LENGTH ? `${text.slice(0, MAX_LENGTH - 1)}…` : text
}
