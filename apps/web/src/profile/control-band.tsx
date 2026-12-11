import type { ReactNode } from "react";

import { Badge } from "@waveso/ui/badge";

import type { ControlView } from "./control-view";
import { usePoint } from "./use-point";

/** A connector between a card and the band; lit when its card is part of what is shown. */
export const Wire = ({ lit, dashed }: { lit: boolean; dashed?: boolean }) => (
  <span
    aria-hidden
    className={`mx-auto block h-5 motion-color ${
      dashed
        ? `w-0 border-l border-dashed ${lit ? "border-primary/70" : "border-line"}`
        : lit
          ? "w-0.5 bg-primary"
          : "w-px bg-line"
    }`}
  />
);

/**
 * The band between the two rows of cards (ADR 0097): who controls the account
 * under the pointer or the focus, as badges, and what that control allows. Its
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
      className={`my-4 flex flex-col items-center justify-center gap-3 rounded-lg border px-4 py-3 text-center motion-color md:my-0 md:h-26 md:flex-row ${
        active ? "border-primary/40 bg-primary/4" : "border-dashed border-line"
      }`}
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1.5">
          <span
            className={`font-mono text-xs tracking-widest uppercase ${active ? "text-contrast" : "text-muted"}`}
          >
            {view.title}
          </span>
          {view.chips.map((chip) => (
            <Badge
              key={chip.account}
              variant={chip.live ? "default" : "outline"}
            >
              {chip.label}
              <span className="font-normal">{chip.verb}</span>
            </Badge>
          ))}
        </div>
        <p className="mx-auto mt-2 max-w-3xl text-xs leading-relaxed text-balance text-muted">
          {view.text}
        </p>
      </div>
      {aside}
    </div>
  );
}
