import { useEffect, useRef, type RefObject } from "react";

/**
 * Tells when the pointer or the keyboard focus enters (true) or leaves
 * (false) an element. The element is only watched, to light the control band
 * (ADR 0097): it is not made a control, so the listeners are not React props.
 */
export function usePoint<T extends HTMLElement>(
  onPoint: ((on: boolean) => void) | undefined,
): RefObject<T | null> {
  const el = useRef<T>(null);
  const latest = useRef(onPoint);
  useEffect(() => {
    latest.current = onPoint;
  });
  useEffect(() => {
    const node = el.current;
    if (!node) return;
    const on = () => latest.current?.(true);
    const off = () => latest.current?.(false);
    node.addEventListener("pointerenter", on);
    node.addEventListener("pointerleave", off);
    node.addEventListener("focusin", on);
    node.addEventListener("focusout", off);
    return () => {
      node.removeEventListener("pointerenter", on);
      node.removeEventListener("pointerleave", off);
      node.removeEventListener("focusin", on);
      node.removeEventListener("focusout", off);
    };
  }, []);
  return el;
}
