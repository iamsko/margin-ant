// Opening a space: its square grows into the notes, and shrinks back on the way out.
// It was asked for, so it plays even when the computer has interface animations switched off,
// and Settings has a switch for it.
import { useSyncExternalStore } from "react";
import "../styles/space-zoom.css";

const KEY = "folio.zoom.off";
const NAME = "space-zoom";
const listeners = new Set<() => void>();
const watch = (changed: () => void) => {
  listeners.add(changed);
  return () => { listeners.delete(changed); };
};
const off = () => {
  try {
    return localStorage.getItem(KEY) === "yes";
  } catch {
    return false;
  }
};

export function setZoomOff(value: boolean) {
  try {
    if (value) localStorage.setItem(KEY, "yes");
    else localStorage.removeItem(KEY);
  } catch {
    // The choice then lasts only while the app is open.
  }
  listeners.forEach((listener) => listener());
}

export const useZoomOff = () => useSyncExternalStore(watch, off);

/** Runs a change of screen, morphing one element into another where the system can. */
export async function zoomBetween(
  from: HTMLElement | null,
  change: () => void | Promise<void>,
  to: () => HTMLElement | null,
): Promise<void> {
  if (!from || off() || !document.startViewTransition) {
    await change();
    return;
  }
  const root = document.documentElement;
  let arrived: HTMLElement | null = null;
  from.style.viewTransitionName = NAME;
  root.dataset.spaceZoom = "";
  const transition = document.startViewTransition(async () => {
    from.style.viewTransitionName = "";
    await change();
    // Give React a turn to draw the new screen before its picture is taken.
    await new Promise((resolve) => setTimeout(resolve));
    arrived = to();
    if (arrived) arrived.style.viewTransitionName = NAME;
  });
  const tidy = () => {
    from.style.viewTransitionName = "";
    if (arrived) arrived.style.viewTransitionName = "";
    delete root.dataset.spaceZoom;
  };
  transition.finished.then(tidy, tidy);
  await transition.updateCallbackDone;
}
