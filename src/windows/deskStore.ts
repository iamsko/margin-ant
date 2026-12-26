import { useSyncExternalStore } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { EMPTY_DESK, parseDesk, type Desk } from "./desk";

const KEY = "marginant.desk";
const listeners = new Set<() => void>();
let current = EMPTY_DESK;
let pending: string | undefined;
let saving = false;
let last = "";
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export const getDesk = () => current;
export const useDesk = () => useSyncExternalStore(subscribe, getDesk);

function valid(raw: string | null) {
  try {
    const data = JSON.parse(raw ?? "");
    if (!Array.isArray(data.wins) || !data.main || typeof data.main !== "object" || Array.isArray(data.main))
      return null;
    return { raw, time: Number.isFinite(data.savedAt) ? data.savedAt : 0 };
  } catch {
    return null;
  }
}

// Only the main webview calls this, before rendering. Native storage can recover a cleared WebView cache.
export async function restoreDesk() {
  let local = null;
  try {
    local = valid(localStorage.getItem(KEY));
  } catch {
    /* native fallback */
  }
  const native = isTauri() ? valid(await invoke<string | null>("read_window_layout").catch(() => null)) : null;
  const source = native && (!local || native.time > local.time) ? native : local;
  if (!source?.raw) return;
  current = parseDesk(source.raw);
  if (source.raw !== native?.raw || source.raw !== local?.raw || !source.time) persist();
}

// Keep a single writer and coalesce quick successive commits. Intermediate pointer positions are never saved.
async function drain() {
  if (saving) return;
  saving = true;
  try {
    while (pending) {
      const raw = pending;
      pending = undefined;
      try {
        await invoke("save_window_layout", { raw });
      } catch (err) {
        console.warn("Could not back up window positions", err);
      }
    }
  } finally {
    saving = false;
  }
}
function persist() {
  const data = JSON.stringify(current);
  if (data === last) return;
  last = data;
  const raw = JSON.stringify({ ...current, version: 2, savedAt: Date.now() });
  try {
    localStorage.setItem(KEY, raw);
  } catch {
    /* still saved in the native store */
  }
  if (isTauri()) {
    pending = raw;
    void drain();
  }
}
export function changeDesk(change: (d: Desk) => Desk) {
  const next = change(current);
  if (current === next) return;
  current = next;
  persist();
  listeners.forEach((l) => l());
}
