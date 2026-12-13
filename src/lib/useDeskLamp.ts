// The desk lamp's settings, shared by every part of the app that shows or changes them.
// One copy lives here; it is saved as the small store "desk-lamp", and each change is also announced
// as the window event "marginant:lamp-settings". The event "marginant:lamp-toggle" switches the lamp.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { readStore, serial, writeStore } from "./store";
import { DEFAULT_LAMP, lampOn, msUntilNextChange, parseLamp, toggleLamp as toggled, type LampSettings } from "./deskLampModel";

const STORE = "desk-lamp";
export const LAMP_TOGGLE_EVENT = "marginant:lamp-toggle";
export const LAMP_SETTINGS_EVENT = "marginant:lamp-settings";

const queue = serial();
const listeners = new Set<() => void>();
let current: LampSettings = DEFAULT_LAMP;
let started = false;
let changed = false;

function apply(next: LampSettings, announce: boolean) {
  changed = true;
  if (next === current) return;
  current = next;
  listeners.forEach(l => l());
  void queue(() => writeStore(STORE, JSON.stringify(next))).catch(() => undefined);
  if (announce) window.dispatchEvent(new CustomEvent<LampSettings>(LAMP_SETTINGS_EVENT, { detail: next }));
}

const setLampSettings = (next: LampSettings) => apply(next, true);

/** Settings announced by someone else are taken in (cleaned up), saved, and not announced again. */
function heard(e: Event) {
  const detail = (e as CustomEvent<unknown>).detail;
  if (detail === current || !detail) return;
  apply(parseLamp(JSON.stringify(detail)), false);
}

/** Lit now? Then off; dark now? Then on. In auto this lasts until the next auto change. */
function toggleLamp() {
  setLampSettings(toggled(new Date(), current));
}

function start() {
  if (started) return;
  started = true;
  window.addEventListener(LAMP_TOGGLE_EVENT, toggleLamp);
  window.addEventListener(LAMP_SETTINGS_EVENT, heard);
  void readStore(STORE).then(raw => {
    if (changed) return; // a change made while loading wins over the saved copy
    current = parseLamp(raw);
    listeners.forEach(l => l());
  });
}

function subscribe(listener: () => void) {
  start();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const snapshot = () => current;

export function useDeskLamp() {
  const settings = useSyncExternalStore(subscribe, snapshot);
  const [now, setNow] = useState(() => Date.now()); // only re-renders; the clock is read fresh below
  const on = lampOn(new Date(), settings);
  const shownOn = useRef(on);
  shownOn.current = on;

  // Re-check at the next switch of the auto window, and when the window comes back into view
  // (only re-rendering if the lamp has really changed meanwhile, e.g. after sleep).
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const recheck = () => { if (lampOn(new Date(), settings) !== shownOn.current) tick(); };
    const wait = msUntilNextChange(new Date(), settings);
    const timer = Number.isFinite(wait) ? window.setTimeout(tick, Math.min(wait + 50, 2_147_000_000)) : undefined;
    const shown = () => { if (document.visibilityState === "visible") recheck(); };
    window.addEventListener("focus", recheck);
    document.addEventListener("visibilitychange", shown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", recheck);
      document.removeEventListener("visibilitychange", shown);
    };
  }, [settings, now]);

  return { settings, setSettings: setLampSettings, on };
}
