// Opens sticky notes as their own small windows that float above everything, on any screen.
import { isTauri } from "@tauri-apps/api/core";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { loadStickies, saveStickies, type Floating, type Sticky } from "./stickyStore";
import { screenUrl } from "../lib/devServer.ts";

export const stickyLabel = (id: string) => `sticky-${id.replace(/[^a-zA-Z0-9_-]/g, "")}`;
/** Room around the note inside its window, for the soft shadow. */
export const SHADOW_PAD = 14;

export async function openStickyWindow(s: Sticky, at: Floating) {
  if (!isTauri()) return false;
  const label = stickyLabel(s.id);
  const existing = await WebviewWindow.getByLabel(label);
  if (existing) { await existing.setFocus(); return true; }
  const win = new WebviewWindow(label, {
    url: screenUrl(`index.html?sticky=${encodeURIComponent(s.id)}`),
    title: `Note ${s.n}`,
    x: Math.round(at.x), y: Math.round(at.y), width: Math.round(at.w), height: Math.round(at.h),
    minWidth: 180, minHeight: 140,
    decorations: false, transparent: true, shadow: false, alwaysOnTop: true, skipTaskbar: true, resizable: true, focus: true,
  });
  return new Promise<boolean>(resolve => {
    void win.once("tauri://created", () => resolve(true));
    void win.once("tauri://error", () => resolve(false));
  });
}

/** Moves a note out of the Focus room onto the desktop, near where it was on screen. */
export async function popOut(id: string, screenX: number, screenY: number) {
  const s = loadStickies().find(x => x.id === id);
  if (!s) return;
  const at: Floating = { x: screenX - SHADOW_PAD, y: screenY - SHADOW_PAD, w: s.w + SHADOW_PAD * 2, h: s.h + SHADOW_PAD * 2 };
  saveStickies(loadStickies().map(x => x.id === id ? { ...x, floating: at } : x));
  if (!(await openStickyWindow({ ...s, floating: at }, at))) {
    saveStickies(loadStickies().map(x => x.id === id ? { ...x, floating: null } : x));
  }
}

/** Reopens notes that were floating when the app last closed. Called once by the main window. */
export async function restoreFloatingStickies() {
  for (const s of loadStickies()) if (s.floating) await openStickyWindow(s, s.floating);
}
