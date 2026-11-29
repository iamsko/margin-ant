// Moving covers were put there to move, so they play until the person pauses them,
// even on computers that have interface animations switched off.
import { useSyncExternalStore } from "react";

const KEY = "folio.covers.paused";
const listeners = new Set<() => void>();
const watch = (changed: () => void) => {
  listeners.add(changed);
  return () => { listeners.delete(changed); };
};
const read = () => {
  try {
    return localStorage.getItem(KEY) === "yes";
  } catch {
    return false;
  }
};

export function setCoversPaused(paused: boolean) {
  try {
    if (paused) localStorage.setItem(KEY, "yes");
    else localStorage.removeItem(KEY);
  } catch {
    // The choice then lasts only while the app is open.
  }
  listeners.forEach((listener) => listener());
}

export const useCoversPaused = () => useSyncExternalStore(watch, read);
