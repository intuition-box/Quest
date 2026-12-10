import { useSyncExternalStore } from "react";

import {
  browserStore,
  readChoice,
  writeChoice,
} from "@intuition-box/core/delegation/onboarding-choice";
import type { Address } from "viem";

// never changed in place: a new choice is a new array
const NONE: Address[] = [];
const listeners = new Set<() => void>();
/** The choice as this page knows it, kept here too for a browser that refuses storage. */
let current: Address[] | undefined;

function subscribe(listener: () => void) {
  // a page that mounts reads the storage again: another page may have saved or cleared the choice
  if (listeners.size === 0) current = undefined;
  listeners.add(listener);
  // another tab chose
  const onStorage = () => {
    current = undefined;
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function snapshot(): Address[] {
  current ??= readChoice(browserStore());
  return current;
}

/** Keeps a new choice in this browser, and tells every reader on the page. */
function store(next: Address[]) {
  current = next;
  writeChoice(browserStore(), next);
  listeners.forEach((listener) => listener());
}

/**
 * The delegates chosen in the onboarding and not saved yet. The server knows
 * none; the browser reads them from its storage once hydrated.
 */
export function useStoredChoice(): [Address[], (next: Address[]) => void] {
  return [useSyncExternalStore(subscribe, snapshot, () => NONE), store];
}
