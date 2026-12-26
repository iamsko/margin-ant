// How strong the writing looks in notes and the Sidekick chat. Bright type on a dark page glares,
// so dark themes start a step softer. The choice lives on <html data-text>, read by text-strength.css.
import { useSyncExternalStore } from "react";
import "../styles/text-strength.css";

export type TextStrength = "soft" | "normal" | "strong";
export const TEXT_STRENGTHS: { id: TextStrength; label: string }[] = [
  { id: "soft", label: "Soft" }, { id: "normal", label: "Normal" }, { id: "strong", label: "Strong" },
];
const KEY = "marginant.text-strength";
const listeners = new Set<() => void>();
const watch = (changed: () => void) => { listeners.add(changed); return () => { listeners.delete(changed); }; };

export function readTextStrength(): TextStrength {
  try {
    const v = localStorage.getItem(KEY);
    return v === "soft" || v === "strong" ? v : "normal";
  } catch { return "normal"; }
}

export function applyTextStrength(v: TextStrength = readTextStrength()) {
  document.documentElement.dataset.text = v;
}

export function setTextStrength(v: TextStrength) {
  try { if (v === "normal") localStorage.removeItem(KEY); else localStorage.setItem(KEY, v); } catch { /* lasts until the app closes */ }
  applyTextStrength(v);
  listeners.forEach((l) => l());
}

export const useTextStrength = () => useSyncExternalStore(watch, readTextStrength);
