import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'

import { MultiSlider } from '@0xintuition/buildproof_ui'

import { AccountPicker, addressGradient, shortAddress } from '@components/quest/AccountPicker'
import { DelegateSignal, type SignalView } from '@components/profile/DelegateSignal'
import { Field, inputCls, SubmitButton, TxError, useTxAction } from '@components/quest/forms'
import { OpStepBlock, PendingOperationsPanel, type OpLabels, type OpRun, type OpStep, type OpSubstep } from '@components/vote/PendingOperationsPanel'
import { CURRENCY_SYMBOL } from '@consts/general'
import { capOf, clampShare, sharesOfCaps, type DelegateRow } from '@lib/delegation/delegate-split'
import { planSave } from '@lib/delegation/relay-plan'
import { saveSteps, type SaveProgressEvent, type SaveStep, type SaveStepId } from '@lib/delegation/save-steps'
import { useProtocolConfig } from '@lib/intuition'
import { useAccountNames } from '@lib/hooks/useAccountNames'
import { useDelegateSignals } from '@lib/hooks/useDelegateSignals'
import type { GivenDelegation, SaveLeft, useMyDelegations } from '@lib/hooks/useMyDelegations'
import { formatEther, getAddress, isAddress, isAddressEqual, parseEther, type Address, type Hex } from 'viem'

type MyDelegationsHook = ReturnType<typeof useMyDelegations>

/** A quest a delegation may be limited to: id and title. */
export type DomainQuest = { id: string; title: string }

type EditRow = DelegateRow & { key: string }

const fmt = (wei: bigint) => `${Number(formatEther(wei)).toFixed(4).replace(/\.?0+$/, '')} ${CURRENCY_SYMBOL}`

const pillCls =
  'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs font-medium text-white/80 transition-colors hover:border-white/30 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 disabled:cursor-not-allowed disabled:opacity-50'

/** The editor's starting point: the live delegations, their caps as shares of their sum. */
function fromLive(delegations: GivenDelegation[]): { total: string; rows: EditRow[] } {
  const total = delegations.reduce((sum, d) => sum + d.cap, 0n)
  const shares = sharesOfCaps(delegations.map((d) => d.cap))
  return {
    total: total > 0n ? formatEther(total) : '',
    rows: delegations.map((d, i) => ({
      key: d.hash,
      delegate: d.delegate,
      percent: shares[i],
      domainId: d.domainId,
      current: d.hash,
    })),
  }
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** What the signatures of a save are for: "2 delegations, 6 relays of the voices you carry, 1 revocation". */
function cost(plan: { sign: unknown[]; signRelays: unknown[]; revoke: unknown[] }): string {
  return [
    plan.sign.length > 0 && count(plan.sign.length, 'delegation', 'delegations'),
    plan.signRelays.length > 0 && `${count(plan.signRelays.length, 'relay', 'relays')} of the voices you carry`,
    plan.revoke.length > 0 && '1 revocation',
  ]
    .filter(Boolean)
    .join(', ')
}

/** What a stopped save still has to do: "1 delegation, 2 relays of the voices you carry". */
function leftLine(left: SaveLeft): string {
  return [
    left.revoke > 0 && '1 revocation',
    left.sign > 0 && count(left.sign, 'delegation', 'delegations'),
    left.revokeRelays > 0 && count(left.revokeRelays, 'relay to revoke', 'relays to revoke'),
    left.signRelays > 0 && `${count(left.signRelays, 'relay', 'relays')} of the voices you carry`,
  ]
    .filter(Boolean)
    .join(', ')
}

const toWei = (v: string) => {
  try {
    return v.trim() ? parseEther(v.trim()) : null
  } catch {
    return null
  }
}

const SAVE_LABELS: OpLabels = {
  running: 'Saving your delegates…',
  done: 'Delegates saved',
  failed: 'Saving stopped',
  dialog: 'Progress of saving your delegates',
}

/** What the step views need from the page: names, quest labels, the vault's creation costs, who shares. */
type StepContext = {
  nameOf: (address: string) => string
  domainLabel: (id: Hex) => string
  costs: { atom: bigint; triple: bigint } | null
  /** The Quest publisher shares new delegations, at its cost (ADR 0027). */
  publisher: boolean
}

/** Every delegation, relay and revocation is signed by this browser's key for the delegation manager (step 5). */
const SIGNED_HOW = 'signed by this browser’s key, no popup'

const BY_PUBLISHER = ' · by the Quest publisher, nothing for you to sign or pay'
const BY_WALLET = ' · up to 2 transactions'

const line = (label: string, text: string, kind: 'add' | 'withdraw' = 'add') => ({ label, text, kind })

/** The rules a signed delegation or relay carries: QuestVoteEnforcer's terms, and nothing else. */
function rules(s: SaveStep, ctx: StepContext) {
  return [
    line('Quests', s.domainId ? ctx.domainLabel(s.domainId) : '—'),
    line('Only', 'stakes FOR or AGAINST the entries of these quests: deposits, never withdrawals'),
    line('Cap', s.cap !== undefined ? `${fmt(s.cap)} per quest, used once per quest` : '—'),
    line('When', 'from a quest’s start + 3 days to its end − 1 day'),
    line('Credited to', 'your wallet, always: the stakes are yours, you can withdraw or change them any time'),
    line('Until', 'you revoke it'),
  ]
}

/**
 * The second half of a delegation or relay: sharing it, so the delegate finds
 * it. Two MultiVault transactions; neither is an approval.
 */
function shareSubstep(s: SaveStep, ctx: StepContext, what: 'delegation' | 'relay'): OpSubstep {
  const name = s.delegate ? ctx.nameOf(s.delegate) : 'your delegate'
  const cost = (wei: bigint | undefined) => (wei !== undefined ? fmt(wei) : '—')
  const payer = ctx.publisher ? 'paid by the publisher' : 'plus gas'
  return {
    key: 'share',
    title: `Share it with ${name}${ctx.publisher ? BY_PUBLISHER : BY_WALLET}`,
    summary: ctx.publisher
      ? `The Quest publisher checks the signed ${what} on chain, pins it to IPFS and publishes it on Intuition with its own wallet, where ${name} finds it. Not an approval: the ${what} is already valid once created.`
      : `Pins the signed ${what} to IPFS and publishes it on Intuition, where ${name} finds it. Not an approval: the ${what} is already valid once created.`,
    status: 'queued',
    children: [
      {
        key: 'atoms',
        title: `MultiVault createAtoms · ${cost(ctx.costs?.atom)} per atom, ${payer}`,
        summary: `Stores the signed ${what} as an atom, and ${name}’s account atom if it doesn’t exist yet.`,
        status: 'queued',
      },
      {
        key: 'triple',
        title: `MultiVault createTriples · ${cost(ctx.costs?.triple)}, ${payer}`,
        summary: ctx.publisher
          ? `The claim (${what}, delegates to, ${name}), with a small position of the publisher’s: it withdraws it once you revoke.`
          : `The claim (${what}, delegates to, ${name}).`,
        status: 'queued',
      },
    ],
  }
}

/** A save step as the panel shows it: a block per delegation, its parts below (create, then share). */
function stepView(step: SaveStep, ctx: StepContext): OpStep {
  const who = (a?: Address) => (a ? ctx.nameOf(a) : 'a voice you carry')
  const base = { key: step.id, status: 'queued' as const, lines: [] }
  switch (step.kind) {
    case 'revoke':
      return {
        ...base,
        title: `Revoke ${count(step.revoked?.length ?? 0, 'delegation', 'delegations')}`,
        lines: (step.revoked ?? []).map((d) =>
          line(ctx.nameOf(d.delegate), `${ctx.domainLabel(d.domainId)} · ${fmt(d.cap)} per quest`, 'withdraw'),
        ),
        substeps: [
          {
            key: 'create',
            title: `Create the revocation · ${SIGNED_HOW}`,
            summary: 'An operation of your delegation manager per delegation, each disabling it (DelegationManager disableDelegation).',
            status: 'queued',
          },
          {
            key: 'handle-ops',
            title: 'Send it · this browser’s key, no popup (EntryPoint handleOps)',
            summary: 'This browser’s key submits each operation and pays its gas from its own balance: no bundler is involved.',
            status: 'queued',
          },
        ],
      }
    case 'sign':
      return {
        ...base,
        title: `Delegation to ${who(step.delegate)}`,
        substeps: [
          {
            key: 'create',
            title: `Create the delegation · ${SIGNED_HOW}`,
            summary: `Your delegation manager → ${who(step.delegate)}’s: permission to vote with your voting account’s TRUST, under these rules.`,
            lines: rules(step, ctx),
            status: 'queued',
          },
          shareSubstep(step, ctx, 'delegation'),
        ],
      }
    case 'revoke-relay':
      return {
        ...base,
        title: `Revoke the relay of ${who(step.owner)}’s voice to ${who(step.delegate)}`,
        substeps: [
          {
            key: 'create',
            title: `Create the revocation · ${SIGNED_HOW}`,
            summary: `Your delegation manager revokes the relay it signed: ${who(step.delegate)} can no longer vote with ${who(step.owner)}’s voice.`,
            lines: [
              line('Quests', step.domainId ? ctx.domainLabel(step.domainId) : '—', 'withdraw'),
              line('Cap', step.cap !== undefined ? `${fmt(step.cap)} per quest` : '—', 'withdraw'),
            ],
            status: 'queued',
          },
          {
            key: 'handle-ops',
            title: 'Send it · this browser’s key, no popup (EntryPoint handleOps)',
            summary: 'This browser’s key submits the operation and pays its gas from its own balance.',
            status: 'queued',
          },
        ],
      }
    case 'relay':
      return {
        ...base,
        title: `Relay of ${who(step.owner)}’s voice to ${who(step.delegate)}`,
        substeps: [
          {
            key: 'create',
            title: `Create the relay · ${SIGNED_HOW}`,
            summary: `Your delegation manager → ${who(step.delegate)}’s: passes on the delegation ${who(step.owner)} gave you, under the same rules and within its cap.`,
            lines: rules(step, ctx).map((l) =>
              l.label === 'Credited to' ? line('Credited to', `${who(step.owner)}’s wallet, always`) : l,
            ),
            status: 'queued',
          },
          shareSubstep(step, ctx, 'relay'),
        ],
      }
  }
}

const isActive = (s: { status: OpSubstep['status'] }) => s.status === 'signing' || s.status === 'confirming'
const finished = (s: { status: OpSubstep['status'] }) => s.status === 'done' || s.status === 'skipped'

/** A part with transactions inside takes its status from them. */
function rollUpPart(part: OpSubstep): OpSubstep {
  const kids = part.children
  if (!kids || kids.length === 0) return part
  const current = kids.find(isActive)
  if (current) return { ...part, status: current.status, detail: current.detail }
  if (kids.every((k) => k.status === 'skipped')) return { ...part, status: 'skipped', note: 'Already on Intuition', detail: undefined }
  if (kids.every(finished)) return { ...part, status: 'done', detail: undefined }
  // pinning runs before its first transaction: keep the part's own state
  return part
}

/** The step's status: from its parts' (the active one, else done when all are finished). */
function rollUp(step: OpStep): OpStep {
  const parts = (step.substeps ?? []).map(rollUpPart)
  const current = parts.find(isActive)
  if (current) return { ...step, substeps: parts, status: current.status, detail: current.detail }
  if (parts.length > 0 && parts.every(finished)) return { ...step, substeps: parts, status: 'done', detail: undefined }
  return { ...step, substeps: parts, detail: undefined }
}

/** Applies `patch` to the part or transaction named `key`, wherever it sits. */
function patchKey(parts: OpSubstep[], key: string, patch: (s: OpSubstep) => OpSubstep): OpSubstep[] {
  return parts.map((p) =>
    p.key === key ? patch(p) : p.children ? { ...p, children: p.children.map((c) => (c.key === key ? patch(c) : c)) } : p,
  )
}

/** Everything still confirming is done once the next wallet action starts. */
function settle(parts: OpSubstep[]): OpSubstep[] {
  const done = (s: OpSubstep): OpSubstep => (isActive(s) ? { ...s, status: 'done', detail: undefined } : s)
  return parts.map((p) => (p.children ? { ...p, children: p.children.map(done) } : done(p)))
}

/** One progress event applied to its step. */
function applyEvent(step: OpStep, event: SaveProgressEvent): OpStep {
  let parts = step.substeps ?? []
  switch (event.phase) {
    case 'signature':
      parts = patchKey(parts, 'create', (s) => ({
        ...s,
        status: 'signing',
        detail: event.by === 'browser' ? 'Signing in this browser…' : 'Sign in your wallet…',
      }))
      break
    case 'publisher':
      parts = patchKey(settle(parts), 'share', (s) => ({ ...s, status: 'confirming', detail: 'The Quest publisher is publishing it…' }))
      break
    case 'self-publish':
      // the publisher is unavailable: the wallet pays and confirms the transactions
      parts = patchKey(parts, 'share', (s) => ({
        ...s,
        title: s.title.replace(BY_PUBLISHER, BY_WALLET),
        summary: `${event.reason} ${s.summary ?? ''}`,
        children: s.children?.map((c) => ({ ...c, title: c.title.replace('paid by the publisher', 'plus gas') })),
      }))
      break
    case 'pin':
      parts = patchKey(settle(parts), 'share', (s) => ({ ...s, status: 'confirming', detail: 'Pinning to IPFS…' }))
      break
    case 'publish-plan':
      parts = patchKey(parts, 'atoms', (s) =>
        !event.atoms
          ? { ...s, status: 'skipped', note: 'Already on Intuition' }
          : event.atoms.includes('account')
            ? s
            : { ...s, summary: s.summary?.replace(/, and .*? if it doesn’t exist yet/, '') },
      )
      if (!event.triple) parts = patchKey(parts, 'triple', (s) => ({ ...s, status: 'skipped', note: 'Already on Intuition' }))
      break
    case 'transaction':
      parts = patchKey(settle(parts), event.part, (s) => ({ ...s, status: 'signing', detail: 'Confirm in your wallet…' }))
      break
    case 'confirming':
      // what ran before (a signature in this browser, an earlier transaction) has finished
      parts = patchKey(settle(parts), event.part, (s) => ({ ...s, status: 'confirming', detail: 'Confirming on-chain…', hash: event.hash }))
      break
    case 'done': {
      const done = (s: OpSubstep): OpSubstep => (s.status === 'skipped' ? s : { ...s, status: 'done', detail: undefined })
      parts = parts.map((p) => ({ ...done(p), children: p.children?.map(done) }))
      break
    }
  }
  return rollUp({ ...step, substeps: parts })
}

/** The failure, on the part (and transaction) that was running, or the step's first waiting one. */
function failStep(step: OpStep, message: string): OpStep {
  const parts = step.substeps ?? []
  const at = parts.findIndex(isActive)
  const failedAt = at >= 0 ? at : parts.findIndex((s) => s.status === 'queued')
  if (failedAt < 0) return { ...step, status: 'failed', detail: undefined, error: message }
  const fail = (s: OpSubstep): OpSubstep => {
    const kid = s.children?.findIndex(isActive) ?? -1
    return {
      ...s,
      status: 'failed',
      detail: undefined,
      error: kid >= 0 ? undefined : message,
      children: s.children?.map((c, i) =>
        i === kid ? { ...c, status: 'failed', detail: undefined, error: message } : c.status === 'queued' ? { ...c, status: 'skipped' } : c,
      ),
    }
  }
  return {
    ...step,
    status: 'failed',
    detail: undefined,
    substeps: parts.map((s, i) =>
      i === failedAt
        ? fail(s)
        : s.status === 'queued'
          ? { ...s, status: 'skipped', children: s.children?.map((c) => ({ ...c, status: 'skipped' as const })) }
          : s,
    ),
  }
}

function Person({ address, name, member }: { address: Address; name: string; member: boolean }) {
  const named = name !== shortAddress(address)
  return (
    <span className="flex min-w-0 items-center gap-3">
      <span aria-hidden className="h-8 w-8 shrink-0 rounded-full" style={{ background: addressGradient(address) }} />
      <span className={`truncate text-sm text-white ${named ? 'font-medium' : 'font-mono'}`} title={address}>
        {name}
      </span>
      {named && <span className="hidden shrink-0 font-mono text-xs text-white/40 sm:inline">{shortAddress(address)}</span>}
      {member && (
        <span className="shrink-0 rounded-full border border-ib-brand/30 bg-ib-brand/10 px-2 py-0.5 text-[11px] text-ib-brand">
          Member
        </span>
      )}
    </span>
  )
}

function RevokeButton({ label, action }: { label: string; action: () => Promise<void> }) {
  const { state, run } = useTxAction()
  return (
    <span className="flex flex-col items-end gap-1">
      <button type="button" className={pillCls} disabled={state.kind === 'busy'} onClick={() => run(action)} aria-label={label}>
        {state.kind === 'busy' ? 'Confirm in your wallet…' : 'Revoke'}
      </button>
      {state.kind === 'error' && <TxError message={state.message} />}
    </span>
  )
}

/**
 * "My delegates" (spec/plan/profile.md, ADR 0015): a total per quest, one
 * slider per delegate (shares sum to 100 %, cap = total × share), a domain per
 * delegation, the relays under each delegate, and revoke. Saving revokes what
 * changed and signs and publishes what is new, and passes on every voice the
 * wallet carries at the same shares (ADR 0017); the editor says how many
 * signatures that asks for before the first popup.
 */
export function MyDelegates({
  hook,
  funded,
  quests,
  isMember,
  signalSource,
}: {
  hook: MyDelegationsHook
  /** The voting account is set up and funded: signing is allowed (spec/plan/voting-account.md "Decided" 1). */
  funded: boolean
  quests: DomainQuest[]
  isMember: (address: string) => boolean
  /** What the signal on a delegate is read from (ADR 0021): every quest with its status and end date, the curve. */
  signalSource: { quests: ReadonlyArray<{ id: string; title: string; status: string; endDate: string }>; curveId: string }
}) {
  const { data, collectionId, publisher, save, revoke } = hook
  const live = data?.kind === 'found' ? data.delegations : null
  const [total, setTotal] = useState('')
  const [rows, setRows] = useState<EditRow[]>([])
  const [picked, setPicked] = useState('')
  // rows added in this session, counted: each new row's key, never reused after a removal
  const added = useRef(0)
  const { state, run, authenticated } = useTxAction()
  // the live panel of a save: every step, what it signs, where it stands
  const [opRun, setOpRun] = useState<OpRun | null>(null)
  const closePanel = useCallback(() => setOpRun(null), [])
  // a save that stopped midway (PR #21 review, finding 5): what landed, what is left, and the edit to resume
  const [stopped, setStopped] = useState<{ done: number; left: SaveLeft } | null>(null)
  const resume = useRef<{ total: string; rows: EditRow[] } | null>(null)
  const pickedAddress = isAddress(picked.trim()) ? getAddress(picked.trim()) : null
  // one query covers the delegates listed and the one being picked
  const signals = useDelegateSignals({
    ...signalSource,
    delegates: [...rows.map((r) => r.delegate), ...(pickedAddress ? [pickedAddress] : [])],
  })
  const signalView = (address: Address): SignalView =>
    signals.error ? { kind: 'error', message: signals.error.message.split('\n')[0] } : signals.isLoading ? { kind: 'loading' } : { kind: 'ready', signal: signals.signals[getAddress(address)] }
  // names instead of addresses, everywhere: the delegates, their relays, the owners of carried voices
  const found = data?.kind === 'found' ? data : null
  const { nameOf } = useAccountNames([
    ...rows.map((r) => r.delegate),
    ...(live ?? []).flatMap((d) => d.relays.flatMap((r) => [r.carrier, r.delegate])),
    ...(found?.voices ?? []).map((v) => v.owner),
    ...(found?.relays ?? []).map((r) => r.delegate),
  ])
  const protocol = useProtocolConfig()
  const costs = protocol.data ? { atom: protocol.data.atomCost, triple: protocol.data.tripleCost } : null

  // the editor restarts from chain state whenever the live delegations change
  const liveKey = live?.map((d) => d.hash).join(',') ?? ''
  useEffect(() => {
    if (!live) return
    // after a stopped save the edit stays as typed, its rows linked to what already landed
    const start = resume.current ?? fromLive(live)
    setTotal(start.total)
    setRows(start.rows)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveKey])

  if (!data) return <p className="text-sm text-white/50">Loading your delegates…</p>
  if (data.kind === 'predicate-missing') {
    return (
      <p role="status" className="rounded-xl border border-dashed border-white/10 px-5 py-6 text-sm text-white/55">
        Delegations are published on Intuition with the “{data.label}” predicate, which doesn’t exist on this network
        yet. Delegating opens once it is created.
      </p>
    )
  }
  if (!collectionId) return null

  const totalWei = toWei(total)
  const shares = Object.fromEntries(rows.map((r) => [r.key, r.percent]))
  const sum = Math.round(rows.reduce((s, r) => s + r.percent, 0) * 100) / 100
  const domainLabel = (id: Hex) =>
    id.toLowerCase() === collectionId.toLowerCase()
      ? 'Every quest'
      : (quests.find((q) => q.id.toLowerCase() === id.toLowerCase())?.title ?? shortAddress(id))
  const domainOptions = [
    { id: collectionId, title: 'Every quest' },
    ...quests,
    // a delegation limited to a quest no longer listed keeps its option
    ...rows
      .filter((r) => r.domainId.toLowerCase() !== collectionId.toLowerCase() && !quests.some((q) => q.id.toLowerCase() === r.domainId.toLowerCase()))
      .map((r) => ({ id: r.domainId, title: shortAddress(r.domainId) })),
  ]
  // what saving would do, as the hook will plan it: which live delegations it revokes, whether it signs, which relays
  const plan = planSave({ total: totalWei ?? 0n, rows, current: live ?? [], voices: data.voices, relays: data.relays })
  const revoking = new Set(plan.kind === 'ok' ? plan.revoke.map((d) => d.hash) : [])
  const changed = (r: EditRow) => !!r.current && revoking.has(r.current)
  const signs = plan.kind === 'ok' && plan.sign.length > 0
  const update = (key: string, patch: Partial<EditRow>) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)))

  const add = () => {
    if (!pickedAddress) return
    const key = `new:${(added.current += 1)}`
    setRows((prev) => [
      ...prev,
      { key, delegate: pickedAddress, percent: Math.max(0, Math.round((100 - sum) * 100) / 100), domainId: collectionId },
    ])
    setPicked('')
  }

  // the steps saving runs, in order, as the hook reports them
  const ownerOf = (voiceHash: Hex) => data.voices.find((v) => v.hash.toLowerCase() === voiceHash.toLowerCase())?.owner
  const steps = plan.kind === 'ok' ? saveSteps(plan, ownerOf, { publisher: !!publisher, manager: true }) : []
  const stepCtx: StepContext = { nameOf, domainLabel, costs, publisher: !!publisher }
  // what the wallet is asked for: only the sharing, when no Quest publisher shares (this browser's key signs and revokes)
  const asked = {
    signatures: steps.reduce((n, s) => n + s.signatures, 0),
    transactions: steps.reduce((n, s) => n + s.transactions, 0),
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    // nothing to show (or a login first): the button's own error line is enough
    if (steps.length === 0 || !authenticated) {
      run(async () => void (await save({ total: totalWei ?? 0n, rows })))
      return
    }
    const submitted = { total, rows }
    setStopped(null)
    setOpRun({ steps: steps.map((s) => stepView(s, stepCtx)), status: 'running' })
    const onProgress = (id: SaveStepId, event: SaveProgressEvent) =>
      setOpRun((prev) => prev && { ...prev, steps: prev.steps.map((s) => (s.key === id ? applyEvent(s, event) : s)) })
    run(async () => {
      try {
        const outcome = await save({ total: totalWei ?? 0n, rows }, onProgress)
        if (outcome.kind === 'interrupted') {
          const resumed = submitted.rows.map((r, i) => ({ ...outcome.rows[i], key: r.key }))
          resume.current = { total: submitted.total, rows: resumed }
          setTotal(submitted.total)
          setRows(resumed)
          setStopped({ done: outcome.done, left: outcome.left })
          throw new Error(`Stopped: ${outcome.message}`)
        }
        resume.current = null
        setOpRun((prev) => prev && { ...prev, status: 'done' })
      } catch (error) {
        const raw = error instanceof Error ? error.message : String(error)
        const message = /user (rejected|denied)/i.test(raw) ? 'You cancelled it in your wallet.' : raw.split('\n')[0]
        setOpRun((prev) => {
          if (!prev) return prev
          // the step in the wallet failed; one failing before any step (a check) is shown on the first
          const active = prev.steps.findIndex((s) => s.status === 'signing' || s.status === 'confirming')
          const failedAt = active >= 0 ? active : prev.steps.findIndex((s) => s.status === 'queued')
          return {
            status: 'failed',
            steps: prev.steps.map((s, i) =>
              i === failedAt
                ? failStep(s, message)
                : s.status === 'queued'
                  ? { ...s, status: 'skipped', substeps: s.substeps?.map((x) => ({ ...x, status: 'skipped' as const })) }
                  : s,
            ),
          }
        })
        throw error
      }
    })
  }

  return (
    <form onSubmit={onSubmit} className="rounded-2xl border border-white/10 bg-ib-card p-4 text-white sm:p-6">
      <div className="w-48">
        <Field id="delegates-total" label={`Total per quest (${CURRENCY_SYMBOL})`} hint="The most your delegates spend for you on one quest, all together.">
          <input
            id="delegates-total"
            inputMode="decimal"
            className={`${inputCls} font-mono`}
            value={total}
            onChange={(e) => setTotal(e.target.value)}
            aria-invalid={totalWei === null && total.trim() !== ''}
          />
        </Field>
      </div>

      {rows.length === 0 ? (
        <p className="mt-5 rounded-xl border border-dashed border-white/10 px-5 py-6 text-center text-sm text-white/55">
          No delegates yet. Add someone below: they will vote for you, with their own split, on the quests you choose.
        </p>
      ) : (
        <ul className="mt-5 space-y-3">
          {rows.map((r) => {
            const given = live?.find((l) => l.hash === r.current)
            const cap = totalWei !== null ? capOf(totalWei, r.percent) : null
            return (
              <li key={r.key} className="rounded-xl border border-white/10 bg-white/[0.02] p-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <Person address={r.delegate} name={nameOf(r.delegate)} member={isMember(r.delegate)} />
                  <div className="flex items-center gap-2">
                    {given && !changed(r) && <span className="text-xs text-white/45">Signed</span>}
                    {given && changed(r) && <span className="text-xs text-amber-400">Saving revokes and re-signs it</span>}
                    {!given && <span className="text-xs text-white/45">New</span>}
                    {given ? (
                      <RevokeButton label={`Revoke the delegation to ${r.delegate}`} action={() => revoke(given)} />
                    ) : (
                      <button
                        type="button"
                        className={pillCls}
                        onClick={() => setRows((prev) => prev.filter((x) => x.key !== r.key))}
                        aria-label={`Remove ${r.delegate}`}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-4">
                  <label className="flex shrink-0 items-center gap-2 text-sm text-white/60">
                    Quests
                    <select
                      value={r.domainId}
                      onChange={(e) => update(r.key, { domainId: e.target.value as Hex /* an option value: a term id */ })}
                      className="rounded-full border border-white/10 bg-ib-card px-3 py-1.5 text-sm text-white focus:border-ib-brand/50 focus:outline-none focus:ring-2 focus:ring-ib-brand/30"
                    >
                      {domainOptions.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.title}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="min-w-[240px] flex-1" role="group" aria-label={`Share of ${r.delegate}`}>
                    <MultiSlider
                      slider={{
                        id: r.key,
                        value: r.percent,
                        onChange: (value: number) => update(r.key, { percent: clampShare(shares, r.key, value) }),
                      }}
                    />
                  </div>
                  <span className="font-mono text-sm tabular-nums text-white/80">
                    {cap !== null ? `${fmt(cap)} per quest` : '—'}
                  </span>
                </div>
                <div className="mt-3 pl-11">
                  <DelegateSignal view={signalView(r.delegate)} />
                </div>
                {given && given.relays.length > 0 && (
                  <ul className="mt-2 space-y-1 pl-11 text-xs text-white/55">
                    {given.relays.map((relay) => (
                      <li key={relay.hash}>
                        <span title={relay.carrier}>{nameOf(relay.carrier)}</span> relayed it to{' '}
                        <span title={relay.delegate}>{nameOf(relay.delegate)}</span>, {domainLabel(relay.domainId)}, cap{' '}
                        <span className="font-mono">{fmt(relay.cap)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            )
          })}
        </ul>
      )}

      <div className="mt-5 flex flex-wrap items-end gap-3">
        <div className="min-w-[280px] flex-1">
          <label htmlFor="delegate-picker" className="mb-1.5 block text-sm font-medium text-white">
            Add a delegate
          </label>
          <AccountPicker
            id="delegate-picker"
            value={picked}
            onChange={setPicked}
            statusOf={(a) => (isMember(a) ? 'member' : undefined)}
            membersFirst
            invalid={picked.trim() !== '' && !pickedAddress}
          />
          {pickedAddress && (
            <div className="mt-2">
              <DelegateSignal view={signalView(pickedAddress)} />
            </div>
          )}
        </div>
        <button
          type="button"
          className={pillCls}
          onClick={add}
          disabled={
            !pickedAddress ||
            rows.some((r) => isAddressEqual(r.delegate, pickedAddress) && r.domainId.toLowerCase() === collectionId.toLowerCase())
          }
        >
          Add
        </button>
      </div>

      <div className="mt-6 space-y-3 border-t border-white/5 pt-4">
        <p className={`text-sm ${rows.length > 0 && sum !== 100 ? 'text-amber-400' : 'text-white/55'}`}>
          Shares: <span className="font-mono tabular-nums">{sum} %</span>
          {rows.length > 0 && sum !== 100 && ' — they must add up to 100 %.'}
        </p>
        <p className="max-w-[70ch] text-xs leading-relaxed text-white/45">
          A signed delegation cannot be modified. Saving a changed share or quest revokes the old delegation and signs a
          new one. This browser’s key signs and revokes for your delegation manager, with no popup; revoking spends a
          little of its gas.
          {publisher
            ? ' The Quest publisher then publishes each new delegation on Intuition, at its cost, where your delegate finds it.'
            : ' Each new delegation then takes up to two transactions to publish it on Intuition, where your delegate finds it.'}
          {data.voices.length > 0 &&
            ' The voices you carry go to your delegates at the same shares: one relay per voice and delegate, signed and published the same way.'}
        </p>
        {plan.kind === 'invalid' && rows.length > 0 && sum === 100 && (
          <p role="status" className="text-sm text-amber-400">
            {plan.reason}
          </p>
        )}
        {plan.kind === 'ok' && steps.length > 0 && asked.signatures === 0 && asked.transactions === 0 && (
          <p role="status" className="text-sm text-white/80">
            Saving asks your wallet for nothing: this browser signs and the Quest publisher shares.
          </p>
        )}
        {plan.kind === 'ok' && asked.signatures === 0 && asked.transactions > 0 && (
          <p role="status" className="text-sm text-white/80">
            Saving asks for no signature, then{' '}
            <span className="font-mono tabular-nums">{asked.transactions}</span>{' '}
            {asked.transactions === 1 ? 'transaction' : 'transactions'} to send the revocations.
          </p>
        )}
        {plan.kind === 'ok' && asked.signatures > 0 && (
          <p role="status" className="text-sm text-white/80">
            Saving asks for <span className="font-mono tabular-nums">{asked.signatures}</span>{' '}
            {asked.signatures === 1 ? 'signature' : 'signatures'} ({cost(plan)})
            {asked.transactions > 0 ? (
              <>
                , then up to <span className="font-mono tabular-nums">{asked.transactions}</span>{' '}
                {asked.transactions === 1 ? 'transaction' : 'transactions'}.
              </>
            ) : (
              ', and no transaction: the Quest publisher shares them.'
            )}
          </p>
        )}
        {steps.length > 0 && (
          <details className="group rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2">
            <summary className="cursor-pointer text-sm text-white/70 hover:text-white">
              Show each step and what you sign
            </summary>
            <ol className="mt-3 space-y-3">
              {steps.map((s, i) => (
                <li key={s.id}>
                  <OpStepBlock step={stepView(s, stepCtx)} index={i} live={false} />
                </li>
              ))}
            </ol>
          </details>
        )}
        {!funded && (
          <p role="status" className="text-sm text-amber-400">
            Set up and fund your voting account above before you sign a delegation.
          </p>
        )}
        <SubmitButton busy={state.kind === 'busy'} authenticated={authenticated} disabled={!funded && signs}>
          {stopped ? 'Retry the remaining steps' : live && live.length > 0 ? 'Save changes' : 'Sign and publish'}
        </SubmitButton>
        {state.kind === 'error' && <TxError message={state.message} />}
        {stopped && state.kind !== 'busy' && (
          <p role="status" className="text-sm text-white/80">
            <span className="font-mono tabular-nums">{stopped.done}</span> {stopped.done === 1 ? 'step' : 'steps'} landed and
            stay on chain. Left: {leftLine(stopped.left)}. Retrying runs only these.
          </p>
        )}
        {state.kind === 'done' && <p className="text-sm text-ib-brand">Saved. Your delegates can find their delegations on Intuition.</p>}
      </div>
      {opRun && <PendingOperationsPanel run={opRun} onClose={closePanel} labels={SAVE_LABELS} />}
    </form>
  )
}
