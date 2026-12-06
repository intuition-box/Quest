import { addressGradient, shortAddress } from '@components/quest/AccountPicker'
import { BLOCK_EXPLORER_URL, CURRENCY_SYMBOL } from '@consts/general'
import type { useCarriedVoices } from '@lib/hooks/useCarriedVoices'
import { formatEther, type Hex } from 'viem'

const fmt = (wei: bigint) => `${Number(formatEther(wei)).toFixed(4).replace(/\.?0+$/, '')} ${CURRENCY_SYMBOL}`

/**
 * "Voices I carry" (spec/plan/profile.md "Decided" 6): read-only, the
 * delegations and relays the wallet received, with owner, domain, cap per
 * quest and the budget left. It is how a delegate knows it has voices to cast
 * in the delegation window.
 */
export function VoicesICarry({
  hook,
  domainLabel,
}: {
  hook: ReturnType<typeof useCarriedVoices>
  domainLabel: (id: Hex) => string
}) {
  const { data, error } = hook
  if (error) {
    return (
      <p role="alert" className="text-sm text-ib-red">
        The voices you carry couldn’t be read: {(error instanceof Error ? error.message : String(error)).split('\n')[0]}
      </p>
    )
  }
  if (!data) return <p className="text-sm text-white/50">Loading the voices you carry…</p>
  if (data.kind === 'predicate-missing' || data.voices.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-white/10 px-5 py-6 text-center text-sm text-white/55">
        Nobody has delegated their voice to you yet. When someone does, it shows here, and you cast it on each quest
        while delegates vote (from the quest’s start + 3 days to its end − 1 day).
      </p>
    )
  }
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {data.voices.map((v) => (
        <li key={v.hash} className="rounded-xl border border-white/10 bg-ib-card px-4 py-3">
          <div className="flex items-center gap-3">
            <span aria-hidden className="h-8 w-8 shrink-0 rounded-full" style={{ background: addressGradient(v.owner) }} />
            <a
              href={`${BLOCK_EXPLORER_URL}/address/${v.owner}`}
              target="_blank"
              rel="noreferrer"
              className="font-mono text-sm text-white hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ib-brand/40"
              title={v.owner}
            >
              {shortAddress(v.owner)}
            </a>
            {v.relay && (
              <span className="text-xs text-white/45">
                relayed by <span className="font-mono">{shortAddress(v.from)}</span>
              </span>
            )}
          </div>
          <dl className="mt-2 grid grid-cols-3 gap-2 text-xs">
            <div>
              <dt className="text-white/45">Quests</dt>
              <dd className="mt-0.5 text-white/85">{domainLabel(v.domainId)}</dd>
            </div>
            <div>
              <dt className="text-white/45">Cap per quest</dt>
              <dd className="mt-0.5 font-mono tabular-nums text-white/85">{fmt(v.cap)}</dd>
            </div>
            <div>
              <dt className="text-white/45">Budget left</dt>
              <dd className={`mt-0.5 font-mono tabular-nums ${v.budget === 0n ? 'text-amber-400' : 'text-white/85'}`}>
                {fmt(v.budget)}
              </dd>
            </div>
          </dl>
        </li>
      ))}
    </ul>
  )
}
