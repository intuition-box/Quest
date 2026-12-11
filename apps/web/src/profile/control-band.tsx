import type { ReactNode } from "react";

import type { ControlView } from "./control-view";
import { usePoint } from "./use-point";

/** A connector between a card and the band; lit when its card is part of what is shown. */
export const Wire = ({ lit, dashed }: { lit: boolean; dashed?: boolean }) => (
  <span
    aria-hidden
    className={`mx-auto block h-5 transition-colors ${
      dashed
        ? `w-0 border-l border-dashed ${lit ? "border-ib-brand/70" : "border-white/15"}`
        : lit
          ? "bg-ib-brand w-0.5"
          : "w-px bg-white/25"
    }`}
  />
);

/**
 * The band between the two rows of cards (ADR 0097): who controls the account
 * under the pointer or the focus, as chips, and what that control allows. Its
 * height is fixed, so the cards under it do not move as the text changes.
 */
export function ControlBand({
  view,
  aside,
  onPoint,
}: {
  view: ControlView;
  /** A small card next to the text: the MultiVault, for the voting account. */
  aside?: ReactNode;
  /** The pointer or the focus is on the band: what it shows stays while it is used. */
  onPoint?: (on: boolean) => void;
}) {
  const active = view.title !== "Control";
  const band = usePoint<HTMLDivElement>(onPoint);
  return (
    <div
      ref={band}
      className={`my-4 flex flex-col items-center justify-center gap-3 rounded-xl border px-4 py-3 text-center transition-colors md:my-0 md:h-[104px] md:flex-row ${
        active
          ? "border-ib-brand/40 bg-ib-brand/[0.04]"
          : "border-dashed border-white/15"
      }`}
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1.5">
          <span
            className={`font-mono text-[11px] tracking-[0.14em] uppercase ${active ? "text-ib-brand" : "text-white/70"}`}
          >
            {view.title}
          </span>
          {view.chips.map((chip) => (
            <span
              key={chip.account}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] ${
                chip.live
                  ? "border-ib-brand/40 bg-ib-brand/10 text-white"
                  : "border-dashed border-white/20 text-white/55"
              }`}
            >
              {chip.label}
              <span className={chip.live ? "text-ib-brand" : "text-white/45"}>
                {chip.verb}
              </span>
            </span>
          ))}
        </div>
        <p className="mx-auto mt-2 max-w-3xl text-xs leading-relaxed text-balance text-white/60">
          {view.text}
        </p>
      </div>
      {aside}
    </div>
  );
}
