import { createContext, useContext, useSyncExternalStore } from "react";

/**
 * When the server rendered the page. The browser's first render reads the
 * same time, so the two agree; the clock takes over after hydration.
 */
export const RenderedAt = createContext(0);

let now = 0;
let timer: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  timer ??= setInterval(() => {
    now = Date.now();
    listeners.forEach((l) => l());
  }, 1000);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    clearInterval(timer);
    timer = undefined;
    now = 0;
  };
}

/** The same value all through a render, moved on by the clock. */
function read() {
  if (now === 0) now = Date.now();
  return now;
}

/**
 * The time in ms, to the given step (a second by default): a component
 * renders again only when the time moves a step. While hydrating, it is the
 * time the server rendered at.
 */
export function useNow(step = 1000): number {
  const renderedAt = useContext(RenderedAt);
  return useSyncExternalStore(
    subscribe,
    () => read() - (read() % step),
    () => renderedAt - (renderedAt % step),
  );
}
