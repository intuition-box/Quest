import { useState, type ReactNode } from 'react'

import {
  Claim,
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

import { useIsPhone } from '@lib/hooks/useMediaQuery'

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
}: VotingPageViewProps) => {
  const isPhone = useIsPhone()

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
          <CurrencyToggle
            currency={currency}
            ethAmount={ethAmount}
            setEthAmount={setEthAmount}
            totalAbsoluteValue={totalAbsoluteValue}
            resetAllSliders={resetAllSliders}
          />

          {/* Liste des Claims */}
          <div className="space-y-4">
            {sortedItems.map((item) => {
              const hasPosition = !!item.userPosition
              const hasSlider = (sliderValues[item.id] || 0) !== 0
              return (
              <div key={item.id} className="relative">
                {/* Redeem now / clear: pinned to the card's top-right corner */}
                <div className="absolute right-3 top-2.5 z-10">
                  <ClaimActions
                    hasPosition={hasPosition}
                    hasSlider={hasSlider}
                    onRedeem={() => openRedeem(item)}
                    onClear={() => resetSingleSlider(item.id)}
                  />
                </div>
                <ClaimRow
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
                    <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <Claim
                        orientation={isPhone ? 'vertical' : 'horizontal'}
                        subject={{ variant: 'non-user', label: item.subject }}
                        predicate={{
                          variant: 'non-user',
                          label: item.predicate,
                        }}
                        object={{ variant: 'non-user', label: item.object }}
                      />

                    </div>
                    <div className="flex items-center gap-4">
                      <div className="flex-1">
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
                      </div>
                    </div>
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
            {operationsPanel}
            <div className="flex justify-center mb-4">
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
