import { useSyncExternalStore } from "react";

// nothing to listen to: the answer changes once, at hydration
const subscribe = () => () => {};

/**
 * Whether the page has hydrated: `false` on the server and in the browser's
 * first render, `true` after. For what only the browser starts, such as an
 * animation that plays by itself.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
