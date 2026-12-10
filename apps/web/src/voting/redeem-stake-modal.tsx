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
import { formatEther, type Hex } from "viem";

import { parseAmount } from "@/components/amount-form";
import { refreshAfterTx } from "@/intuition/indexer";
import { useMultivault } from "@/intuition/multivault";
import { CURRENCY_SYMBOL } from "@/lib/constants";

interface RedeemStakeModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** term the user holds shares in: triple term_id (FOR) or counter_term_id (AGAINST) */
  termId: Hex;
  /** value of the user's position, in wei */
  maxStakeWei: bigint;
  userAddress: string;
  /** user's shares in `termId` (wei string) */
  totalShares: string;
  currency?: string;
}

export function RedeemStakeModal({
  isOpen,
  onClose,
  termId,
  maxStakeWei,
  userAddress,
  totalShares,
  currency = CURRENCY_SYMBOL,
}: RedeemStakeModalProps) {
  // the amount as typed: parsed with parseEther, never through a float
  const [typed, setTyped] = useState(() => formatEther(maxStakeWei));
  // each opening starts on the whole position
  const [openedOn, setOpenedOn] = useState({ isOpen, maxStakeWei });
  if (openedOn.isOpen !== isOpen || openedOn.maxStakeWei !== maxStakeWei) {
    setOpenedOn({ isOpen, maxStakeWei });
    if (isOpen) setTyped(formatEther(maxStakeWei));
  }
  const amount = parseAmount(typed);
  const { redeem, isPending: awaitingWallet } = useMultivault();
  const [isRedeeming, setIsRedeeming] = useState(false);
  const queryClient = useQueryClient();

  useEffect(() => {
    if (isOpen && !userAddress) {
      console.error("Modal opened without user address");
      onClose();
    }
  }, [isOpen, userAddress, onClose]);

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
      // the same part of the shares as of the value, in whole numbers; all of it is "max"
      const sharesToRedeem: bigint | "max" =
        amount.wei >= maxStakeWei || maxStakeWei === 0n
          ? "max"
          : (shares * amount.wei) / maxStakeWei;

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

  const handlePercentageClick = (percentage: bigint) => {
    setTyped(formatEther((maxStakeWei * percentage) / 100n));
  };

  const isPending = awaitingWallet || isRedeeming;
  const isDisabled =
    !userAddress ||
    userAddress === "undefined" ||
    isPending ||
    !!amount.problem ||
    amount.wei > maxStakeWei;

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
              inputMode="decimal"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              aria-invalid={!!amount.problem || amount.wei > maxStakeWei}
              className="mt-1"
            />
            <p className="mt-1 text-sm text-muted">
              Maximum available: {formatEther(maxStakeWei)} {currency} (before
              exit fees)
            </p>
            <div className="mt-2 flex gap-2">
              {[25n, 50n, 75n].map((pct) => (
                <Button
                  key={String(pct)}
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
                onClick={() => handlePercentageClick(100n)}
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
