import { Button } from "@waveso/ui/button";
import { Input } from "@waveso/ui/input";
import { X } from "lucide-react";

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
    <div className="grid w-full grid-cols-1 gap-4 @2xl:grid-cols-2 @2xl:gap-8">
      <div className="flex min-w-0 items-center gap-2 rounded-lg border border-line p-4">
        <span className="text-sm text-contrast">
          Your total stake,
          <br className="hidden sm:block" /> split across this list
        </span>
        <div className="ml-auto w-27.5 min-w-0 shrink sm:w-30">
          <Input
            type="number"
            value={ethAmount}
            onChange={(e) => handleInputChange(e.target.value)}
            className="h-8 border-line bg-transparent text-contrast"
            step="0.001"
            min="0"
          />
        </div>
        <div className="flex shrink-0 items-center gap-2 rounded-lg border border-edge bg-secondary px-3 py-1">
          <span className="text-sm font-bold text-primary">{currency}</span>
        </div>
      </div>

      <div className="flex min-h-17.5 min-w-0 items-center gap-2 rounded-lg border border-line p-4">
        <div className="flex flex-1 flex-col gap-2">
          <div className="flex items-center justify-between">
            <div className="shrink-0 text-sm whitespace-nowrap text-contrast">
              Total Stakes placed
            </div>
            <div className="shrink-0 text-sm whitespace-nowrap text-contrast">
              {totalAbsoluteValue}/100%
            </div>
          </div>
          <div className="h-2 w-full shrink-0 overflow-hidden rounded-xs bg-secondary">
            <div
              className="h-full bg-primary transition-all duration-(--duration-lg)"
              style={{ width: `${totalAbsoluteValue}%` }}
            />
          </div>
        </div>
        {totalAbsoluteValue > 0 && (
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={resetAllSliders}
            aria-label="Reset all votes"
            className="ml-2 shrink-0"
          >
            <X aria-hidden />
          </Button>
        )}
      </div>
    </div>
  );
};
