import { useRef, useState, type ReactNode } from 'react'

import {
  ClaimPosition,
  ClaimRow,
  cn,
  EmptyStateCard,
  MultiSlider,
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPageCounter,
  PaginationPrevious,
  PaginationRowSelection,
  PaginationSummary,
  SegmentedControl,
  SegmentedControlItem,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@0xintuition/buildproof_ui'
import type { CurrencyType } from '@0xintuition/buildproof_ui'

import { formatUnits, type Hex } from 'viem'


import { calculateStakeValue } from './CalcuateStakeValue'
import { CurrencyToggle } from './CurrencyToggle'
import { RedeemStakeModal } from './RedeemStakeModal'
import type { SupportedCurrency, VoteItem } from './types'

/** wei string -> display string in TRUST (6 decimals). */
const formatTVL = (value: string | undefined) => {
  if (!value) return '0'
  try {
    return Number(formatUnits(BigInt(value), 18)).toFixed(6)
  } catch (error) {
    console.warn('Error formatting TVL:', error, value)
    return '0'
  }
}

interface VotingPageViewProps {
  selectedTab: string
  setSelectedTab: (tab: string) => void
  tabs: { value: string; label: string }[]
  ethAmount: string
  setEthAmount: (amount: string) => void
  totalAbsoluteValue: number
  resetAllSliders: () => void
  sortedItems: VoteItem[]
  /** shared-claim line above the list: what a subject is, what FOR / AGAINST mean */
  claimHint?: { noun: string; stakes: string }
  /** drag and drop: move a claim to another position on the page */
  onMoveItem?: (id: string, toIndex: number) => void
  sliderValues: { [key: string]: number }
  resetSingleSlider: (id: string) => void
  handleSliderChange: (id: string, value: number) => void
  handleSliderCommit: (id: string, value: number) => void
  canSubmit: boolean
  /** button text describing the pending changes */
  submitLabel?: string
  /** live list of the operations being sent (shown above the button) */
  operationsPanel?: ReactNode
  /** per-claim description of the pending change (withdrawal, flip, stake) */
  pendingNotes?: Record<string, { text: string; kind: 'withdraw' | 'flip' | 'add' }>
  handleSubmit: () => void
  currentPage: number
  totalPages: number
  rowsPerPage: string
  setRowsPerPage: (value: string) => void
  setCurrentPage: (page: number) => void
  data: VoteItem[]
  currency: SupportedCurrency
  setDebouncedSliderValues: (values: { [key: string]: number }) => void
  userAddress: string
  isSubmitting?: boolean
  /** The vote has ended: same cards and percentages, nothing to move or submit. */
  readOnly?: boolean
  /** Extra content at the bottom of each card (e.g. the members' breakdown). */
  renderExtra?: (item: VoteItem) => ReactNode
  /** Read-only cards: content beside the percentage (e.g. the entry's reward). */
  renderBeside?: (item: VoteItem) => ReactNode
}

export const VotingPageView = ({
  selectedTab,
  setSelectedTab,
  tabs,
  ethAmount,
  setEthAmount,
  totalAbsoluteValue,
  resetAllSliders,
  sortedItems,
  onMoveItem,
  claimHint,
  sliderValues,
  resetSingleSlider,
  handleSliderChange,
  handleSliderCommit,
  canSubmit,
  submitLabel,
  operationsPanel,
  pendingNotes = {},
  handleSubmit,
  currentPage,
  totalPages,
  rowsPerPage,
  setRowsPerPage,
  setCurrentPage,
  data,
  currency,
  setDebouncedSliderValues,
  userAddress,
  isSubmitting = false,
  readOnly = false,
  renderExtra,
  renderBeside,
}: VotingPageViewProps) => {
  // Same "predicate → object" on every claim (e.g. all entries of one quest):
  // say it once above the list instead of on each card.
  const shared =
    data.length > 0 &&
    data.every((d) => d.predicate === data[0].predicate && d.object === data[0].object)
      ? { predicate: data[0].predicate, object: data[0].object }
      : null
  const reorder = useReorder(sortedItems.length, (from, to) => {
    const item = sortedItems[from]
    if (item) onMoveItem?.(item.id, to)
  })

  const openRedeem = (item: VoteItem) => {
    const isFor = item.positionDirection === ClaimPosition.claimFor
    const shares = item.userShares ?? '0'
    setRedeemModalState({
      isOpen: true,
      termId: isFor ? item.id : item.counterTermId,
      shares,
      maxStake: Number(
        formatUnits(
          BigInt(
            calculateStakeValue(
              shares,
              isFor ? item.forSharePrice : item.againstSharePrice,
            ),
          ),
          18,
        ),
      ),
    })
  }

  const closedRedeemState = {
    isOpen: false,
    termId: '0x' as Hex,
    shares: '0',
    maxStake: 0,
  }
  const [redeemModalState, setRedeemModalState] = useState<{
    isOpen: boolean
    /** term the user holds shares in (triple or counter-triple) */
    termId: Hex
    /** user's shares in that term (wei string) */
    shares: string
    /** value of those shares, in TRUST */
    maxStake: number
  }>(closedRedeemState)

  // buildproof_ui types `currency` as 'ETH' only, but just prints it as a label
  const uiCurrency = currency as CurrencyType

  // Calculer les pages à afficher
  const getVisiblePages = (current: number, total: number) => {
    if (total <= 3) return Array.from({ length: total }, (_, i) => i + 1)

    if (current === 1) {
      // Première page : afficher 1, 2, 3, ..., total
      return [1, 2, 3, null, total]
    }

    if (current === total) {
      // Dernière page : afficher 1, ..., total-2, total-1, total
      return [1, null, total - 2, total - 1, total]
    }

    if (current === 2) {
      // Deuxième page : afficher 1, 2, 3, ..., total
      return [1, 2, 3, null, total]
    }

    if (current === total - 1) {
      // Avant-dernière page : afficher 1, ..., total-2, total-1, total
      return [1, null, total - 2, total - 1, total]
    }

    // Pages du milieu : afficher 1, ..., current-1, current, current+1, ..., total
    return [1, null, current - 1, current, current + 1, null, total]
  }

  const visiblePages = getVisiblePages(currentPage, totalPages)

  return (
    <div className="min-w-0 flex-1">
      <div className="relative mx-auto min-h-screen min-w-0 max-w-4xl">

        {/* Main content */}
        <div className="space-y-6 px-0 py-4 sm:p-4">

          {/* Currency Toggle et Reset */}
          {!readOnly && (
            <CurrencyToggle
              currency={currency}
              ethAmount={ethAmount}
              setEthAmount={setEthAmount}
              totalAbsoluteValue={totalAbsoluteValue}
              resetAllSliders={resetAllSliders}
            />
          )}

          {shared && <SharedClaim predicate={shared.predicate} object={shared.object} hint={claimHint} />}

          {/* Liste des Claims */}
          <div className="space-y-4">
            {sortedItems.map((item, index) => {
              const hasPosition = !!item.userPosition
              const hasSlider = !readOnly && (sliderValues[item.id] || 0) !== 0
              const canDrag = !readOnly && !!onMoveItem && sortedItems.length > 1
              return (
              <div
                key={item.id}
                ref={(el) => {
                  reorder.rows.current[index] = el
                }}
                style={reorder.style(index)}
                className={`relative ${canDrag ? 'pl-8 sm:pl-0' : ''} ${
                  reorder.dragging === index
                    ? 'z-20 cursor-grabbing [&>div:last-child]:bg-ib-card [&>div:last-child]:shadow-2xl [&>div:last-child]:shadow-black/70 [&>div:last-child]:ring-1 [&>div:last-child]:ring-ib-brand/40'
                    : reorder.dragging !== null
                      ? 'transition-transform duration-200 ease-out'
                      : ''
                }`}
              >
                {canDrag && (
                  <button
                    type="button"
                    {...reorder.handleProps(index)}
                    aria-label={`Move “${item.subject}”: drag, or use the arrow keys (position ${index + 1})`}
                    title="Drag to reorder"
                    className="drag-handle absolute left-0 top-1/2 z-10 grid h-10 w-7 -translate-y-1/2 cursor-grab touch-none place-items-center rounded-lg text-white/35 transition-colors hover:bg-white/5 hover:text-white/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ib-brand/50 active:cursor-grabbing sm:-left-9"
                  >
                    <svg aria-hidden viewBox="0 0 10 16" className="h-4 w-2.5" fill="currentColor">
                      <circle cx="2" cy="2" r="1.4" /><circle cx="8" cy="2" r="1.4" />
                      <circle cx="2" cy="8" r="1.4" /><circle cx="8" cy="8" r="1.4" />
                      <circle cx="2" cy="14" r="1.4" /><circle cx="8" cy="14" r="1.4" />
                    </svg>
                  </button>
                )}
                <ClaimRow
                  // Redeem now / clear: top right, above the stake buttons
                  actions={
                    <ClaimActions
                      hasPosition={hasPosition}
                      hasSlider={hasSlider}
                      onRedeem={() => openRedeem(item)}
                      onClear={() => resetSingleSlider(item.id)}
                    />
                  }
                  numPositionsFor={item.numPositionsFor}
                  numPositionsAgainst={item.numPositionsAgainst}
                  totalTVL={formatTVL(item.totalTVL)}
                  tvlFor={formatTVL(item.tvlFor)}
                  tvlAgainst={formatTVL(item.tvlAgainst)}
                  currency={uiCurrency}
                  userPosition={
                    item.userPosition ? formatTVL(item.userPosition) : undefined
                  }
                  positionDirection={item.positionDirection}
                  onStakeForClick={() =>
                    console.log('Vote FOR entry', item.subject)
                  }
                  onStakeAgainstClick={() =>
                    console.log('Vote AGAINST entry', item.subject)
                  }
                >
                  <div className="flex w-full min-w-0 flex-col gap-4">
                    <EntryHeading item={item} showRelation={!shared} />
                    <div className="flex items-center gap-4">
                      <div className="flex-1">
                        {readOnly ? (
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                            <ShareBar value={sliderValues[item.id] ?? 0} />
                            {renderBeside?.(item)}
                          </div>
                        ) : (
                        <>
                        <MultiSlider
                          slider={{
                            id: item.id,
                            value: sliderValues[item.id] ?? 0,
                            onChange: (value: number) =>
                              handleSliderChange(item.id, value),
                            onChangeEnd: (value: number) =>
                              handleSliderCommit(item.id, value),
                          }}
                        />
                        {pendingNotes[item.id] ? (
                          <div
                            className={`text-sm mt-1 ml-2 ${
                              pendingNotes[item.id].kind === 'add'
                                ? 'text-white/60'
                                : 'text-amber-400'
                            }`}
                          >
                            {pendingNotes[item.id].text}
                          </div>
                        ) : !!sliderValues[item.id] && !item.userPosition && (
                          <div className="text-sm text-white/60 mt-1 ml-2">
                            You are about to stake :{' '}
                            {`${((Math.abs(sliderValues[item.id]) / 100) * Number(ethAmount)).toFixed(6)} ${currency} ${sliderValues[item.id] > 0 ? 'FOR' : 'AGAINST'}`}
                          </div>
                        )}
                        </>
                        )}
                      </div>
                    </div>
                    {renderExtra?.(item)}
                  </div>
                </ClaimRow>
              </div>
              )
            })}
          </div>
        </div>

        {/* Fixed container at bottom */}
        <div className="sticky bottom-0 z-30 p-4 bg-gradient-to-t from-black via-black/95 to-black/0">
          <div className="max-w-4xl mx-auto">
            {!readOnly && operationsPanel}
            <div className={readOnly ? 'hidden' : 'flex justify-center mb-4'}>
              <button
                type="button"
                disabled={!canSubmit || isSubmitting}
                onClick={handleSubmit}
                className={
                  'h-11 w-full max-w-sm rounded-full border px-6 text-[15px] font-medium transition-colors sm:w-auto sm:min-w-64 ' +
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ib-brand/40 ' +
                  (canSubmit && !isSubmitting
                    ? 'border-ib-brand bg-ib-brand text-ib-brand-dark hover:bg-ib-brand/85'
                    : 'cursor-not-allowed border-white/15 bg-[#1A1A1A] text-white/60')
                }
              >
                {isSubmitting
                  ? 'Updating…'
                  : submitLabel ??
                    (canSubmit
                      ? 'Submit Vote'
                      : `${totalAbsoluteValue}% of 100% Allocated`)}
              </button>
            </div>

            <div className="flex items-center justify-center text-sm text-white/50 sm:justify-between">
              <div className="hidden sm:block">{data.length} claims found</div>
              <div className="flex items-center">
                <span className="mr-4 hidden sm:inline">Rows per page</span>
                <select
                  aria-label="Rows per page"
                  value={rowsPerPage}
                  onChange={(e) => setRowsPerPage(e.target.value)}
                  className="mr-4 hidden rounded border border-gray-700 bg-transparent px-2 sm:block"
                >
                  <option value="10">10</option>
                  <option value="20">20</option>
                  <option value="50">50</option>
                </select>
                <span className="mr-4">
                  Page {currentPage} of {totalPages}
                </span>
                <div className="flex">
                  <PaginationPrevious
                    href="#"
                    disabled={currentPage === 1}
                    onClick={() => setCurrentPage(currentPage - 1)}
                  />
                  {visiblePages.map((pageNum, idx) =>
                    pageNum === null ? (
                      <PaginationEllipsis key={idx} />
                    ) : (
                      <PaginationLink
                        key={idx}
                        href="#"
                        isActive={pageNum === currentPage}
                        onClick={() => setCurrentPage(pageNum)}
                      >
                        {pageNum}
                      </PaginationLink>
                    ),
                  )}
                  <PaginationNext
                    href="#"
                    disabled={currentPage === totalPages}
                    onClick={() => setCurrentPage(currentPage + 1)}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <RedeemStakeModal
        isOpen={redeemModalState.isOpen}
        onClose={() => setRedeemModalState(closedRedeemState)}
        termId={redeemModalState.termId}
        maxStake={redeemModalState.maxStake}
        userAddress={userAddress}
        totalShares={redeemModalState.shares}
        currency={currency}
      />
    </div>
  )
}

/** The percentage as the slider shows it, with nothing to move: the vote has ended. */
function ShareBar({ value }: { value: number }) {
  const shown = Math.round(value * 100) / 100
  return (
    <div
      className={cn(
        'inline-flex min-w-[84px] items-center justify-center rounded px-2 py-1 text-sm font-semibold tabular-nums',
        shown === 0 ? 'bg-gray-700 text-white' : shown > 0 ? 'bg-for text-black/85' : 'bg-against text-black/85',
      )}
    >
      {shown}
      <span className="ml-0.5 font-medium">%</span>
    </div>
  )
}

/**
 * Per-claim actions, grouped on the right of the claim header:
 *  - "Redeem now": withdraws immediately (opens the redeem dialog, own tx)
 *  - ✕: sets this claim to 0 — a pending withdrawal (or clears a new vote)
 *       applied with the next "Update vote"
 */
function ClaimActions({
  hasPosition,
  hasSlider,
  onRedeem,
  onClear,
}: {
  hasPosition: boolean
  hasSlider: boolean
  onRedeem: () => void
  onClear: () => void
}) {
  if (!hasPosition && !hasSlider) return null
  return (
    <TooltipProvider delayDuration={200}>
      <div className="flex shrink-0 items-center gap-1.5">
        {hasPosition && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={onRedeem}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs font-medium text-white/80 transition-colors hover:border-white/30 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
              >
                <svg
                  aria-hidden
                  viewBox="0 0 16 16"
                  className="h-3.5 w-3.5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M8 10V2.5M5 5.5l3-3 3 3" />
                  <path d="M3 9.5v3a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-3" />
                </svg>
                Redeem now
              </button>
            </TooltipTrigger>
            <TooltipContent side="top" className="px-2 py-1 text-xs">
              Withdraw this position right away (separate transaction)
            </TooltipContent>
          </Tooltip>
        )}
        {hasSlider && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={onClear}
                aria-label={hasPosition ? 'Add withdrawal to pending changes' : 'Clear this vote'}
                className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-white/5 text-white/60 transition-colors hover:border-amber-400/50 hover:bg-amber-400/10 hover:text-amber-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
              >
                <svg
                  aria-hidden
                  viewBox="0 0 16 16"
                  className="h-3.5 w-3.5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                >
                  <path d="M4 4l8 8M12 4l-8 8" />
                </svg>
              </button>
            </TooltipTrigger>
            <TooltipContent side="top" className="px-2 py-1 text-xs">
              {hasPosition
                ? 'Set to 0 — withdrawn with your next “Update vote”'
                : 'Clear this vote'}
            </TooltipContent>
          </Tooltip>
        )}
      </div>
    </TooltipProvider>
  )
}


/**
 * Pointer-based list reordering (mouse and touch) with keyboard fallback.
 * The dragged row follows the pointer; rows in between slide out of its way.
 */
function useReorder(count: number, onMove: (from: number, to: number) => void) {
  const rows = useRef<(HTMLDivElement | null)[]>([])
  const start = useRef<{ y: number; rects: DOMRect[] } | null>(null)
  const [drag, setDrag] = useState<{ from: number; over: number; dy: number } | null>(null)

  const targetIndex = (from: number, pointerY: number, rects: DOMRect[]) => {
    let to = 0
    rects.forEach((r, i) => {
      if (i !== from && pointerY > r.top + r.height / 2) to++
    })
    return to
  }

  const handleProps = (index: number) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0) return
      e.preventDefault()
      e.currentTarget.setPointerCapture(e.pointerId)
      const rects = rows.current.slice(0, count).map((el) => el!.getBoundingClientRect())
      start.current = { y: e.clientY, rects }
      setDrag({ from: index, over: index, dy: 0 })
    },
    onPointerMove: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (!start.current || !drag) return
      const dy = e.clientY - start.current.y
      setDrag({ ...drag, dy, over: targetIndex(drag.from, e.clientY, start.current.rects) })
    },
    onPointerUp: () => {
      if (drag && drag.over !== drag.from) onMove(drag.from, drag.over)
      start.current = null
      setDrag(null)
    },
    onPointerCancel: () => {
      start.current = null
      setDrag(null)
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'ArrowUp' && index > 0) {
        e.preventDefault()
        onMove(index, index - 1)
      } else if (e.key === 'ArrowDown' && index < count - 1) {
        e.preventDefault()
        onMove(index, index + 1)
      }
    },
  })

  const style = (index: number): React.CSSProperties | undefined => {
    if (!drag || !start.current) return undefined
    const { from, over, dy } = drag
    if (index === from) return { transform: `translateY(${dy}px)` }
    const rects = start.current.rects
    const shift = rects[from].height + 16 // row height + space-y-4
    if (from < over && index > from && index <= over) return { transform: `translateY(${-shift}px)` }
    if (over < from && index >= over && index < from) return { transform: `translateY(${shift}px)` }
    return undefined
  }

  return { rows, handleProps, style, dragging: drag?.from ?? null }
}


/** "github.com/org/repo/issues/12" from a URL: host + path, no protocol. */
const prettyUrl = (url: string) => {
  try {
    const u = new URL(url)
    return (u.host.replace(/^www\./, '') + u.pathname + u.search).replace(/\/$/, '')
  } catch {
    return url
  }
}

/** Card heading: the subject in full, its description and link. */
function EntryHeading({ item, showRelation }: { item: VoteItem; showRelation: boolean }) {
  return (
    <div className="min-w-0">
      <h3 className="text-[17px] font-semibold leading-snug text-white">{item.subject}</h3>
      {item.subjectDescription && (
        <p
          className="mt-1 line-clamp-2 max-w-[70ch] text-sm leading-relaxed text-ib-text"
          title={item.subjectDescription}
        >
          {item.subjectDescription}
        </p>
      )}
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
        {item.subjectUrl && (
          <a
            href={item.subjectUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-w-0 max-w-full items-center gap-1 text-ib-brand/90 hover:text-ib-brand hover:underline"
          >
            <span className="truncate">{prettyUrl(item.subjectUrl)}</span>
            <span aria-hidden>↗</span>
          </a>
        )}
        {showRelation && (
          <span className="text-white/45">
            {item.predicate} <span aria-hidden>→</span>{' '}
            <span className="text-white/70">{item.object}</span>
          </span>
        )}
      </div>
    </div>
  )
}

/** The part of the claim every card shares, said once above the list. */
function SharedClaim({
  predicate,
  object,
  hint = { noun: 'entry', stakes: 'Staking FOR says the entry belongs there, AGAINST says it doesn’t.' },
}: {
  predicate: string
  object: string
  hint?: { noun: string; stakes: string }
}) {
  const chip = 'rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-white'
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.02] px-4 py-3 text-sm text-white/60">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <span>Each card is a claim:</span>
        <span className={`${chip} border-dashed text-white/70`}>{hint.noun}</span>
        <span aria-hidden className="text-white/30">—</span>
        <span className={chip}>{predicate}</span>
        <span aria-hidden className="text-white/30">—</span>
        <span className={chip}>{object}</span>
      </p>
      <p className="mt-1.5 text-[13px] text-white/45">
        {hint.stakes}
      </p>
    </div>
  )
}
