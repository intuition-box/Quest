import type { DelegateReputation as Reputation } from '@lib/hooks/useDelegateReputation'
import { LOADED_SHARE, memberShare } from '@lib/delegation/voices-carried'

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const num = (n: number) => <span className="font-mono tabular-nums text-white/80">{n}</span>

/** "2 members", "no member": the admin-backed part of a count. */
const ofMembers = (n: number) => (n === 0 ? 'no member' : plural(n, 'member', 'members'))

/**
 * One compact line for a suggestion in the picker: voices carried, then
 * trust. Nothing while a number is unread or zero, so most rows stay bare.
 */
export function ReputationChips({ reputation }: { reputation: Reputation }) {
  const { carried, atlas } = reputation
  const parts: string[] = []
  if (carried && carried.voices > 0) parts.push(`carries ${plural(carried.voices, 'voice', 'voices')}`)
  if (atlas && atlas.trust.all > 0) parts.push(`trusted by ${atlas.trust.all}`)
  if (parts.length === 0) return null
  return <span className="block truncate text-[11px] text-white/45">{parts.join(' · ')}</span>
}

/**
 * The signals on one delegate (spec/brainstorm/delegate-picker-signals.md):
 * the voices it carries now, who trusts it, and who endorses or opposes its
 * Governance skill, each with the members' part: members are one per person,
 * the other accounts are not. A delegate already carrying more than a quarter
 * of the members' voices gets a note, never a block.
 */
export function DelegateReputation({ reputation, memberCount }: { reputation: Reputation; memberCount: number }) {
  const { carried, atlas } = reputation
  if (!carried && !atlas) return null
  const share = memberShare(carried, memberCount)
  const governance = atlas?.governance
  return (
    <div className="space-y-1 text-xs text-white/60">
      <ul className="flex flex-wrap gap-x-4 gap-y-1">
        {carried && (
          <li>
            {carried.voices === 0 ? (
              'Carries no voice yet'
            ) : (
              <>
                Carries {num(carried.voices)} {carried.voices === 1 ? 'voice' : 'voices'}{' '}
                <span className="text-white/45">({carried.members === 0 ? 'no member’s' : `${ofMembers(carried.members)}’`})</span>
              </>
            )}
          </li>
        )}
        {atlas && (
          <li>
            {atlas.trust.all === 0 ? (
              'No trust attestation'
            ) : (
              <>
                Trusted by {num(atlas.trust.all)} <span className="text-white/45">({ofMembers(atlas.trust.members)})</span>
              </>
            )}
          </li>
        )}
        {governance && governance.for.all + governance.against.all > 0 && (
          <li>
            Governance skill: {num(governance.for.all)} for <span className="text-white/45">({ofMembers(governance.for.members)})</span>, {num(governance.against.all)} against{' '}
            <span className="text-white/45">({ofMembers(governance.against.members)})</span>
          </li>
        )}
      </ul>
      {carried && share > LOADED_SHARE && (
        <p role="note" className="text-amber-400">
          Already carries the voices of {carried.members} of the {memberCount} members. Choosing someone else too keeps more people deciding.
        </p>
      )}
    </div>
  )
}
