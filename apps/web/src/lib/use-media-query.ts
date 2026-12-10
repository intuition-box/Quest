import { useEffect, useState } from "react";

/**
 * Live CSS media-query match. Returns `false` during SSR and the first client
 * render, then the real value — use it for layout tweaks only, not content.
 */
export function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const update = () => setMatches(mql.matches);
    update();
    mql.addEventListener("change", update);
    return () => mql.removeEventListener("change", update);
  }, [query]);
  return matches;
}

/** Phones (below Tailwind's `sm` breakpoint). */
export const useIsPhone = () => useMediaQuery("(max-width: 639px)");
