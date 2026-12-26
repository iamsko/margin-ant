// Keeps the text look for every note and puts it on the page. Saved on this computer, shared by all of the app's windows.
import { useSyncExternalStore } from "react";
import "../styles/text-look.css";
import { isPlain, lookCss, parseLook, type TextLook } from "./textLook.ts";

const KEY = "marginant.text-look";
const listeners = new Set<() => void>();
let look: TextLook = read();
let sheet: HTMLStyleElement | null = null;

function read(): TextLook {
  try { return parseLook(localStorage.getItem(KEY)); } catch { return parseLook(null); }
}

function show() {
  if (!sheet) {
    sheet = document.createElement("style");
    sheet.id = "text-look";
  }
  sheet.textContent = lookCss(look);
  // Last in the page, after the styles of rooms that load later.
  document.head.append(sheet);
  listeners.forEach((changed) => changed());
}

export function setTextLook(next: TextLook) {
  look = next;
  try { if (isPlain(next)) localStorage.removeItem(KEY); else localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* lasts until the app closes */ }
  show();
}

export const useTextLook = () => useSyncExternalStore(
  (changed) => { listeners.add(changed); return () => { listeners.delete(changed); }; },
  () => look,
);

show();
window.addEventListener("storage", (event) => {
  if (event.key !== KEY && event.key !== null) return;
  look = read();
  show();
});
