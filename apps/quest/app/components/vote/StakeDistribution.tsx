import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { ClaimPosition, toast } from '@0xintuition/buildproof_ui'

import { VotingAccountSetup } from '@components/profile/VotingAccountSetup'
import { CURRENCY_SYMBOL } from '@consts/general'
import { useAccountSetup } from '@lib/hooks/useAccountSetup'
import { useAuth } from '@lib/hooks/useAuth'
import { castOutcome, useOwnVote } from '@lib/hooks/useOwnVote'
import { useQuestAtom } from '@lib/hooks/useQuests'
import {
  sharesOf,
  useMultivault,
  useProtocolConfig,
  vaultOf,
  type GetTriplesWithPositionsData,
  type TripleWithPositions,
} from '@lib/intuition'
import { refreshAfterTx } from '@lib/intuition/indexer'
import { useQueryClient } from '@tanstack/react-query'
import { Subject } from 'rxjs'
import { distinctUntilChanged } from 'rxjs/operators'
import { createPortal } from 'react-dom'
import { formatUnits, parseEther, type Hex } from 'viem'

import { calculateStakeValue } from './CalcuateStakeValue'
import {
  handleSliderChange as handleSliderChangeWithValidation,
  resetAllSliders as resetAllSlidersWithValidation,
  resetSingleSlider as resetSingleSliderWithValidation,
} from './handleSliderChange'
import {
  PendingOperationsPanel,
  type OpLine,
  type OpRun,
  type OpStep,
} from './PendingOperationsPanel'
import { sortItems } from './sortItems'
import type { VoteItem } from './types'
import { VotingPageView } from './VotingPageView'

/** Per-claim figures shown instead of the global ones (e.g. members only). */
export type RowStats = {
  tvlFor: bigint
  tvlAgainst: bigint
  numFor: number
  numAgainst: number
}

interface VotingPageProps {
  triplesData: GetTriplesWithPositionsData | undefined
  userAddress: string | undefined
  /**
   * Ranking perspective: claim ids in display order, and optionally the figures
   * to show per claim. Without it, rows follow the user's sliders, then TVL.
   */
  ranking?: {
    /** identifies the perspective: the sliders are re-filled when it changes */
    key: string
    order: string[]
    stats?: Map<string, RowStats>
    /**
     * Slider values (−100…100) to start from in this perspective, e.g. how
     * everyone voted. Still editable: they are a suggested vote. Omitted: the
     * user's own positions.
     */
    preset?: Record<string, number>
  }
  /** shared-claim line above the list (default: quest entries) */
  claimHint?: { noun: string; stakes: string }
  /** The vote has ended: the cards show the percentages, nothing can be moved or submitted. */
  closed?: boolean
  /** Extra content at the bottom of each card, by the claim's triple id. */
  renderExtra?: (tripleId: string) => React.ReactNode
  /** Closed only: content beside each card's percentage, by the claim's triple id. */
  renderBeside?: (tripleId: string) => React.ReactNode
  /** The quest's atom: votes go through this browser's key when the account is set up (ADR 0070). */
  questId?: string
}

/** User's position on a triple, valued in assets (wei) via the share price. */
const userPositionOf = (triple: TripleWithPositions) => {
  const forShares = sharesOf(triple.positions)
  const againstShares = sharesOf(triple.counter_positions)
  const forPrice = vaultOf(triple.term)?.current_share_price ?? '0'
  const againstPrice = vaultOf(triple.counter_term)?.current_share_price ?? '0'
  const forWei = BigInt(calculateStakeValue(forShares.toString(), forPrice))
  const againstWei = BigInt(
    calculateStakeValue(againstShares.toString(), againstPrice),
  )
  return { forShares, againstShares, forWei, againstWei }
}

const weiToNumber = (wei: bigint) => Number(formatUnits(wei, 18))

/** Sum of the user's existing positions (both sides) across all triples, in TRUST. */
const totalUserStake = (triples: TripleWithPositions[]) =>
  triples.reduce((total, triple) => {
    const { forWei, againstWei } = userPositionOf(triple)
    return total + weiToNumber(forWei) + weiToNumber(againstWei)
  }, 0)

export const StakeDistribution = ({
  triplesData,
  userAddress,
  ranking,
  claimHint,
  closed = false,
  renderExtra,
  renderBeside,
  questId,
}: VotingPageProps) => {
  const [selectedTab, setSelectedTab] = useState('voting')
  const [currentPage, setCurrentPage] = useState(1)
  const [rowsPerPage, setRowsPerPage] = useState(10)
  const currency = CURRENCY_SYMBOL

  const queryClient = useQueryClient()
  const { depositBatch, redeemBatch, isPending } = useMultivault()
  const { authenticated, login } = useAuth()
  const { data: protocolConfig } = useProtocolConfig()
  // the own vote through the delegation manager (ADR 0070): its key casts it, the setup first opens at a first vote (ADR 0072)
  const { atom: questAtom } = useQuestAtom(questId)
  const ownVote = useOwnVote({ questId: questId as Hex | undefined /* the route's quest id: a 32-byte term id */, meta: questAtom?.as_subject_triples })
  const setup = useAccountSetup()
  const [showSetup, setShowSetup] = useState(false)
  const [topUp, setTopUp] = useState<{ need: bigint; have: bigint } | null>(null)

  // Total amount (in TRUST) the user wants to have staked on this quest.
  // Starts at the value of their existing positions.
  const [ethAmount, setEthAmount] = useState(() => {
    const total = totalUserStake(triplesData?.triples ?? [])
    // 6 decimals: readable in the input; rounding noise is below the
    // minimum-deposit threshold, so it never creates phantom changes
    return total > 0 ? Number(total.toFixed(6)).toString() : '0.01'
  })

  // Initial slider values = share of each existing position in the total
  const initialSliderValues = (() => {
    if (!triplesData?.triples) return {}
    const totalEth = Number(ethAmount)
    if (totalEth === 0) return {}

    return triplesData.triples.reduce(
      (values, triple) => {
        const { forWei, againstWei } = userPositionOf(triple)
        if (forWei > 0n) {
          values[triple.term_id] = (weiToNumber(forWei) / totalEth) * 100
        } else if (againstWei > 0n) {
          values[triple.term_id] = -(weiToNumber(againstWei) / totalEth) * 100
        }
        return values
      },
      {} as { [key: string]: number },
    )
  })()

  const [sliderValues, setSliderValues] = useState(initialSliderValues)
  const [debouncedSliderValues, setDebouncedSliderValues] =
    useState(initialSliderValues)

  const [sortedItemIds, setSortedItemIds] = useState<string[]>([])

  // Switching perspective pre-fills the sliders with that perspective's votes
  // (or the user's own positions); the user then adjusts and submits.
  const presetKey = ranking?.key
  const preset = ranking?.preset
  const presetReady = !ranking || ranking.key === 'mine' || !!preset
  useEffect(() => {
    if (!presetReady) return
    const values = preset ?? initialSliderValues
    setSliderValues(values)
    setDebouncedSliderValues(values)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presetKey, presetReady, !!preset])

  const sliderSubject = useRef(new Subject<{ id: string; value: number }>())

  // Transform the GraphQL data into our VoteItem format
  const data: VoteItem[] = useMemo(() => {
    if (!triplesData?.triples) return []

    return triplesData.triples.map((triple) => {
      const forVault = vaultOf(triple.term)
      const againstVault = vaultOf(triple.counter_term)
      const { forShares, againstShares, forWei, againstWei } =
        userPositionOf(triple)

      const override = ranking?.stats?.get(triple.term_id)
      const tvlFor = override?.tvlFor ?? BigInt(forVault?.total_assets ?? '0')
      const tvlAgainst =
        override?.tvlAgainst ?? BigInt(againstVault?.total_assets ?? '0')
      const numFor = override?.numFor ?? forVault?.position_count ?? 0
      const numAgainst =
        override?.numAgainst ?? againstVault?.position_count ?? 0

      let positionDirection
      let userPosition: string | undefined
      let userShares: string | undefined
      if (againstShares > 0n) {
        positionDirection = ClaimPosition.claimAgainst
        userShares = againstShares.toString()
        userPosition = againstWei.toString()
      } else if (forShares > 0n) {
        positionDirection = ClaimPosition.claimFor
        userShares = forShares.toString()
        userPosition = forWei.toString()
      }

      return {
        id: triple.term_id as Hex,
        counterTermId: triple.counter_term_id as Hex,
        numPositionsFor: numFor,
        numPositionsAgainst: numAgainst,
        totalTVL: (tvlFor + tvlAgainst).toString(),
        tvlFor: tvlFor.toString(),
        tvlAgainst: tvlAgainst.toString(),
        currency,
        subject: triple.subject?.label ?? '',
        subjectDescription: triple.subject?.value?.thing?.description || undefined,
        subjectUrl: triple.subject?.value?.thing?.url || undefined,
        predicate: triple.predicate?.label ?? '',
        object: triple.object?.label ?? '',
        votesCount: numFor + numAgainst,
        userShares,
        userPosition,
        positionDirection,
        forSharePrice: forVault?.current_share_price ?? '0',
        againstSharePrice: againstVault?.current_share_price ?? '0',
      }
    })
  }, [triplesData, currency, ranking?.stats])

  const itemsById = useMemo(
    () => new Map(data.map((item) => [item.id as string, item])),
    [data],
  )

  useEffect(() => {
    const subscription = sliderSubject.current
      .pipe(
        distinctUntilChanged(
          (prev, curr) => prev.id === curr.id && prev.value === curr.value,
        ),
      )
      .subscribe(({ id, value }) => {
        setDebouncedSliderValues((prev) => ({
          ...prev,
          [id]: value,
        }))
      })

    return () => subscription.unsubscribe()
  }, [])

  // Order set by drag and drop; cleared when the perspective changes.
  const [manualOrder, setManualOrder] = useState<string[] | null>(null)
  useEffect(() => setManualOrder(null), [presetKey])

  const rankingKey = ranking?.order.join(',')
  useEffect(() => {
    if (manualOrder) {
      const known = new Set(manualOrder)
      setSortedItemIds([
        ...manualOrder.filter((id) => itemsById.has(id)),
        ...data.filter((d) => !known.has(d.id)).map((d) => d.id),
      ])
      return
    }
    if (ranking?.order.length) {
      const index = new Map(ranking.order.map((id, i) => [id, i]))
      const sorted = [...data].sort(
        (a, b) => (index.get(a.id) ?? Infinity) - (index.get(b.id) ?? Infinity),
      )
      setSortedItemIds(sorted.map((item) => item.id))
      return
    }
    const sorted = sortItems(data, debouncedSliderValues)
    setSortedItemIds(sorted.map((item) => item.id))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSliderValues, data, rankingKey, manualOrder])

  const sortedItems = useMemo(() => {
    return sortedItemIds
      .map((id) => itemsById.get(id))
      .filter(Boolean) as VoteItem[]
  }, [itemsById, sortedItemIds])

  const paginatedItems = useMemo(() => {
    const startIndex = (currentPage - 1) * rowsPerPage
    return sortedItems.slice(startIndex, startIndex + rowsPerPage)
  }, [sortedItems, currentPage, rowsPerPage])

  /**
   * Drag and drop: move a claim to another position (index within the page).
   * Each position keeps its share and the claims trade places: moving #3 to
   * the top gives it #1's share, and #1, #2 move down one slot with theirs.
   */
  const moveItem = (id: string, toIndexInPage: number) => {
    const order = sortedItemIds
    const from = order.indexOf(id)
    const to = Math.max(
      0,
      Math.min(order.length - 1, (currentPage - 1) * rowsPerPage + toIndexInPage),
    )
    if (from < 0 || from === to) return
    const next = [...order]
    next.splice(from, 1)
    next.splice(to, 0, id)
    const shares = order.map((oid) => sliderValues[oid] ?? 0)
    const values = Object.fromEntries(
      next.map((nid, i) => [nid, shares[i]] as const).filter(([, v]) => v !== 0),
    )
    setManualOrder(next)
    setSortedItemIds(next)
    setSliderValues(values)
    setDebouncedSliderValues(values)
  }

  const totalPages = useMemo(
    () => Math.max(1, Math.ceil(sortedItems.length / rowsPerPage)),
    [sortedItems.length, rowsPerPage],
  )

  const tabs = [
    { value: 'overview', label: 'Overview' },
    { value: 'voting', label: 'Voting' },
    { value: 'results', label: 'Results' },
  ]

  const handleAmountChange = (value: string) => {
    const newAmountNum = Number(value)

    const oldAmount = ethAmount
    setEthAmount(value)

    // Keep existing allocations' absolute amounts: rescale their percentages
    if (Object.keys(sliderValues).length > 0 && newAmountNum > 0) {
      const ratio = Number(oldAmount) / newAmountNum
      const newSliderValues = Object.entries(sliderValues).reduce(
        (acc, [id, v]) => {
          acc[id] = Math.round(v * ratio * 100) / 100
          return acc
        },
        {} as { [key: string]: number },
      )
      setSliderValues(newSliderValues)
      setDebouncedSliderValues(newSliderValues)
    }
  }

  const totalAbsoluteValue = useMemo(() => {
    const total = Object.values(sliderValues).reduce(
      (sum, value) => sum + Math.abs(value),
      0,
    )
    return Math.round(total * 100) / 100
  }, [sliderValues])

  /**
   * Pending changes: compare each slider's target with the user's current
   * position on that claim.
   *  - slider at 0 / removed (✕) with a position → withdraw it all
   *  - same side, lower                            → partial withdrawal
   *  - same side, higher                           → deposit the difference
   *  - other side (flip)                           → withdraw all, then deposit
   *    the target on the new side (V2 forbids holding both sides at once)
   * Differences smaller than the protocol minimum deposit (or 1% of the
   * position) are treated as rounding noise and ignored.
   */
  const plan = useMemo(() => {
    const totalWei = (() => {
      try {
        return parseEther(ethAmount || '0')
      } catch {
        return 0n
      }
    })()
    const minDeposit = protocolConfig?.minDeposit ?? 0n
    type Line = Omit<OpLine, 'label'>
    const redeems: Array<{ termId: Hex; shares: bigint | 'max'; label: string; line: Line }> = []
    const deposits: Array<{ termId: Hex; side: 'for' | 'against'; assets: bigint; label: string; line: Line }> = []
    const skipped: string[] = []
    const notes: Record<string, { text: string; kind: 'withdraw' | 'flip' | 'add' }> = {}
    const fmt = (wei: bigint) =>
      `${Number(formatUnits(wei, 18)).toFixed(4).replace(/\.?0+$/, '')} ${currency}`
    let withdrawals = 0
    let flips = 0

    for (const item of data) {
      const label = item.subject
      const slider = sliderValues[item.id] || 0
      const bps = BigInt(Math.floor(Math.abs(slider) * 100)) // 1% = 100 bps
      const target = (totalWei * bps) / 10_000n
      const targetSide = slider > 0 ? 'for' : slider < 0 ? 'against' : null
      const current = BigInt(item.userPosition ?? '0')
      const shares = BigInt(item.userShares ?? '0')
      const currentSide =
        shares === 0n
          ? null
          : item.positionDirection === ClaimPosition.claimAgainst
            ? 'against'
            : 'for'
      const currentTerm = currentSide === 'against' ? item.counterTermId : item.id
      const targetTerm = targetSide === 'against' ? item.counterTermId : item.id
      const noise = current / 100n > minDeposit ? current / 100n : minDeposit

      if (currentSide && (targetSide === null || target === 0n)) {
        redeems.push({
          termId: currentTerm,
          shares: 'max',
          label,
          line: { kind: 'withdraw', text: `withdraw all ${currentSide.toUpperCase()} (${fmt(current)})` },
        })
        withdrawals++
        notes[item.id] = {
          kind: 'withdraw',
          text: `Pending withdrawal: your whole ${currentSide.toUpperCase()} position (${fmt(current)})`,
        }
        continue
      }
      if (!targetSide) continue

      if (currentSide && currentSide !== targetSide) {
        redeems.push({
          termId: currentTerm,
          shares: 'max',
          label,
          line: { kind: 'flip', text: `withdraw all ${currentSide.toUpperCase()} (${fmt(current)}) — flip` },
        })
        flips++
        notes[item.id] = {
          kind: 'flip',
          text: `Pending flip: withdraw ${fmt(current)} ${currentSide.toUpperCase()}, then stake ${fmt(target)} ${targetSide.toUpperCase()}`,
        }
        if (target >= minDeposit)
          deposits.push({
            termId: targetTerm,
            side: targetSide,
            assets: target,
            label,
            line: { kind: 'flip', text: `stake ${fmt(target)} ${targetSide.toUpperCase()} — flip` },
          })
        else skipped.push(`${label} (below the ${formatUnits(minDeposit, 18)} ${currency} minimum)`)
        continue
      }

      const diff = target - current
      if (diff > 0n) {
        if (diff >= minDeposit) {
          deposits.push({
            termId: targetTerm,
            side: targetSide,
            assets: diff,
            label,
            line: { kind: 'add', text: `${currentSide ? 'add' : 'stake'} ${fmt(diff)} ${targetSide.toUpperCase()}` },
          })
          notes[item.id] = {
            kind: 'add',
            text: `${currentSide ? 'Adding' : 'Staking'} ${fmt(diff)} ${targetSide.toUpperCase()}${currentSide ? ` (total ${fmt(target)})` : ''}`,
          }
        }
        else if (!currentSide)
          skipped.push(`${label} (below the ${formatUnits(minDeposit, 18)} ${currency} minimum)`)
      } else if (-diff > noise && current > 0n) {
        // partial withdrawal, in shares proportional to the assets to remove
        redeems.push({
          termId: currentTerm,
          shares: (shares * -diff) / current,
          label,
          line: { kind: 'withdraw', text: `withdraw ${fmt(-diff)} of ${fmt(current)} ${targetSide.toUpperCase()}` },
        })
        withdrawals++
        notes[item.id] = {
          kind: 'withdraw',
          text: `Pending withdrawal: ${fmt(-diff)} of your ${fmt(current)} ${targetSide.toUpperCase()} position`,
        }
      }
    }
    return { redeems, deposits, skipped, withdrawals, flips, notes }
  }, [data, sliderValues, ethAmount, protocolConfig, currency])

  const hasChanges = plan.redeems.length > 0 || plan.deposits.length > 0
  const [run, setRun] = useState<OpRun | null>(null)
  const closeRun = useCallback(() => setRun(null), [])
  const running = run?.status === 'running'
  // After a successful update the indexer needs a few seconds to show the new
  // positions; until then the plan would show the same changes as still pending.
  const [syncing, setSyncing] = useState(false)
  const hasChangesRef = useRef(hasChanges)
  hasChangesRef.current = hasChanges
  // Not connected: the button opens the wallet modal instead of submitting.
  const needsWallet = !authenticated || !userAddress
  const canSubmit = needsWallet
    ? true
    : hasChanges && totalAbsoluteValue <= 100 && !isPending && !running && !syncing
  const hasPositions = data.some((item) => !!item.userShares)

  const submitLabel = (() => {
    if (needsWallet) return 'Connect wallet to vote'
    if (syncing) return 'Syncing your new positions…'
    if (totalAbsoluteValue > 100) return `${totalAbsoluteValue}% allocated (max 100%)`
    if (!hasChanges) return 'No changes to submit'
    const parts: string[] = []
    const newVotes = plan.deposits.length - plan.flips
    if (newVotes > 0) parts.push(`${newVotes} vote${newVotes > 1 ? 's' : ''}`)
    if (plan.flips > 0) parts.push(`${plan.flips} flip${plan.flips > 1 ? 's' : ''}`)
    if (plan.withdrawals > 0)
      parts.push(`${plan.withdrawals} withdrawal${plan.withdrawals > 1 ? 's' : ''}`)
    return `${hasPositions ? 'Update vote' : 'Submit vote'} (${parts.join(', ')})`
  })()

  const guardedSliderChange = (id: string, value: number) => {
    handleSliderChangeWithValidation(id, value, sliderValues, setSliderValues)
    return true
  }

  const handleSubmit = async () => {
    if (needsWallet) {
      login()
      return
    }
    if (!userAddress || !hasChanges || running) return
    // the setup is blocking: a first vote opens it, and cancelling it sends nothing (ADRs 0034, 0072)
    if (questId && setup.status.kind === 'read' && !setup.status.setup.ready) {
      setShowSetup(true)
      return
    }
    setTopUp(null)
    if (plan.skipped.length > 0) {
      toast.warning(`Skipped: ${plan.skipped.join(', ')}`)
    }

    // Snapshot the plan: positions refetch while this runs.
    const snapshot = plan
    const steps: OpStep[] = []
    if (snapshot.redeems.length > 0) {
      steps.push({
        key: 'withdraw',
        title: `Withdraw from ${snapshot.redeems.length} claim${snapshot.redeems.length > 1 ? 's' : ''}`,
        lines: snapshot.redeems.map((r) => ({ label: r.label, ...r.line })),
        status: 'queued',
      })
    }
    if (snapshot.deposits.length > 0) {
      steps.push({
        key: 'deposit',
        title: `Stake on ${snapshot.deposits.length} claim${snapshot.deposits.length > 1 ? 's' : ''}`,
        lines: snapshot.deposits.map((d) => ({ label: d.label, ...d.line })),
        status: 'queued',
      })
    }
    setRun({ steps, status: 'running' })
    const patch = (key: OpStep['key'], update: Partial<OpStep>) =>
      setRun((prev) =>
        prev && {
          ...prev,
          steps: prev.steps.map((st) => (st.key === key ? { ...st, ...update } : st)),
        },
      )

    let current: OpStep['key'] | null = null
    const hashes: string[] = []
    try {
      // 1) withdrawals first: frees funds and clears the old side of a flip
      if (snapshot.redeems.length > 0) {
        current = 'withdraw'
        patch('withdraw', { status: 'signing' })
        const { hash } = await redeemBatch(
          snapshot.redeems.map(({ termId, shares }) => ({ termId, shares })),
          undefined,
          { onSubmitted: (h) => patch('withdraw', { status: 'confirming', hash: h }) },
        )
        patch('withdraw', { status: 'done', hash })
        hashes.push(hash)
      }
      // 2) then the new / increased votes: through this browser's key when it can (ADR 0070)
      if (snapshot.deposits.length > 0) {
        current = 'deposit'
        patch('deposit', { status: 'signing', detail: 'Planning…' })
        const lines = snapshot.deposits.map(({ termId, assets }) => ({ termId, assets }))
        const prep = questId
          ? await ownVote.prepare(snapshot.deposits.map(({ termId, side, assets }) => ({ termId, side, amount: assets })))
          : ({ kind: 'wallet', reason: '' } as const)
        const byWallet = async (reason: string) => {
          patch('deposit', { status: 'signing', detail: reason || undefined })
          const { hash } = await depositBatch(lines, undefined, {
            onSubmitted: (h) => patch('deposit', { status: 'confirming', hash: h }),
          })
          hashes.push(hash)
          return hash
        }
        if (prep.kind === 'top-up') {
          // the key pays the operation's gas: topped up first, then the same vote goes through it (ADR 0072)
          setTopUp({ need: prep.need, have: prep.have })
          throw new Error('Browser key low on gas: top it up below, then submit again')
        }
        if (prep.kind === 'blocked') {
          const named = prep.blocked.map((b) => {
            const label = snapshot.deposits.find((d) => d.termId.toLowerCase() === b.termId.toLowerCase())?.label ?? b.termId
            return b.reason === 'holds-other-side'
              ? `You hold ${b.stake.holds === 'for' ? 'FOR' : 'AGAINST'} on ${label}: withdraw it first`
              : `${label} is under the ${formatUnits(b.minDeposit, 18)} ${currency} minimum`
          })
          throw new Error(`${named.join('. ')}.${prep.carriedWait ? ' The voices you carry wait: cast them alone below.' : ''}`)
        }
        if (prep.kind === 'wallet') {
          patch('deposit', { status: 'done', hash: await byWallet(prep.reason) })
        } else {
          patch('deposit', {
            status: 'signing',
            detail: prep.carried > 0 ? `Your browser key casts it with ${prep.carried} carried voices · no popup` : 'Your browser key casts it · no popup',
          })
          const outcome = castOutcome(await prep.cast())
          if (!outcome.ok) throw new Error(outcome.message)
          hashes.push(outcome.hash)
          // a carrier's own lines its budget cannot pay go from the wallet (ADR 0061)
          patch('deposit', { status: 'done', hash: prep.walletReason ? await byWallet(prep.walletReason) : outcome.hash })
        }
      }
      setRun((prev) => prev && { ...prev, status: 'done' })
      // Wait until the indexer has the transactions, then re-read everything.
      setSyncing(true)
      try {
        await refreshAfterTx(queryClient, hashes)
      } finally {
        setSyncing(false)
      }
    } catch (error) {
      console.error('Error in handleSubmit:', error)
      const e = error as { shortMessage?: string; details?: string; message?: string }
      const msg = e?.shortMessage ?? e?.message ?? 'Vote failed'
      const text = e?.details && !msg.includes(e.details) ? `${msg} (${e.details})` : msg
      setRun((prev) => {
        if (!prev) return prev
        let failedSeen = false
        return {
          status: 'failed',
          steps: prev.steps.map((st) => {
            if (st.key === current) {
              failedSeen = true
              return { ...st, status: 'failed', error: text }
            }
            return failedSeen && st.status === 'queued' ? { ...st, status: 'skipped' } : st
          }),
        }
      })
    } finally {
      await queryClient.invalidateQueries({ queryKey: ['intuition'] })
    }
  }

  const handleResetSlider = (id: string) => {
    resetSingleSliderWithValidation(id, setSliderValues)
    sliderSubject.current.next({ id, value: 0 })
  }

  return (
    <VotingPageView
      selectedTab={selectedTab}
      setSelectedTab={setSelectedTab}
      tabs={tabs}
      ethAmount={ethAmount}
      setEthAmount={handleAmountChange}
      totalAbsoluteValue={totalAbsoluteValue}
      resetAllSliders={() => resetAllSlidersWithValidation(setSliderValues)}
      sortedItems={paginatedItems}
      onMoveItem={moveItem}
      claimHint={claimHint}
      sliderValues={sliderValues}
      resetSingleSlider={handleResetSlider}
      handleSliderChange={(id, value) => {
        guardedSliderChange(id, value)
      }}
      handleSliderCommit={(id, value) => {
        if (guardedSliderChange(id, value)) {
          sliderSubject.current.next({ id, value })
        }
      }}
      canSubmit={canSubmit}
      submitLabel={submitLabel}
      pendingNotes={running ? {} : plan.notes}
      operationsPanel={
        <>
          {run && <PendingOperationsPanel run={run} onClose={closeRun} />}
          {topUp && <KeyTopUp need={topUp.need} have={topUp.have} topUp={ownVote.topUpKey} onDone={() => setTopUp(null)} />}
          {showSetup && <SetupDialog hook={setup} onClose={() => setShowSetup(false)} />}
        </>
      }
      isSubmitting={running}
      handleSubmit={handleSubmit}
      currentPage={currentPage}
      totalPages={totalPages}
      rowsPerPage={rowsPerPage.toString()}
      setRowsPerPage={(value: string) => setRowsPerPage(Number(value))}
      setCurrentPage={setCurrentPage}
      data={data}
      currency={currency}
      setDebouncedSliderValues={setDebouncedSliderValues}
      userAddress={userAddress || ''}
      readOnly={closed}
      renderExtra={renderExtra ? (item) => renderExtra(item.id) : undefined}
      renderBeside={renderBeside ? (item) => renderBeside(item.id) : undefined}
    />
  )
}

const fmtTrust = (wei: bigint) => `${Number(formatUnits(wei, 18)).toFixed(4).replace(/\.?0+$/, '')} ${CURRENCY_SYMBOL}`

/**
 * The key's top-up a vote asks for when its gas runs low (ADR 0072): an
 * editable amount, 1 TRUST to start, sent by the wallet in one popup. The
 * vote then goes through the key with no popup.
 */
function KeyTopUp({
  need,
  have,
  topUp,
  onDone,
}: {
  need: bigint
  have: bigint
  topUp: (amount: bigint) => Promise<Hex>
  onDone: () => void
}) {
  const [amount, setAmount] = useState('1')
  const [state, setState] = useState<{ kind: 'idle' | 'busy' } | { kind: 'error'; message: string }>({ kind: 'idle' })
  const wei = (() => {
    try {
      return amount.trim() ? parseEther(amount.trim()) : 0n
    } catch {
      return 0n
    }
  })()
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (wei <= 0n) return
    setState({ kind: 'busy' })
    try {
      await topUp(wei)
      onDone()
    } catch (error) {
      const raw = error instanceof Error ? error.message : String(error)
      setState({ kind: 'error', message: /user (rejected|denied)/i.test(raw) ? 'You cancelled it in your wallet.' : raw.split('\n')[0] })
    }
  }
  return (
    <form onSubmit={submit} className="mx-auto mb-4 max-w-xl rounded-xl border border-amber-400/30 bg-ib-card p-4 text-sm text-white">
      <p className="text-white/80">
        Browser key low on gas: it holds <span className="font-mono tabular-nums">{fmtTrust(have)}</span>, this vote needs{' '}
        <span className="font-mono tabular-nums">{fmtTrust(need)}</span>. Top it up from your wallet (one popup), then
        submit again: the key casts the vote with no popup.
      </p>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label htmlFor="key-topup-vote" className="flex flex-col gap-1.5 text-sm font-medium text-white">
          Amount ({CURRENCY_SYMBOL})
          <input
            id="key-topup-vote"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            aria-invalid={wei <= 0n}
            className="w-32 rounded-xl border border-white/10 bg-ib-black px-3.5 py-2 font-mono text-sm text-white focus:border-ib-brand/50 focus:outline-none focus:ring-2 focus:ring-ib-brand/30"
          />
        </label>
        <button
          type="submit"
          disabled={wei <= 0n || state.kind === 'busy'}
          className="rounded-full bg-ib-brand px-5 py-2 text-sm font-medium text-ib-brand-dark hover:bg-ib-brand/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ib-brand/60 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {state.kind === 'busy' ? 'Confirm in your wallet…' : 'Top up key'}
        </button>
      </div>
      {state.kind === 'error' && (
        <p role="alert" className="mt-2 text-ib-red">
          {state.message}
        </p>
      )}
    </form>
  )
}

/** The setup, opened by a first vote (ADRs 0034, 0042): closing it sends nothing (ADR 0072). */
function SetupDialog({ hook, onClose }: { hook: ReturnType<typeof useAccountSetup>; onClose: () => void }) {
  if (typeof document === 'undefined') return null
  return createPortal(
    <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Set up your account to vote"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto"
      >
        <div className="mb-2 flex justify-end">
          <button type="button" onClick={onClose} className="text-sm text-white/60 hover:text-gray-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40">
            Close
          </button>
        </div>
        <VotingAccountSetup hook={hook} budget={null} />
      </div>
    </div>,
    document.body,
  )
}
