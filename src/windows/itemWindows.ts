// Notes and books in their own windows, and laying every Margin Ant window out side by side,
// like Windows Snap: 2 side by side, 3 columns, or a 2 by 2 grid. Windows' own Snap (Win + arrows,
// Win + Z) works on these windows too, since they are ordinary windows.
import { isTauri } from "@tauri-apps/api/core";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { currentMonitor, getAllWindows, getCurrentWindow, type Monitor, PhysicalPosition, PhysicalSize } from "@tauri-apps/api/window";
import { isDocumentRoom } from "../components/libraryRooms.ts";

import { itemWindowBounds, layoutRects, type Rect } from "./layout.ts";
import { screenUrl } from "../lib/devServer.ts";

export type ItemKind = "note" | "book" | "room";

/** Escape punctuation instead of dropping it, so two different IDs never share a window. */
export function itemLabel(kind: ItemKind, id: string) {
  const key = id.replace(/[^a-zA-Z0-9_-]/gu, c => `:${c.codePointAt(0)!.toString(16)}:`);
  return `item-${kind}-${key}`;
}

function workArea(monitor: Monitor): Rect {
  const { position, size } = monitor.workArea ?? monitor;
  return { x: position.x, y: position.y, w: size.width, h: size.height };
}

async function focusExisting(label: string) {
  const existing = await WebviewWindow.getByLabel(label);
  if (!existing) return false;
  await existing.show().catch(() => undefined);
  await existing.unminimize().catch(() => undefined);
  await existing.setFocus();
  return true;
}

async function openOrFocus(label: string, kind: ItemKind, id: string, title: string) {
  if (await focusExisting(label).catch(() => false)) return true;
  const monitor = await currentMonitor().catch(() => null);
  const win = new WebviewWindow(label, {
    url: screenUrl(`index.html?item=${kind}&id=${encodeURIComponent(id)}`),
    title: title || "Margin Ant",
    // On Windows the native drop handler consumes file drops before the HTML editor sees them.
    ...(kind === "room" && isDocumentRoom(id) ? { dragDropEnabled: false } : {}),
    ...itemWindowBounds(monitor ? workArea(monitor) : undefined, monitor?.scaleFactor),
    ...(kind === "room" && id === "crm" ? { maximized: true } : {}),
    preventOverflow: true,
    decorations: false, resizable: true, focus: true,
  });
  const created = await new Promise<boolean>(resolve => {
    const timer = setTimeout(() => resolve(false), 15000);
    const done = (ok: boolean) => { clearTimeout(timer); resolve(ok); };
    void win.once("tauri://created", () => done(true)).catch(() => done(false));
    void win.once("tauri://error", () => done(false)).catch(() => done(false));
  });
  // Another webview may have opened this same item between our lookup and creation.
  return created || focusExisting(label);
}

const opening = new Map<string, Promise<boolean>>();

/** A double click joins the first request, even before its window has a native handle. */
export async function openItemWindow(kind: ItemKind, id: string, title: string): Promise<boolean> {
  if (!isTauri() || !id) return false;
  const label = itemLabel(kind, id);
  const pending = opening.get(label);
  if (pending) return pending;
  const request = openOrFocus(label, kind, id, title)
    .catch(() => false)
    .finally(() => opening.delete(label));
  opening.set(label, request);
  return request;
}

/** Margin Ant's own big windows (not the floating sticky notes): this one first, then the others. */
async function ourWindows() {
  const here = getCurrentWindow();
  const all = (await getAllWindows()).filter(w => w.label === "main" || w.label.startsWith("item-"));
  return [here, ...all.filter(w => w.label !== here.label)].filter(w => w.label === "main" || w.label.startsWith("item-"));
}

export async function windowCount(): Promise<number> {
  if (!isTauri()) return 1;
  return (await ourWindows()).length;
}

/** Lays the windows out across the screen this window is on. Returns how many were placed. */
export async function arrangeWindows(n: 2 | 3 | 4): Promise<number> {
  if (!isTauri()) return 0;
  const monitor = await currentMonitor();
  if (!monitor) return 0;
  const rects = layoutRects(n, workArea(monitor));
  const wins = (await ourWindows()).slice(0, n);
  for (let i = 0; i < wins.length; i++) {
    const win = wins[i], r = rects[i];
    await win.setFullscreen(false).catch(() => undefined);
    await win.unmaximize().catch(() => undefined);
    await win.unminimize().catch(() => undefined);
    await win.setSize(new PhysicalSize(r.w, r.h));
    await win.setPosition(new PhysicalPosition(r.x, r.y));
  }
  await getCurrentWindow().setFocus().catch(() => undefined);
  return wins.length;
}
