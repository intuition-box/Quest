import { useCallback, useSyncExternalStore } from "react";

/**
 * Whether a CSS media query matches, live. The server knows no screen, so it
 * and the browser's first render say `false`: use it for layout and motion,
 * never for content.
 */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** Phones (below Tailwind's `sm` breakpoint). */
export const useIsPhone = () => useMediaQuery("(max-width: 639px)");
