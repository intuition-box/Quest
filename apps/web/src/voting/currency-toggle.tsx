import { Input } from "@0xintuition/buildproof_ui";

import { SupportedCurrency } from "./types";

interface CurrencyToggleProps {
  /** TRUST / tTRUST (no USD conversion: TRUST has no on-chain price feed here) */
  currency: SupportedCurrency;
  ethAmount: string;
  setEthAmount: (value: string) => void;
  totalAbsoluteValue: number;
  resetAllSliders: () => void;
}

export const CurrencyToggle = ({
  currency,
  ethAmount,
  setEthAmount,
  totalAbsoluteValue,
  resetAllSliders,
}: CurrencyToggleProps) => {
  const handleInputChange = (value: string) => {
    setEthAmount(value);
  };

  return (
    <div className="grid w-full grid-cols-1 gap-4 md:grid-cols-2 md:gap-8">
      <div className="flex min-w-0 items-center gap-2 rounded-lg border border-white/20 p-4">
        <span className="text-sm text-white">
          Your total stake,
          <br className="hidden sm:block" /> split across this list
        </span>
        <div className="ml-auto w-[110px] min-w-0 shrink sm:w-[120px]">
          <Input
            type="number"
            value={ethAmount}
            onChange={(e) => handleInputChange(e.target.value)}
            className="h-8 border-white/20 bg-transparent text-white"
            step="0.001"
            min="0"
          />
        </div>
        <div className="flex shrink-0 items-center gap-2 rounded-lg border border-white/10 bg-white/10 px-3 py-1">
          <span className="text-sm font-bold text-primary">{currency}</span>
        </div>
      </div>

      <div className="flex min-h-[70px] min-w-0 items-center gap-2 rounded-lg border border-white/20 p-4">
        <div className="flex flex-1 flex-col gap-2">
          <div className="flex items-center justify-between">
            <div className="shrink-0 text-sm whitespace-nowrap text-white">
              Total Stakes placed
            </div>
            <div className="shrink-0 text-sm whitespace-nowrap text-white">
              {totalAbsoluteValue}/100%
            </div>
          </div>
          <div className="h-2 w-full shrink-0 overflow-hidden rounded-xs bg-white/10">
            <div
              className="h-full bg-ib-brand transition-all duration-300"
              style={{ width: `${totalAbsoluteValue}%` }}
            />
          </div>
        </div>
        {totalAbsoluteValue > 0 && (
          <button
            onClick={resetAllSliders}
            aria-label="Reset all votes"
            className="ml-2 shrink-0 rounded-full p-1 hover:bg-white/10"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              className="h-4 w-4 text-white"
              viewBox="0 0 20 20"
              fill="currentColor"
            >
              <path
                fillRule="evenodd"
                d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z"
                clipRule="evenodd"
              />
            </svg>
          </button>
        )}
      </div>
    </div>
  );
};
