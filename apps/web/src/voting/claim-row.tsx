import type { ReactNode } from "react";

import {
  PreviewCard,
  PreviewCardContent,
  PreviewCardTrigger,
} from "@waveso/ui/preview-card";
import { Separator } from "@waveso/ui/separator";
import { ArrowDown, ArrowUp } from "lucide-react";

import { cn } from "@/lib/misc";

import { ClaimPosition } from "./types";

type Side = (typeof ClaimPosition)[keyof typeof ClaimPosition];

export interface ClaimRowProps {
  numPositionsFor: number;
  numPositionsAgainst: number;
  /** The claim's stake in all, then on each side, as display amounts. */
  totalTVL: string;
  tvlFor: string;
  tvlAgainst: string;
  currency: string;
  /** The visitor's own stake, as a display amount, if they hold a position. */
  userPosition?: string;
  positionDirection?: Side;
  /** Buttons shown above the stake summary, top right (Redeem now, clear). */
  actions?: ReactNode;
  /** Picked up by a drag: raised above the rows around it. */
  lifted?: boolean;
  children: ReactNode;
}

/** A tint toward the side the visitor holds, on the right of the card. */
const heldTint = (side?: Side) =>
  side === ClaimPosition.claimFor
    ? "bg-linear-to-r from-transparent to-primary/20"
    : "bg-linear-to-r from-transparent to-warning/20";

/**
 * One claim on the voting list: its content on the left, and on the right
 * how much is staked on each side and by how many, with the visitor's own
 * position under it when they hold one.
 */
export function ClaimRow({
  numPositionsFor,
  numPositionsAgainst,
  totalTVL,
  tvlFor,
  tvlAgainst,
  currency,
  userPosition,
  positionDirection,
  actions,
  lifted = false,
  children,
}: ClaimRowProps) {
  const held = !!userPosition && userPosition !== "0";

  return (
    <div
      className={cn(
        "flex w-full flex-col overflow-hidden rounded-lg border border-edge",
        lifted && "border-primary/40 bg-surface shadow-lg",
      )}
    >
      <div
        className={cn(
          "flex w-full flex-col items-center justify-between p-4 max-sm:gap-6 @2xl:flex-row @2xl:items-stretch @2xl:gap-6",
          held && heldTint(positionDirection),
        )}
      >
        <div className="flex w-full items-start gap-1 md:items-center">
          {children}
        </div>
        <Separator className="@2xl:hidden" />
        {/* the actions pinned top right; the stake summary centered in the rest */}
        <div className="flex shrink-0 flex-col items-end gap-2 max-sm:w-full">
          {actions}
          <div className="flex items-center gap-3 max-sm:w-full md:my-auto">
            <StakeSplit
              totalTVL={totalTVL}
              tvlFor={tvlFor}
              tvlAgainst={tvlAgainst}
              currency={currency}
              numPositionsFor={numPositionsFor}
              numPositionsAgainst={numPositionsAgainst}
            />
            <PositionCount
              side={ClaimPosition.claimFor}
              count={numPositionsFor}
              held={held && positionDirection === ClaimPosition.claimFor}
            />
            <PositionCount
              side={ClaimPosition.claimAgainst}
              count={numPositionsAgainst}
              held={held && positionDirection === ClaimPosition.claimAgainst}
            />
          </div>
        </div>
      </div>
      {held && (
        <div
          className={cn(
            "flex h-14 w-full items-center justify-center gap-1.5 px-4 py-0.5 md:h-9 md:justify-end",
            heldTint(positionDirection),
            positionDirection === ClaimPosition.claimFor
              ? "text-primary"
              : "text-warning",
          )}
        >
          <ArrowUp aria-hidden className="size-4" />
          <p className="text-sm">
            You have staked {userPosition} {currency} {positionDirection} this
            claim
          </p>
        </div>
      )}
    </div>
  );
}

/** How many hold each side: a count, not a button. */
function PositionCount({
  side,
  count,
  held,
}: {
  side: Side;
  count: number;
  held: boolean;
}) {
  const isFor = side === ClaimPosition.claimFor;
  const Arrow = isFor ? ArrowUp : ArrowDown;
  return (
    <span
      aria-label={`${count.toLocaleString("en-US")} ${count === 1 ? "position" : "positions"} ${isFor ? "FOR" : "AGAINST"}`}
      className={cn(
        "inline-flex h-9 w-16 items-center justify-center gap-1.5 rounded-lg border text-sm max-sm:flex-1",
        held
          ? cn("border-line text-white", isFor ? "bg-primary" : "bg-warning")
          : isFor
            ? "border-primary/30 bg-primary/10 text-primary"
            : "border-warning/30 bg-warning/10 text-warning",
      )}
    >
      <Arrow aria-hidden className="size-4" />
      {count.toLocaleString("en-US")}
    </span>
  );
}

/** The split of the stake as a ring, with the figures on hover or focus. */
function StakeSplit({
  totalTVL,
  tvlFor,
  tvlAgainst,
  currency,
  numPositionsFor,
  numPositionsAgainst,
}: Pick<
  ClaimRowProps,
  | "totalTVL"
  | "tvlFor"
  | "tvlAgainst"
  | "currency"
  | "numPositionsFor"
  | "numPositionsAgainst"
>) {
  const total = Number(totalTVL);
  const forShare = total > 0 ? (Number(tvlFor) / total) * 100 : 0;
  const staked = Number(tvlFor) > 0 || Number(tvlAgainst) > 0;
  const shown = (amount: string) =>
    Number(amount) < 0.0001 && Number(amount) > 0
      ? "< 0.0001"
      : Number(amount).toFixed(4);

  return (
    <PreviewCard>
      <PreviewCardTrigger
        render={
          <button
            type="button"
            aria-label={`Staked ${shown(totalTVL)} ${currency}, ${Math.round(forShare)}% FOR`}
          />
        }
        className="cursor-help rounded-full p-0.5 focus-visible:ring-3 focus-visible:ring-focus/50 focus-visible:outline-hidden"
      >
        <span
          aria-hidden
          className="block size-8 rounded-full"
          style={{
            background: staked
              ? `conic-gradient(var(--color-for) ${forShare}%, var(--color-against) 0)`
              : "var(--neutral)",
            mask: "radial-gradient(farthest-side, #0000 calc(99% - 4px), #000 calc(100% - 4px))",
          }}
        />
      </PreviewCardTrigger>
      <PreviewCardContent align="end" side="top" className="w-64">
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
          <div className="col-span-2">
            <dt className="text-muted">Staked</dt>
            <dd className="font-medium text-contrast tabular-nums">
              {shown(totalTVL)} {currency}
            </dd>
          </div>
          <Figure
            side="for"
            label="FOR"
            value={`${shown(tvlFor)} ${currency}`}
          />
          <Figure
            side="against"
            label="AGAINST"
            value={`${shown(tvlAgainst)} ${currency}`}
            align="end"
          />
          <Figure
            side="for"
            label="Depositors"
            value={numPositionsFor.toLocaleString("en-US")}
          />
          <Figure
            side="against"
            label="Depositors"
            value={numPositionsAgainst.toLocaleString("en-US")}
            align="end"
          />
        </dl>
      </PreviewCardContent>
    </PreviewCard>
  );
}

function Figure({
  side,
  label,
  value,
  align = "start",
}: {
  side: "for" | "against";
  label: string;
  value: string;
  align?: "start" | "end";
}) {
  return (
    <div className={align === "end" ? "text-right" : undefined}>
      <dt
        className={cn(
          "flex items-center gap-1 text-muted",
          align === "end" && "justify-end",
        )}
      >
        <span
          aria-hidden
          className={cn(
            "size-2 rounded-xs",
            side === "for" ? "bg-primary" : "bg-warning",
          )}
        />
        {label}
      </dt>
      <dd className="font-medium text-contrast tabular-nums">{value}</dd>
    </div>
  );
}
