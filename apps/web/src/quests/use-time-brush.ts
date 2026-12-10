import { useRef, useState, type PointerEvent } from "react";

import {
  MIN_VIEW,
  type AxisView,
  type SessionAxis,
} from "@intuition-box/core/quests/session-axis";

/** A drag shorter than this many pixels is a click, not a selection. */
const MIN_DRAG = 6;

/**
 * Selecting a timeframe on a chart: press on the plot, drag, release. The
 * selection is reported in time, read off the chart's axis, so the Overview's
 * charts can zoom into it together.
 *
 * `plot` gives the plot's left edge and width in the pointer's coordinates
 * (client pixels) when the press starts.
 */
export function useTimeBrush({
  axis,
  plot,
  onSelect,
}: {
  axis: SessionAxis;
  plot: () => { left: number; width: number } | null;
  onSelect?: (view: AxisView) => void;
}) {
  const drag = useRef<{ left: number; width: number; from: number } | null>(
    null,
  );
  /** the selection being dragged, as positions on the axis (0 to 1), left first */
  const [band, setBand] = useState<{ from: number; to: number } | null>(null);
  const at = (clientX: number) => {
    const d = drag.current!;
    return Math.min(1, Math.max(0, (clientX - d.left) / d.width));
  };
  const span = (clientX: number) => {
    const here = at(clientX);
    return {
      from: Math.min(drag.current!.from, here),
      to: Math.max(drag.current!.from, here),
    };
  };
  return {
    band,
    /** true while a selection is being dragged: the chart can hold its hover box back */
    dragging: band !== null,
    handlers: {
      onPointerDown: (e: PointerEvent<HTMLElement>) => {
        if (!onSelect || e.button !== 0) return;
        const p = plot();
        if (
          !p ||
          p.width <= 0 ||
          e.clientX < p.left ||
          e.clientX > p.left + p.width
        )
          return;
        drag.current = { ...p, from: 0 };
        drag.current.from = at(e.clientX);
        e.currentTarget.setPointerCapture(e.pointerId);
      },
      onPointerMove: (e: PointerEvent<HTMLElement>) => {
        if (!drag.current) return;
        const s = span(e.clientX);
        if ((s.to - s.from) * drag.current.width >= MIN_DRAG) setBand(s);
      },
      onPointerUp: (e: PointerEvent<HTMLElement>) => {
        if (!drag.current) return;
        const s = span(e.clientX);
        const wide = (s.to - s.from) * drag.current.width >= MIN_DRAG;
        drag.current = null;
        setBand(null);
        if (!wide) return;
        // never past the detailed part of the axis, never shorter than the shortest timeframe
        const from = Math.min(axis.invert(s.from), axis.tDetail);
        const to = Math.min(axis.invert(s.to), axis.tDetail);
        const mid = (from + to) / 2;
        onSelect?.(
          to - from >= MIN_VIEW
            ? { from, to }
            : { from: mid - MIN_VIEW / 2, to: mid + MIN_VIEW / 2 },
        );
      },
      onPointerCancel: () => {
        drag.current = null;
        setBand(null);
      },
    },
  };
}
