import { Slider } from "@base-ui/react/slider";

import { cn } from "@/lib/misc";

/** Percentages are shown and typed with at most 2 decimals. */
const round2 = (n: number) => Math.round(n * 100) / 100;

export interface StakeSliderProps {
  /** The claim's share of the stake, from -100 (all AGAINST) to 100 (all FOR). */
  value: number;
  /** Every move of the slider or edit of the field. */
  onChange: (value: number) => void;
  /** Once a move ends: the pointer lifts, a key is released, or the field loses focus. */
  onCommit?: (value: number) => void;
  /** What the share is of, for assistive technology: the claim's subject. */
  label: string;
}

/**
 * A claim's share of the vote: a percentage field, and a slider from AGAINST
 * (left, -100%) to FOR (right, 100%) that fills from the center out. Wave
 * UI's Slider fills from its start, so this one is built on Base UI's.
 */
export function StakeSlider({
  value,
  onChange,
  onCommit,
  label,
}: StakeSliderProps) {
  const side = value === 0 ? "none" : value > 0 ? "for" : "against";

  return (
    <div className="flex w-full items-center gap-4">
      <div
        className={cn(
          "flex min-w-21 items-center justify-center rounded px-2 py-1",
          side === "none" && "bg-neutral text-contrast",
          // FOR and AGAINST are light colors: dark text reads on them
          side === "for" && "bg-primary text-white",
          side === "against" && "bg-warning text-white",
        )}
      >
        <input
          type="number"
          value={round2(value)}
          step="0.01"
          min="-100"
          max="100"
          placeholder="0"
          onChange={(e) => onChange(round2(Number(e.target.value)))}
          onBlur={(e) => onCommit?.(round2(Number(e.target.value)))}
          aria-label={`Share of your stake on ${label} (%)`}
          className="w-14.5 [appearance:textfield] bg-transparent text-right text-sm font-semibold tabular-nums focus:outline-hidden [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        />
        <span className="ml-0.5 text-sm font-medium">%</span>
      </div>
      <Slider.Root
        value={value}
        min={-100}
        max={100}
        step={1}
        onValueChange={(next) => onChange(next)}
        onValueCommitted={(next) => onCommit?.(next)}
        className="flex-1"
      >
        <Slider.Control className="relative flex h-5 w-full touch-none items-center select-none">
          <Slider.Track className="relative h-1.5 w-full rounded-full bg-neutral">
            {/* the center, and the fill from it to the value */}
            <span
              aria-hidden
              className="absolute top-1/2 left-1/2 h-3 w-px -translate-x-1/2 -translate-y-1/2 bg-line"
            />
            {side !== "none" && (
              <span
                aria-hidden
                className={cn(
                  "absolute inset-y-0 rounded-full",
                  side === "for" ? "bg-primary" : "bg-warning",
                )}
                style={{
                  left: value < 0 ? `${50 + value / 2}%` : "50%",
                  right: value > 0 ? `${50 - value / 2}%` : "50%",
                }}
              />
            )}
          </Slider.Track>
          <Slider.Thumb
            aria-label={`Share of your stake on ${label}`}
            getAriaValueText={(_, v) =>
              v === 0 ? "0%" : `${Math.abs(v)}% ${v > 0 ? "FOR" : "AGAINST"}`
            }
            className={cn(
              "block size-4 cursor-grab rounded-full border-2 bg-surface ring-focus/50 focus-visible:ring-3 focus-visible:outline-hidden active:cursor-grabbing",
              side === "none" && "border-contour",
              side === "for" && "border-primary",
              side === "against" && "border-warning",
            )}
          />
        </Slider.Control>
      </Slider.Root>
    </div>
  );
}
