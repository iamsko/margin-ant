import { useSyncExternalStore } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { ROOM_ORDER, readEnabledRooms, type LibraryRoom } from "../components/libraryRooms";

export type Destination = LibraryRoom | "notes" | "settings";
const EVENT = "marginant:navigate";
const detached = new URLSearchParams(location.search).has("item");
const enabled = () => {
  const mods = readEnabledRooms();
  return ROOM_ORDER.filter((room) => room === "spaces" || mods[room]);
};
let state = { current: "spaces" as Destination, canOpenNotes: true, rooms: enabled() };
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
export const useDestination = () => useSyncExternalStore(subscribe, () => state);
export function publishDestination(current: Destination, canOpenNotes: boolean) {
  const rooms = enabled();
  if (state.current === current && state.canOpenNotes === canOpenNotes && state.rooms.join() === rooms.join())
    return;
  state = { current, canOpenNotes, rooms };
  listeners.forEach((fn) => fn());
}

let handler: ((to: Destination) => Promise<void>) | null = null;
export function registerNavigator(fn: NonNullable<typeof handler>) {
  handler = fn;
  return () => {
    if (handler === fn) handler = null;
  };
}

// Keep a single native listener even when the current note or room changes.
export function listenForNavigation() {
  if (!isTauri() || detached) return;
  let live = true;
  const unlisten = getCurrentWindow().listen<Destination>(EVENT, (event) => {
    const to = event.payload;
    if (live && (to === "notes" || to === "settings" || enabled().includes(to))) void navigate(to);
  });
  return () => {
    live = false;
    void unlisten.then((stop) => stop()).catch(() => undefined);
  };
}

export async function navigate(to: Destination) {
  if (detached && isTauri()) {
    const main = await WebviewWindow.getByLabel("main");
    if (!main) throw Error("Reopen Margin Ant to switch to the main window.");
    await main.show();
    await main.unminimize();
    await main.setFocus();
    await getCurrentWindow().emitTo("main", EVENT, to);
    return;
  }
  await handler?.(to);
}
