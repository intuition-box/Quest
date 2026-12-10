import { useRef, useState } from "react";

/**
 * Pointer-based list reordering (mouse and touch) with keyboard fallback.
 * The dragged row follows the pointer; rows in between slide out of its way.
 * `gap` is the space between two rows in px (16 for `space-y-4`).
 */
export function useReorder(
  count: number,
  onMove: (from: number, to: number) => void,
  gap = 16,
) {
  const rows = useRef<(HTMLElement | null)[]>([]);
  const start = useRef<{ y: number; rects: DOMRect[] } | null>(null);
  const [drag, setDrag] = useState<{
    from: number;
    over: number;
    dy: number;
  } | null>(null);

  const targetIndex = (from: number, pointerY: number, rects: DOMRect[]) => {
    let to = 0;
    rects.forEach((r, i) => {
      if (i !== from && pointerY > r.top + r.height / 2) to++;
    });
    return to;
  };

  const handleProps = (index: number) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      const rects = rows.current
        .slice(0, count)
        .map((el) => el!.getBoundingClientRect());
      start.current = { y: e.clientY, rects };
      setDrag({ from: index, over: index, dy: 0 });
    },
    onPointerMove: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (!start.current || !drag) return;
      const dy = e.clientY - start.current.y;
      setDrag({
        ...drag,
        dy,
        over: targetIndex(drag.from, e.clientY, start.current.rects),
      });
    },
    onPointerUp: () => {
      if (drag && drag.over !== drag.from) onMove(drag.from, drag.over);
      start.current = null;
      setDrag(null);
    },
    onPointerCancel: () => {
      start.current = null;
      setDrag(null);
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === "ArrowUp" && index > 0) {
        e.preventDefault();
        onMove(index, index - 1);
      } else if (e.key === "ArrowDown" && index < count - 1) {
        e.preventDefault();
        onMove(index, index + 1);
      }
    },
  });

  const style = (index: number): React.CSSProperties | undefined => {
    if (!drag || !start.current) return undefined;
    const { from, over, dy } = drag;
    if (index === from) return { transform: `translateY(${dy}px)` };
    const rects = start.current.rects;
    const shift = rects[from].height + gap; // row height + the space between rows
    if (from < over && index > from && index <= over)
      return { transform: `translateY(${-shift}px)` };
    if (over < from && index >= over && index < from)
      return { transform: `translateY(${shift}px)` };
    return undefined;
  };

  return { rows, handleProps, style, dragging: drag?.from ?? null };
}
