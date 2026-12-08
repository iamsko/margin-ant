// Sticky notes live in their own store so a note floating in its own window and the Focus room
// always show the same thing. Every window shares this storage and hears each other's changes.
import { useCallback, useEffect, useState } from "react";

export type StickyColor = "paper" | "signal" | "mint" | "lilac" | "graphite";
export type StickyFont = "sans" | "serif" | "mono" | "condensed";
/** Where a note floating on the desktop sits, in screen pixels. */
export type Floating = { x: number; y: number; w: number; h: number };
export type Sticky = {
  id: string; n: number; text: string;
  /** Position and size inside the Focus room. */
  x: number; y: number; w: number; h: number;
  color: StickyColor; pinned: boolean; z: number; created: number;
  font: StickyFont; size: number; bold: boolean;
  /** Set while the note floats in its own window on the desktop. */
  floating: Floating | null;
};

const KEY = "marginant.stickies.v1";
const OLD_FOCUS_KEY = "marginant.focus.v1";
const EVENT = "marginant-stickies";

export const STICKY_DEFAULTS = { font: "sans" as StickyFont, size: 15, bold: false, floating: null };

function normalise(list: Partial<Sticky>[]): Sticky[] {
  return list.filter(s => s && typeof s.id === "string").map(s => ({ ...STICKY_DEFAULTS, ...s } as Sticky));
}

export function loadStickies(): Sticky[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return normalise(JSON.parse(raw));
    // Notes made before they had their own store were kept with the Focus settings.
    const old = JSON.parse(localStorage.getItem(OLD_FOCUS_KEY) ?? "{}") as { stickies?: Partial<Sticky>[] };
    const moved = normalise(old.stickies ?? []);
    localStorage.setItem(KEY, JSON.stringify(moved));
    return moved;
  } catch { return []; }
}

export function saveStickies(list: Sticky[]) {
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* memory only */ }
  // Other windows hear about it through the storage event; this window through its own event.
  window.dispatchEvent(new Event(EVENT));
}

export function useStickies() {
  const [list, setList] = useState(loadStickies);
  useEffect(() => {
    const reload = () => setList(loadStickies());
    const storage = (e: StorageEvent) => { if (e.key === KEY) reload(); };
    window.addEventListener("storage", storage);
    window.addEventListener(EVENT, reload);
    return () => { window.removeEventListener("storage", storage); window.removeEventListener(EVENT, reload); };
  }, []);
  const update = useCallback((change: (list: Sticky[]) => Sticky[]) => saveStickies(change(loadStickies())), []);
  return [list, update] as const;
}
