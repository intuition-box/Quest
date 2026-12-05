import React from 'react'

import { Icon, IconName } from 'components/Icon'
import { Separator } from 'components/Separator'
import { StakeButton, StakeButtonVariant } from 'components/StakeButton'
import { StakeTVL } from 'components/StakeTVL'
import { Text, TextVariant } from 'components/Text'
import { cn } from 'styles'
import { ClaimPosition, ClaimPositionType, CurrencyType } from 'types'

export interface ClaimRowProps extends React.HTMLAttributes<HTMLDivElement> {
  numPositionsFor: number
  numPositionsAgainst: number
  totalTVL: string
  tvlFor: string
  tvlAgainst: string
  currency?: CurrencyType
  userPosition?: string
  positionDirection?: ClaimPositionType
  onStakeForClick?: () => void
  onStakeAgainstClick?: () => void
  isFirst?: boolean
  isLast?: boolean
  /** buttons shown above the stake column, top right (e.g. Redeem now / clear) */
  actions?: React.ReactNode
}

const ClaimRow = ({
  numPositionsFor,
  numPositionsAgainst,
  totalTVL,
  tvlFor,
  tvlAgainst,
  currency = 'ETH',
  className,
  actions,
  children,
  userPosition,
  positionDirection,
  onStakeForClick,
  onStakeAgainstClick,
  isFirst = true,
  isLast = true,
}: ClaimRowProps) => {
  return (
    <div
      className={cn(
        `w-full flex flex-col items-center border border-border/10 overflow-hidden`,
        isFirst && 'rounded-t-xl',
        isLast && 'rounded-b-xl',
        className,
      )}
    >
      <div
        style={{
          backgroundImage:
            userPosition && userPosition !== '0'
              ? positionDirection === ClaimPosition.claimFor
                ? 'linear-gradient(to right, transparent, rgba(0, 111, 232, 0.3))'
                : 'linear-gradient(to right, transparent, rgba(255, 149, 0, 0.3))'
              : 'none',
        }}
        className={cn(
          `w-full flex flex-col md:flex-row justify-between items-center md:items-stretch md:gap-6 p-4 max-sm:gap-6`,
          isFirst && 'rounded-t-xl',
        )}
      >
        <div className="flex w-full items-start md:items-center gap-1">
          {children}
        </div>
        <Separator className="md:hidden" />
        {/* actions pinned top right; stake buttons centred in the rest */}
        <div className="flex shrink-0 flex-col items-end gap-2 max-sm:w-full">
        {actions}
        <div className="flex items-center gap-3 max-sm:w-full md:my-auto">
          <StakeTVL
            className="ml-3"
            totalTVL={+totalTVL}
            tvlFor={+tvlFor}
            tvlAgainst={+tvlAgainst}
            currency={currency}
            isClaim={true}
            numPositionsFor={numPositionsFor}
            numPositionsAgainst={numPositionsAgainst}
          />
          {!!onStakeForClick && !!onStakeAgainstClick && (
            <>
              <StakeButton
                variant={StakeButtonVariant.claimFor}
                numPositions={numPositionsFor}
                direction={ClaimPosition.claimFor}
                positionDirection={positionDirection}
                disabled={positionDirection === ClaimPosition.claimAgainst}
                onClick={onStakeForClick}
                className="max-sm:w-full"
              />
              <StakeButton
                variant={StakeButtonVariant.claimAgainst}
                numPositions={numPositionsAgainst}
                direction={ClaimPosition.claimAgainst}
                positionDirection={positionDirection}
                disabled={positionDirection === ClaimPosition.claimFor}
                onClick={onStakeAgainstClick}
                className="max-sm:w-full"
              />
            </>
          )}
        </div>
        </div>
      </div>
      {userPosition && userPosition !== '0' && (
        <div
          style={{
            backgroundImage:
              positionDirection === ClaimPosition.claimFor
                ? 'linear-gradient(to right, transparent, rgba(0, 111, 232, 0.3))'
                : 'linear-gradient(to right, transparent, rgba(255, 149, 0, 0.3))',
          }}
          className={cn(
            `flex flex-row justify-center md:justify-end px-4 py-0.5 w-full items-center gap-1.5 h-14 md:h-9`,
            isLast && 'rounded-b-xl',
            positionDirection === ClaimPosition.claimFor
              ? 'text-for'
              : 'text-against',
          )}
        >
          <Icon name={IconName.arrowUp} className="h-4 w-4" />
          <Text variant={TextVariant.caption} className={cn('text-inherit')}>
            You have staked {userPosition} {currency} {positionDirection} this
            claim
          </Text>
        </div>
      )}
    </div>
  )
}

export { ClaimRow }
