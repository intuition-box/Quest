import {
  SHARE_MARKS,
  snapShare,
} from "@intuition-box/core/delegation/delegate-split";

/** The thumb's width in px: the marks are placed where its centre travels. */
const THUMB = 16;

/**
 * One delegate's share of the total per quest, from 0 to 100 %: a number
 * field, a slider that settles on the marks, and under it each mark with the
 * share and what it gives per quest. Clicking a mark sets it.
 */
export function ShareSlider({
  label,
  value,
  onChange,
  amountAt,
  disabled = false,
}: {
  /** Whose share it is, for assistive technology. */
  label: string;
  value: number;
  onChange: (value: number) => void;
  /** What a share gives per quest, as text; null when the total is not a number. */
  amountAt: (percent: number) => string | null;
  /** A lone delegate holds the whole total: nothing to move. */
  disabled?: boolean;
}) {
  const shown = Math.round(value * 100) / 100;
  return (
    <div className="flex items-start gap-4">
      <div
        className={`flex min-w-[84px] items-center justify-center rounded px-2 py-1 ${shown > 0 ? "bg-for text-black/85" : "bg-gray-700 text-white"}`}
      >
        <input
          type="number"
          min="0"
          max="100"
          step="0.01"
          value={shown}
          disabled={disabled}
          onChange={(e) => onChange(Number(e.target.value))}
          aria-label={`${label} (%)`}
          className="w-[52px] [appearance:textfield] bg-transparent text-right text-sm font-semibold text-inherit tabular-nums focus:outline-hidden [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        />
        <span className="ml-0.5 text-sm font-medium">%</span>
      </div>

      <div className="min-w-0 flex-1">
        <div className="relative h-5">
          {/* the track and its filled part, where the thumb's centre travels */}
          <div
            aria-hidden
            className="absolute top-1/2 h-1.5 -translate-y-1/2 overflow-hidden rounded-full bg-white/10"
            style={{ left: THUMB / 2, right: THUMB / 2 }}
          >
            <div className="h-full bg-for" style={{ width: `${value}%` }} />
          </div>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={value}
            disabled={disabled}
            // near a mark the slider takes the mark: round shares without aiming
            onChange={(e) => onChange(snapShare(Number(e.target.value)))}
            aria-label={label}
            aria-valuetext={`${shown} %`}
            className="absolute inset-0 m-0 block h-5 w-full cursor-grab appearance-none bg-transparent focus-visible:outline-hidden active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-60 [&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-for [&::-moz-range-thumb]:bg-ib-card [&::-moz-range-track]:bg-transparent [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-solid [&::-webkit-slider-thumb]:border-for [&::-webkit-slider-thumb]:bg-ib-card focus-visible:[&::-webkit-slider-thumb]:ring-2 focus-visible:[&::-webkit-slider-thumb]:ring-white/50"
          />
        </div>
        <div
          className="relative mt-0.5 h-9"
          style={{ marginInline: THUMB / 2 }}
        >
          {SHARE_MARKS.map((mark) => {
            const amount = amountAt(mark);
            const on = Math.abs(value - mark) < 0.005;
            return (
              <button
                key={mark}
                type="button"
                disabled={disabled}
                onClick={() => onChange(mark)}
                aria-label={`Set ${label} to ${mark} %${amount ? `, ${amount} per quest` : ""}`}
                style={{ left: `${mark}%` }}
                className={`absolute top-0 flex -translate-x-1/2 flex-col items-center rounded px-1 text-[11px] leading-tight whitespace-nowrap tabular-nums transition-colors focus-visible:ring-2 focus-visible:ring-white/40 focus-visible:outline-hidden disabled:cursor-not-allowed ${
                  on ? "text-white" : "text-white/45 hover:text-white/80"
                }`}
              >
                <span
                  aria-hidden
                  className={`mb-0.5 h-1.5 w-px ${on ? "bg-white" : "bg-white/30"}`}
                />
                <span>{mark} %</span>
                {amount && (
                  <span className="font-mono text-[10px] text-white/40">
                    {amount}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
