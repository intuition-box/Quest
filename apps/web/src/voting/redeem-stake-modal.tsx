import { useEffect, useState } from "react";

import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@waveso/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@waveso/ui/dialog";
import { Input } from "@waveso/ui/input";
import { toast } from "@waveso/ui/toast";
import type { Hex } from "viem";

import { refreshAfterTx } from "@/intuition/indexer";
import { useMultivault } from "@/intuition/multivault";
import { CURRENCY_SYMBOL } from "@/lib/constants";

interface RedeemStakeModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** term the user holds shares in: triple term_id (FOR) or counter_term_id (AGAINST) */
  termId: Hex;
  /** value of the user's position, in TRUST (display only) */
  maxStake: number;
  userAddress: string;
  /** user's shares in `termId` (wei string) */
  totalShares: string;
  currency?: string;
}

export function RedeemStakeModal({
  isOpen,
  onClose,
  termId,
  maxStake,
  userAddress,
  totalShares,
  currency = CURRENCY_SYMBOL,
}: RedeemStakeModalProps) {
  const [displayAmount, setDisplayAmount] = useState(maxStake);
  const { redeem, isPending: awaitingWallet } = useMultivault();
  const [isRedeeming, setIsRedeeming] = useState(false);
  const queryClient = useQueryClient();

  useEffect(() => {
    if (isOpen && !userAddress) {
      console.error("Modal opened without user address");
      onClose();
    }
    setDisplayAmount(maxStake);
  }, [isOpen, userAddress, onClose, maxStake]);

  const handleRedeem = async () => {
    if (!userAddress || userAddress === "undefined") {
      console.error("No valid user address provided");
      return;
    }

    const shares = BigInt(totalShares || "0");
    if (shares <= 0n) {
      console.error("Missing share information", { totalShares });
      return;
    }

    try {
      setIsRedeeming(true);
      const percentage = maxStake > 0 ? displayAmount / maxStake : 1;
      // Redeem the same fraction of shares as of value; 'max' for 100%
      const sharesToRedeem: bigint | "max" =
        percentage >= 1
          ? "max"
          : (shares * BigInt(Math.floor(percentage * 1_000_000))) / 1_000_000n;

      const { hash } = await redeem(termId, sharesToRedeem);
      toast.success("Stake redeemed");
      onClose();
      await refreshAfterTx(queryClient, [hash]);
    } catch (error) {
      console.error("Error redeeming stake:", error);
      toast.error(
        error instanceof Error
          ? ((error as { shortMessage?: string }).shortMessage ?? error.message)
          : "Redeem failed",
      );
    } finally {
      setIsRedeeming(false);
    }
  };

  const handlePercentageClick = (percentage: number) => {
    setDisplayAmount(maxStake * (percentage / 100));
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = parseFloat(e.target.value);
    if (!isNaN(value) && value >= 0 && value <= maxStake) {
      setDisplayAmount(value);
    }
  };

  const isPending = awaitingWallet || isRedeeming;
  const isDisabled =
    !userAddress ||
    userAddress === "undefined" ||
    isPending ||
    displayAmount <= 0 ||
    displayAmount > maxStake;

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Redeem stake</DialogTitle>
          <DialogDescription>
            Choose how much stake you want to redeem from this claim.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div>
            <label htmlFor="redeem-amount" className="text-sm font-medium">
              Amount to redeem ({currency})
            </label>
            <Input
              id="redeem-amount"
              type="number"
              value={displayAmount}
              onChange={handleInputChange}
              max={maxStake}
              min={0}
              step="0.000001"
              className="mt-1"
            />
            <p className="mt-1 text-sm text-muted">
              Maximum available: {maxStake} {currency} (before exit fees)
            </p>
            <div className="mt-2 flex gap-2">
              {[25, 50, 75].map((pct) => (
                <Button
                  key={pct}
                  variant="outline"
                  size="sm"
                  onClick={() => handlePercentageClick(pct)}
                >
                  {pct}%
                </Button>
              ))}
              <Button
                variant="outline"
                size="sm"
                onClick={() => handlePercentageClick(100)}
              >
                Max
              </Button>
            </div>
          </div>
          <div className="flex justify-end space-x-2">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={handleRedeem} disabled={isDisabled}>
              {isPending ? "Redeeming…" : "Redeem stake"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
