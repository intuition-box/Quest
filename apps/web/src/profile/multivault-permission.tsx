import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@0xintuition/buildproof_ui";
import type { Address } from "viem";

import { shortAddress } from "@/components/account-picker";
import { TxError, useTxAction } from "@/components/forms";

import {
  DangerZone,
  dangerPillCls,
  Detail,
  DetailList,
  ModalSection,
  pillCls,
} from "./modal-layout";

/** What the wallet lets its voting account do on the MultiVault; null while it is read. */
export type VaultPermission = "deposit-only" | "none" | null;

const LABEL = { "deposit-only": "Deposit only", none: "No permission" };

/**
 * The small card of the control band, shown for the voting account
 * (ADR 0100): the MultiVault, and the one thing the wallet lets the voting
 * account do there. "Manage" opens its settings.
 */
export function MultiVaultCard({
  permission,
  onManage,
}: {
  permission: VaultPermission;
  onManage: () => void;
}) {
  return (
    <section
      aria-label="MultiVault permission"
      className={`flex shrink-0 items-center gap-3 rounded-xl border px-3 py-2 text-left md:w-72 ${
        permission === "none"
          ? "border-amber-400/40 bg-amber-400/[0.04]"
          : "border-white/15 bg-black/30"
      }`}
    >
      <div className="min-w-0 flex-1">
        <p className="font-mono text-[10px] tracking-[0.14em] text-white/55 uppercase">
          MultiVault
        </p>
        <p
          className={`text-sm font-medium ${permission === "none" ? "text-amber-400" : "text-white"}`}
        >
          {permission ? LABEL[permission] : "Reading…"}
        </p>
        <p className="text-[11px] leading-snug text-white/55">
          {permission === "none"
            ? "Your wallet does not let the voting account deposit."
            : "Your wallet lets the voting account deposit for it, never withdraw."}
        </p>
      </div>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label="Manage the MultiVault permission"
        onClick={onManage}
        className="inline-flex shrink-0 items-center rounded-full border border-white/15 px-3 py-1 text-xs font-medium text-white/80 transition-colors hover:border-white/30 hover:text-white focus-visible:ring-2 focus-visible:ring-ib-brand/40 focus-visible:outline-hidden"
      >
        Manage
      </button>
    </section>
  );
}

/**
 * The permission's settings (ADR 0100): what it is, and removing it or
 * giving it back.
 */
export function MultiVaultPermissionDialog({
  open,
  onClose,
  permission,
  votingAccount,
  setAllowed,
}: {
  open: boolean;
  onClose: () => void;
  permission: VaultPermission;
  votingAccount: Address | undefined;
  /** The wallet's transaction that gives (true) or removes (false) the permission. */
  setAllowed: (allowed: boolean) => Promise<void>;
}) {
  const { state, run } = useTxAction();
  const busy = state.kind === "busy";
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-xl gap-3 overflow-y-auto pb-6">
        <DialogHeader className="pb-0">
          <DialogTitle>MultiVault permission</DialogTitle>
        </DialogHeader>
        <DialogDescription className="text-sm leading-relaxed text-white/60">
          The MultiVault is Intuition’s contract that holds every position. Your
          wallet tells it that your voting account may deposit in your wallet’s
          name: that is how a delegate’s vote lands on your wallet. It may not
          withdraw, so nothing can be taken out of your positions through it.
        </DialogDescription>
        <div className="mt-2 space-y-6">
          <ModalSection title="Details">
            <DetailList>
              <Detail label="Given by">Your wallet</Detail>
              <Detail label="Given to" mono={!!votingAccount}>
                {votingAccount
                  ? `Voting account ${shortAddress(votingAccount)}`
                  : "Voting account"}
              </Detail>
              <Detail label="Permission">
                {permission ? LABEL[permission] : "Reading…"}
              </Detail>
            </DetailList>
          </ModalSection>

          {permission === "none" && (
            <ModalSection title="Allow deposits again">
              <p className="text-sm text-white/60">
                One wallet popup. Your delegates vote for you again, from the
                budget still in your voting account.
              </p>
              <button
                type="button"
                className={pillCls}
                disabled={busy}
                onClick={() => run(() => setAllowed(true))}
              >
                {busy ? "Confirm in your wallet…" : "Allow deposits"}
              </button>
            </ModalSection>
          )}

          {permission === "deposit-only" && (
            <DangerZone explanation="The MultiVault then refuses every deposit from your voting account: your delegates can no longer vote for you, and this browser no longer votes without a popup. Your budget stays in the voting account and your delegations stay signed. One wallet popup; you can allow deposits again here.">
              <button
                type="button"
                className={dangerPillCls}
                disabled={busy}
                onClick={() => run(() => setAllowed(false))}
              >
                {busy ? "Confirm in your wallet…" : "Remove permission"}
              </button>
            </DangerZone>
          )}
          {state.kind === "error" && <TxError message={state.message} />}
        </div>
      </DialogContent>
    </Dialog>
  );
}
